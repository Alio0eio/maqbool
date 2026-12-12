import { and, eq } from "drizzle-orm";
import {
  applicationEvents,
  applications,
  candidateProfiles,
  companyMembers,
  db,
  jobs,
  type Application,
} from "@workspace/db";
import type { UserRole } from "../middlewares/auth";
import { requireCapability } from "./recruiter-authorization";

type ApplicationStatus = Application["status"];

type HttpError = Error & { statusCode: number; code?: string };

function createHttpError(message: string, statusCode: number, code?: string): HttpError {
  const error = new Error(message) as HttpError;
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

const recruiterTransitions: Partial<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  applied: ["reviewing", "rejected"],
  reviewing: ["shortlisted", "rejected"],
  shortlisted: ["interviewing", "rejected"],
  interviewing: ["offered", "rejected"],
};

const candidateWithdrawableStatuses: readonly ApplicationStatus[] = [
  "applied",
  "reviewing",
  "shortlisted",
  "interviewing",
];

export function isApplicationTransitionAllowed(
  currentStatus: ApplicationStatus,
  nextStatus: ApplicationStatus,
  actorRole: UserRole,
): boolean {
  if (actorRole === "candidate") {
    return nextStatus === "withdrawn" && candidateWithdrawableStatuses.includes(currentStatus);
  }
  return recruiterTransitions[currentStatus]?.includes(nextStatus) ?? false;
}

type SubmitApplicationInput = {
  jobId: number;
  candidateId: number;
  actorUserId: number;
  resumeUrl: string;
  coverLetter: string | null;
};

export async function submitApplicationWithEvent(
  database: typeof db,
  input: SubmitApplicationInput,
): Promise<Application> {
  return database.transaction(async (transaction) => {
    const now = new Date();
    const [application] = await transaction
      .insert(applications)
      .values({
        jobId: input.jobId,
        candidateId: input.candidateId,
        resumeUrl: input.resumeUrl,
        coverLetter: input.coverLetter,
        status: "applied",
        stage: "applied",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!application) {
      throw createHttpError("Application could not be created", 500);
    }

    await transaction.insert(applicationEvents).values({
      applicationId: application.id,
      type: "application_created",
      previousStatus: null,
      newStatus: application.status,
      actorUserId: input.actorUserId,
      metadata: null,
      createdAt: now,
    });

    return application;
  });
}

type TransitionApplicationInput = {
  applicationId: number;
  actorUserId: number;
  actorRole: UserRole;
  nextStatus: ApplicationStatus;
};

export async function transitionApplication(
  database: typeof db,
  input: TransitionApplicationInput,
): Promise<Pick<Application, "id" | "status" | "stage" | "resumeUrl" | "coverLetter" | "rejectionReason" | "createdAt" | "updatedAt">> {
  return database.transaction(async (transaction) => {
    const [application] = await transaction
      .select({
        id: applications.id,
        status: applications.status,
        stage: applications.stage,
        candidateId: applications.candidateId,
        candidateUserId: candidateProfiles.userId,
        companyId: jobs.companyId,
      })
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
      .where(eq(applications.id, input.applicationId))
      .for("update", { of: applications })
      .limit(1);

    if (!application) {
      throw createHttpError(
        "Application not found",
        404,
        input.actorRole === "candidate" ? undefined : "APPLICATION_NOT_FOUND",
      );
    }

    if (input.actorRole === "candidate") {
      if (application.candidateUserId !== input.actorUserId) {
        throw createHttpError("Application not found", 404);
      }
    } else {
      const [membership] = await transaction
        .select({ role: companyMembers.role })
        .from(companyMembers)
        .where(and(
          eq(companyMembers.userId, input.actorUserId),
          eq(companyMembers.companyId, application.companyId),
          eq(companyMembers.status, "active"),
        ))
        .limit(1);

      if (!membership) {
        throw createHttpError("Application not found", 404, "APPLICATION_NOT_FOUND");
      }
      requireCapability(membership.role, "applications.manage");
    }

    if (!isApplicationTransitionAllowed(application.status, input.nextStatus, input.actorRole)) {
      const message = input.actorRole === "candidate"
        ? "Application cannot be withdrawn in its current status"
        : `Application cannot be moved from ${application.status} to ${input.nextStatus}`;
      throw createHttpError(
        message,
        409,
        input.actorRole === "candidate" ? undefined : "INVALID_APPLICATION_TRANSITION",
      );
    }

    const now = new Date();
    const [updatedApplication] = await transaction
      .update(applications)
      .set({ status: input.nextStatus, updatedAt: now })
      .where(and(
        eq(applications.id, application.id),
        eq(applications.status, application.status),
      ))
      .returning({
        id: applications.id,
        status: applications.status,
        stage: applications.stage,
        resumeUrl: applications.resumeUrl,
        coverLetter: applications.coverLetter,
        rejectionReason: applications.rejectionReason,
        createdAt: applications.createdAt,
        updatedAt: applications.updatedAt,
      });

    if (!updatedApplication) {
      throw createHttpError("Application changed before this update", 409, "APPLICATION_STALE");
    }

    await transaction.insert(applicationEvents).values({
      applicationId: application.id,
      type: "status_changed",
      previousStatus: application.status,
      newStatus: input.nextStatus,
      actorUserId: input.actorUserId,
      metadata: null,
      createdAt: now,
    });

    return updatedApplication;
  });
}
