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
type ApplicationStage = Application["stage"];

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

const recruiterStageTransitions: Partial<Record<ApplicationStage, readonly ApplicationStage[]>> = {
  applied: ["screening", "rejected"],
  screening: ["interview", "rejected"],
  interview: ["decision", "rejected"],
  decision: ["offer", "rejected"],
  offer: ["hired", "rejected"],
};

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

export function isApplicationStageTransitionAllowed(
  currentStage: ApplicationStage,
  nextStage: ApplicationStage,
): boolean {
  return recruiterStageTransitions[currentStage]?.includes(nextStage) ?? false;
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
} & (
  | { nextStatus: ApplicationStatus; nextStage?: never }
  | { nextStage: ApplicationStage; nextStatus?: never }
);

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

    if (input.nextStatus !== undefined) {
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
    } else if (input.nextStage !== undefined) {
      if (input.actorRole !== "recruiter") {
        throw createHttpError("Only recruiters can change pipeline stages", 403, "FORBIDDEN");
      }
      if (!isApplicationStageTransitionAllowed(application.stage, input.nextStage)) {
        throw createHttpError(
          `Application cannot be moved from ${application.stage} to ${input.nextStage}`,
          409,
          "INVALID_APPLICATION_STAGE_TRANSITION",
        );
      }
    } else {
      throw createHttpError("An application status or stage is required", 400, "VALIDATION_ERROR");
    }

    const now = new Date();
    const isStatusTransition = input.nextStatus !== undefined;
    const nextStatus = input.nextStatus ?? application.status;
    const nextStage = input.nextStage ?? application.stage;
    const [updatedApplication] = await transaction
      .update(applications)
      .set({
        ...(isStatusTransition ? { status: nextStatus } : { stage: nextStage }),
        updatedAt: now,
      })
      .where(and(
        eq(applications.id, application.id),
        isStatusTransition
          ? eq(applications.status, application.status)
          : eq(applications.stage, application.stage),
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
      type: isStatusTransition ? "status_changed" : "stage_changed",
      previousStatus: isStatusTransition ? application.status : null,
      newStatus: isStatusTransition ? nextStatus : null,
      actorUserId: input.actorUserId,
      metadata: isStatusTransition
        ? null
        : { previousStage: application.stage, newStage: nextStage },
      createdAt: now,
    });

    return updatedApplication;
  });
}
