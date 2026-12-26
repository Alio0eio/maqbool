import { and, eq } from "drizzle-orm";
import {
  applicationEvents,
  applications,
  candidateProfiles,
  companyMembers,
  db,
  jobs,
  type Application,
  type ApplicationEvent,
} from "@workspace/db";
import type { UserRole } from "../middlewares/auth";
import { requireCapability, roleCapabilities } from "./recruiter-authorization";
import { createApplicationEventNotification } from "./notification-workflow";

type ApplicationStatus = Application["status"];
type ApplicationStage = Application["stage"];
type ApplicationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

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
  interviewing: ["rejected"],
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

function isOfferApplicationTransitionAllowed(
  currentStatus: ApplicationStatus,
  nextStatus: ApplicationStatus,
  actorRole: UserRole,
  eventType?: Extract<ApplicationEvent["type"], `offer_${string}`>,
): boolean {
  if (actorRole === "candidate") {
    if (eventType === "offer_expired") {
      return currentStatus === "offered" && [
        "applied",
        "reviewing",
        "shortlisted",
        "interviewing",
      ].includes(nextStatus);
    }
    return currentStatus === "offered" && ["hired", "offer_declined"].includes(nextStatus);
  }
  if (nextStatus === "offered") {
    return ["applied", "reviewing", "shortlisted", "interviewing"].includes(currentStatus);
  }
  return currentStatus === "offered" && [
    "hired",
    "offer_declined",
    "applied",
    "reviewing",
    "shortlisted",
    "interviewing",
  ].includes(nextStatus);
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

    const [event] = await transaction.insert(applicationEvents).values({
      applicationId: application.id,
      type: "application_created",
      previousStatus: null,
      newStatus: application.status,
      actorUserId: input.actorUserId,
      metadata: null,
      createdAt: now,
    }).returning({ id: applicationEvents.id });

    if (!event) {
      throw createHttpError("Application event could not be created", 500);
    }

    const recipients = await transaction
      .select({
        userId: companyMembers.userId,
        role: companyMembers.role,
      })
      .from(companyMembers)
      .innerJoin(jobs, eq(jobs.companyId, companyMembers.companyId))
      .where(and(
        eq(jobs.id, application.jobId),
        eq(companyMembers.status, "active"),
      ));

    for (const recipient of recipients) {
      if (!roleCapabilities[recipient.role].includes("applications.view")) continue;
      await createApplicationEventNotification(transaction, {
        eventId: event.id,
        recipientUserId: recipient.userId,
        applicationId: application.id,
        status: application.status,
        eventType: "application_created",
        createdAt: now,
      });
    }

    return application;
  });
}

type TransitionApplicationInput = {
  applicationId: number;
  actorUserId: number;
  actorRole: UserRole;
  offerTransition?: boolean;
  eventType?: Extract<ApplicationEvent["type"], `offer_${string}`>;
  eventMetadata?: Record<string, unknown> | null;
} & (
  | { nextStatus: ApplicationStatus; nextStage?: never }
  | { nextStage: ApplicationStage; nextStatus?: never }
);

export async function transitionApplication(
  database: typeof db,
  input: TransitionApplicationInput,
): Promise<Pick<Application, "id" | "status" | "stage" | "resumeUrl" | "coverLetter" | "rejectionReason" | "createdAt" | "updatedAt">> {
  return database.transaction((transaction) => transitionApplicationInTransaction(transaction, input));
}

export async function transitionApplicationInTransaction(
  transaction: ApplicationTransaction,
  input: TransitionApplicationInput,
): Promise<Pick<Application, "id" | "status" | "stage" | "resumeUrl" | "coverLetter" | "rejectionReason" | "createdAt" | "updatedAt">> {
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
      requireCapability(
        membership.role,
        input.offerTransition ? "offers.manage" : "applications.manage",
      );
    }

    if (input.nextStatus !== undefined) {
      const allowed = input.offerTransition
        ? isOfferApplicationTransitionAllowed(
            application.status,
            input.nextStatus,
            input.actorRole,
            input.eventType,
          )
        : isApplicationTransitionAllowed(application.status, input.nextStatus, input.actorRole);
      if (!allowed) {
        const message = input.actorRole === "candidate" && !input.offerTransition
          ? "Application cannot be withdrawn in its current status"
          : `Application cannot be moved from ${application.status} to ${input.nextStatus}`;
        throw createHttpError(
          message,
          409,
          input.actorRole === "candidate" && !input.offerTransition
            ? undefined
            : "INVALID_APPLICATION_TRANSITION",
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

    const eventType = input.eventType ?? (isStatusTransition ? "status_changed" : "stage_changed");
    const eventInsert = transaction.insert(applicationEvents).values({
      applicationId: application.id,
      type: eventType,
      previousStatus: isStatusTransition ? application.status : null,
      newStatus: isStatusTransition ? nextStatus : null,
      actorUserId: input.actorUserId,
      metadata: input.eventMetadata !== undefined
        ? input.eventMetadata
        : isStatusTransition
          ? null
          : { previousStage: application.stage, newStage: nextStage },
      createdAt: now,
    });

    if (isStatusTransition) {
      const [event] = await eventInsert.returning({ id: applicationEvents.id });
      if (!event) {
        throw createHttpError("Application event could not be created", 500);
      }
      await createApplicationEventNotification(transaction, {
        eventId: event.id,
        recipientUserId: application.candidateUserId,
        applicationId: application.id,
        status: nextStatus,
        eventType,
        createdAt: now,
      });
    } else {
      await eventInsert;
    }

    return updatedApplication;
}
