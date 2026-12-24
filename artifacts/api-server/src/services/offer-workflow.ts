import { and, eq, isNull, or, sql } from "drizzle-orm";
import {
  applications,
  candidateProfiles,
  companyMembers,
  db,
  jobs,
  offers,
  type Application,
  type Offer,
} from "@workspace/db";
import type {
  CreateOfferInput,
  UpdateDraftOfferInput,
} from "@workspace/api-zod/offers";
import type { UserRole } from "../middlewares/auth";
import { requireCapability } from "./recruiter-authorization";
import { transitionApplicationInTransaction } from "./application-workflow";

type OfferTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ApplicationStatus = Application["status"];
type HttpError = Error & {
  statusCode: number;
  code: string;
  details?: unknown;
};
const eligibleApplicationStatuses: readonly ApplicationStatus[] = [
  "applied",
  "reviewing",
  "shortlisted",
  "interviewing",
];

function createHttpError(
  message: string,
  statusCode: number,
  code: string,
  details?: unknown,
): HttpError {
  const error = new Error(message) as HttpError;
  error.statusCode = statusCode;
  error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}

function createExpiredOfferError(offer: Pick<Offer, "id" | "status">): HttpError {
  return createHttpError("Offer has expired", 409, "OFFER_EXPIRED", {
    offer: { id: offer.id, status: offer.status },
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function assertFutureExpiry(
  expiresAt: string | null | undefined,
  now: Date,
): void {
  if (expiresAt && new Date(expiresAt).getTime() <= now.getTime()) {
    throw createHttpError(
      "Offer expiration must be in the future",
      400,
      "INVALID_OFFER_EXPIRY",
    );
  }
}

async function getMembership(
  transaction: OfferTransaction,
  userId: number,
  companyId: number,
) {
  const [membership] = await transaction
    .select({ role: companyMembers.role })
    .from(companyMembers)
    .where(
      and(
        eq(companyMembers.userId, userId),
        eq(companyMembers.companyId, companyId),
        eq(companyMembers.status, "active"),
      ),
    )
    .limit(1);
  if (!membership)
    throw createHttpError(
      "Application not found",
      404,
      "APPLICATION_NOT_FOUND",
    );
  requireCapability(membership.role, "offers.manage");
  return membership;
}

async function getApplicationForOffer(
  transaction: OfferTransaction,
  applicationId: number,
) {
  const [application] = await transaction
    .select({
      id: applications.id,
      status: applications.status,
      companyId: jobs.companyId,
    })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(applications.id, applicationId))
    .for("update", { of: applications })
    .limit(1);
  if (!application)
    throw createHttpError(
      "Application not found",
      404,
      "APPLICATION_NOT_FOUND",
    );
  return application;
}

type LockedOfferContext = Offer & {
  applicationStatus: ApplicationStatus;
  companyId: number;
  candidateUserId: number;
};

async function getLockedOffer(
  transaction: OfferTransaction,
  offerId: number,
): Promise<LockedOfferContext> {
  const [reference] = await transaction
    .select({ applicationId: offers.applicationId })
    .from(offers)
    .where(eq(offers.id, offerId))
    .limit(1);
  if (!reference)
    throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  const [application] = await transaction
    .select({
      applicationStatus: applications.status,
      companyId: jobs.companyId,
      candidateUserId: candidateProfiles.userId,
    })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .innerJoin(
      candidateProfiles,
      eq(applications.candidateId, candidateProfiles.id),
    )
    .where(eq(applications.id, reference.applicationId))
    .for("update", { of: applications })
    .limit(1);
  if (!application)
    throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  const [offer] = await transaction
    .select()
    .from(offers)
    .where(eq(offers.id, offerId))
    .for("update")
    .limit(1);
  if (!offer || offer.applicationId !== reference.applicationId) {
    throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  }
  return { ...offer, ...application };
}

function offerEventMetadata(
  offer: Pick<
    Offer,
    | "id"
    | "salary"
    | "currency"
    | "employmentType"
    | "proposedStartDate"
    | "expiresAt"
    | "message"
  >,
  extra?: Record<string, unknown>,
) {
  return {
    offerId: offer.id,
    salary: offer.salary,
    currency: offer.currency,
    employmentType: offer.employmentType,
    proposedStartDate: offer.proposedStartDate,
    expiresAt: offer.expiresAt?.toISOString() ?? null,
    message: offer.message,
    ...extra,
  };
}

async function expireLockedOffer(
  transaction: OfferTransaction,
  offer: LockedOfferContext,
  actorUserId: number,
  actorRole: UserRole,
  eventMetadata: Record<string, unknown> = {},
): Promise<Offer> {
  const previousStatus = offer.previousApplicationStatus;
  if (
    offer.status !== "sent" ||
    offer.applicationStatus !== "offered" ||
    !previousStatus ||
    !eligibleApplicationStatuses.includes(previousStatus)
  ) {
    throw createHttpError(
      "Offer cannot be expired in its current state",
      409,
      "INVALID_OFFER_TRANSITION",
    );
  }
  const now = new Date();
  const [expired] = await transaction
    .update(offers)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(offers.id, offer.id),
        eq(offers.status, "sent"),
        sql`${offers.expiresAt} <= clock_timestamp()`,
      ),
    )
    .returning();
  if (!expired)
    throw createHttpError(
      "Offer changed before expiration",
      409,
      "OFFER_STALE",
    );
  await transitionApplicationInTransaction(transaction, {
    applicationId: offer.applicationId,
    actorUserId,
    actorRole,
    nextStatus: previousStatus,
    offerTransition: true,
    eventType: "offer_expired",
    eventMetadata: offerEventMetadata(offer, {
      ...eventMetadata,
      triggeredBy: "expiry_check",
    }),
  });
  return expired;
}

async function isOfferDueInTransaction(
  transaction: OfferTransaction,
  offerId: number,
): Promise<boolean> {
  const [due] = await transaction
    .select({ id: offers.id })
    .from(offers)
    .where(
      and(
        eq(offers.id, offerId),
        eq(offers.status, "sent"),
        sql`${offers.expiresAt} <= clock_timestamp()`,
      ),
    )
    .limit(1);
  return Boolean(due);
}

async function expireOfferIfDueInTransaction(
  transaction: OfferTransaction,
  offer: LockedOfferContext,
  actorUserId: number,
  actorRole: UserRole,
): Promise<Offer> {
  if (
    offer.status !== "sent" ||
    !offer.expiresAt ||
    !(await isOfferDueInTransaction(transaction, offer.id))
  ) {
    return offer;
  }
  return expireLockedOffer(transaction, offer, actorUserId, actorRole);
}

export async function createDraftOffer(
  database: typeof db,
  input: {
    applicationId: number;
    actorUserId: number;
    terms: CreateOfferInput;
  },
): Promise<Offer> {
  return database.transaction(async (transaction) => {
    const now = new Date();
    assertFutureExpiry(input.terms.expiresAt, now);
    const application = await getApplicationForOffer(
      transaction,
      input.applicationId,
    );
    await getMembership(transaction, input.actorUserId, application.companyId);
    if (!eligibleApplicationStatuses.includes(application.status)) {
      throw createHttpError(
        "Application is not eligible for an offer",
        409,
        "APPLICATION_NOT_ELIGIBLE",
      );
    }

    try {
      const [offer] = await transaction
        .insert(offers)
        .values({
          applicationId: application.id,
          status: "draft",
          salary:
            input.terms.salary == null
              ? input.terms.salary
              : input.terms.salary.toFixed(2),
          currency: input.terms.currency,
          employmentType: input.terms.employmentType,
          proposedStartDate: input.terms.proposedStartDate,
          expiresAt: input.terms.expiresAt
            ? new Date(input.terms.expiresAt)
            : null,
          message: input.terms.message,
          createdByUserId: input.actorUserId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!offer)
        throw createHttpError(
          "Offer could not be created",
          500,
          "OFFER_CREATE_FAILED",
        );
      return offer;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw createHttpError(
          "An active offer already exists for this application",
          409,
          "ACTIVE_OFFER_EXISTS",
        );
      }
      throw error;
    }
  });
}

export async function updateDraftOffer(
  database: typeof db,
  input: {
    offerId: number;
    actorUserId: number;
    terms: UpdateDraftOfferInput;
  },
): Promise<Offer> {
  return database.transaction(async (transaction) => {
    const now = new Date();
    assertFutureExpiry(input.terms.expiresAt, now);
    const offer = await getLockedOffer(transaction, input.offerId);
    await getMembership(transaction, input.actorUserId, offer.companyId);
    if (offer.status !== "draft") {
      throw createHttpError(
        "Only draft offers can be edited",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    const [updated] = await transaction
      .update(offers)
      .set({
        ...("salary" in input.terms
          ? {
              salary:
                input.terms.salary == null
                  ? input.terms.salary
                  : input.terms.salary.toFixed(2),
            }
          : {}),
        ...("currency" in input.terms
          ? { currency: input.terms.currency }
          : {}),
        ...(input.terms.employmentType !== undefined
          ? { employmentType: input.terms.employmentType }
          : {}),
        ...("proposedStartDate" in input.terms
          ? { proposedStartDate: input.terms.proposedStartDate }
          : {}),
        ...("expiresAt" in input.terms
          ? {
              expiresAt: input.terms.expiresAt
                ? new Date(input.terms.expiresAt)
                : null,
            }
          : {}),
        ...("message" in input.terms ? { message: input.terms.message } : {}),
        updatedAt: now,
      })
      .where(and(eq(offers.id, offer.id), eq(offers.status, "draft")))
      .returning();
    if (!updated)
      throw createHttpError(
        "Offer changed before it could be edited",
        409,
        "OFFER_STALE",
      );
    return updated;
  });
}

export async function sendOffer(
  database: typeof db,
  input: { offerId: number; actorUserId: number },
): Promise<Offer> {
  return database.transaction(async (transaction) => {
    const offer = await getLockedOffer(transaction, input.offerId);
    await getMembership(transaction, input.actorUserId, offer.companyId);
    if (offer.status !== "draft") {
      throw createHttpError(
        "Only draft offers can be sent",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    assertFutureExpiry(offer.expiresAt?.toISOString(), new Date());
    if (!eligibleApplicationStatuses.includes(offer.applicationStatus)) {
      throw createHttpError(
        "Application is not eligible for an offer",
        409,
        "APPLICATION_NOT_ELIGIBLE",
      );
    }
    const now = new Date();
    await transitionApplicationInTransaction(transaction, {
      applicationId: offer.applicationId,
      actorUserId: input.actorUserId,
      actorRole: "recruiter",
      nextStatus: "offered",
      offerTransition: true,
      eventType: "offer_sent",
      eventMetadata: offerEventMetadata(offer),
    });
    const [sent] = await transaction
      .update(offers)
      .set({
        status: "sent",
        previousApplicationStatus: offer.applicationStatus,
        sentAt: now,
        updatedAt: now,
      })
      .where(and(eq(offers.id, offer.id), eq(offers.status, "draft")))
      .returning();
    if (!sent)
      throw createHttpError(
        "Offer changed before it could be sent",
        409,
        "OFFER_STALE",
      );
    return sent;
  });
}

export async function withdrawOffer(
  database: typeof db,
  input: { offerId: number; actorUserId: number },
): Promise<Offer> {
  const result = await database.transaction(async (transaction) => {
    const offer = await getLockedOffer(transaction, input.offerId);
    await getMembership(transaction, input.actorUserId, offer.companyId);
    if (offer.status !== "sent") {
      if (offer.status === "expired") throw createExpiredOfferError(offer);
      throw createHttpError(
        "Only sent offers can be withdrawn",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    const previousStatus = offer.previousApplicationStatus;
    if (
      offer.applicationStatus !== "offered" ||
      !previousStatus ||
      !eligibleApplicationStatuses.includes(previousStatus)
    ) {
      throw createHttpError(
        "Offer cannot be withdrawn in its current state",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    const now = new Date();
    const [withdrawn] = await transaction
      .update(offers)
      .set({ status: "withdrawn", updatedAt: now })
      .where(
        and(
          eq(offers.id, offer.id),
          eq(offers.status, "sent"),
          or(
            isNull(offers.expiresAt),
            sql`${offers.expiresAt} > clock_timestamp()`,
          ),
        ),
      )
      .returning();
    if (!withdrawn && offer.expiresAt) {
      return {
        offer: await expireLockedOffer(
          transaction,
          offer,
          input.actorUserId,
          "recruiter",
        ),
        expired: true,
      };
    }
    if (!withdrawn)
      throw createHttpError(
        "Offer changed before it could be withdrawn",
        409,
        "OFFER_STALE",
      );
    await transitionApplicationInTransaction(transaction, {
      applicationId: offer.applicationId,
      actorUserId: input.actorUserId,
      actorRole: "recruiter",
      nextStatus: previousStatus,
      offerTransition: true,
      eventType: "offer_withdrawn",
      eventMetadata: offerEventMetadata(offer),
    });
    return { offer: withdrawn, expired: false };
  });
  if (result.expired)
    throw createExpiredOfferError(result.offer);
  return result.offer;
}

export async function respondToOffer(
  database: typeof db,
  input: {
    offerId: number;
    actorUserId: number;
    response: "accepted" | "declined";
    responseMessage?: string | null;
  },
): Promise<Offer> {
  const result = await database.transaction(async (transaction) => {
    const offer = await getLockedOffer(transaction, input.offerId);
    if (offer.candidateUserId !== input.actorUserId) {
      throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
    }
    if (offer.status !== "sent") {
      if (offer.status === "expired") throw createExpiredOfferError(offer);
      throw createHttpError(
        "Offer cannot be answered in its current state",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    if (offer.applicationStatus !== "offered") {
      throw createHttpError(
        "Offer cannot be answered in its current state",
        409,
        "INVALID_OFFER_TRANSITION",
      );
    }
    const now = new Date();
    const [responded] = await transaction
      .update(offers)
      .set({
        status: input.response,
        respondedAt: now,
        candidateResponseMessage:
          input.response === "declined"
            ? (input.responseMessage ?? null)
            : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(offers.id, offer.id),
          eq(offers.status, "sent"),
          or(
            isNull(offers.expiresAt),
            sql`${offers.expiresAt} > clock_timestamp()`,
          ),
        ),
      )
      .returning();
    if (!responded && offer.expiresAt) {
      return {
        offer: await expireLockedOffer(
          transaction,
          offer,
          input.actorUserId,
          "candidate",
        ),
        expired: true,
      };
    }
    if (!responded)
      throw createHttpError(
        "Offer changed before it could be answered",
        409,
        "OFFER_STALE",
      );
    await transitionApplicationInTransaction(transaction, {
      applicationId: offer.applicationId,
      actorUserId: input.actorUserId,
      actorRole: "candidate",
      nextStatus: input.response === "accepted" ? "hired" : "offer_declined",
      offerTransition: true,
      eventType:
        input.response === "accepted" ? "offer_accepted" : "offer_declined",
      eventMetadata: offerEventMetadata(offer, {
        responseMessage:
          input.response === "declined"
            ? (input.responseMessage ?? null)
            : null,
      }),
    });
    return { offer: responded, expired: false };
  });
  if (result.expired)
    throw createExpiredOfferError(result.offer);
  return result.offer;
}

export async function expireOfferIfDue(
  database: typeof db,
  input: { offerId: number; actorUserId: number; actorRole: UserRole },
): Promise<Offer | undefined> {
  return database.transaction(async (transaction) => {
    const offer = await getLockedOffer(transaction, input.offerId);
    if (input.actorRole === "candidate") {
      if (offer.candidateUserId !== input.actorUserId) {
        throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
      }
    } else {
      await getMembership(transaction, input.actorUserId, offer.companyId);
    }
    return expireOfferIfDueInTransaction(
      transaction,
      offer,
      input.actorUserId,
      input.actorRole,
    );
  });
}

export async function listRecruiterOffers(
  database: typeof db,
  input: { applicationId: number; actorUserId: number },
): Promise<Offer[]> {
  return database.transaction(async (transaction) => {
    const application = await getApplicationForOffer(
      transaction,
      input.applicationId,
    );
    await getMembership(transaction, input.actorUserId, application.companyId);
    const expiredOffers = await transaction
      .select({ id: offers.id })
      .from(offers)
      .where(
        and(
          eq(offers.applicationId, input.applicationId),
          eq(offers.status, "sent"),
          sql`${offers.expiresAt} <= clock_timestamp()`,
        ),
      )
      .orderBy(offers.id);
    for (const expired of expiredOffers) {
      const offer = await getLockedOffer(transaction, expired.id);
      await expireOfferIfDueInTransaction(
        transaction,
        offer,
        input.actorUserId,
        "recruiter",
      );
    }
    return transaction
      .select()
      .from(offers)
      .where(eq(offers.applicationId, input.applicationId))
      .orderBy(offers.createdAt, offers.id);
  });
}

export async function getRecruiterOffer(
  database: typeof db,
  input: { offerId: number; actorUserId: number },
): Promise<Offer> {
  const offer = await expireOfferIfDue(database, {
    ...input,
    actorRole: "recruiter",
  });
  if (!offer) throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  const {
    applicationStatus: _applicationStatus,
    companyId: _companyId,
    candidateUserId: _candidateUserId,
    ...recruiterOffer
  } = offer as LockedOfferContext;
  return recruiterOffer;
}

export async function listCandidateOffers(
  database: typeof db,
  input: { actorUserId: number },
): Promise<Omit<Offer, "createdByUserId">[]> {
  return database.transaction(async (transaction) => {
    const expiredOffers = await transaction
      .select({ id: offers.id })
      .from(offers)
      .innerJoin(applications, eq(offers.applicationId, applications.id))
      .innerJoin(
        candidateProfiles,
        eq(applications.candidateId, candidateProfiles.id),
      )
      .where(
        and(
          eq(candidateProfiles.userId, input.actorUserId),
          eq(offers.status, "sent"),
          sql`${offers.expiresAt} <= clock_timestamp()`,
        ),
      )
      .orderBy(offers.applicationId, offers.id);
    for (const expired of expiredOffers) {
      const offer = await getLockedOffer(transaction, expired.id);
      await expireOfferIfDueInTransaction(
        transaction,
        offer,
        input.actorUserId,
        "candidate",
      );
    }
    return transaction
      .select({
        id: offers.id,
        applicationId: offers.applicationId,
        status: offers.status,
        salary: offers.salary,
        currency: offers.currency,
        employmentType: offers.employmentType,
        proposedStartDate: offers.proposedStartDate,
        expiresAt: offers.expiresAt,
        message: offers.message,
        previousApplicationStatus: offers.previousApplicationStatus,
        sentAt: offers.sentAt,
        respondedAt: offers.respondedAt,
        candidateResponseMessage: offers.candidateResponseMessage,
        createdAt: offers.createdAt,
        updatedAt: offers.updatedAt,
      })
      .from(offers)
      .innerJoin(applications, eq(offers.applicationId, applications.id))
      .innerJoin(
        candidateProfiles,
        eq(applications.candidateId, candidateProfiles.id),
      )
      .where(
        and(
          eq(candidateProfiles.userId, input.actorUserId),
          eq(offers.status, "sent"),
        ),
      )
      .orderBy(offers.sentAt, offers.id);
  });
}

export async function getCandidateOffer(
  database: typeof db,
  input: { offerId: number; actorUserId: number },
): Promise<Omit<Offer, "createdByUserId">> {
  const offer = await expireOfferIfDue(database, {
    ...input,
    actorRole: "candidate",
  });
  if (!offer) throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  if (offer.status === "draft")
    throw createHttpError("Offer not found", 404, "OFFER_NOT_FOUND");
  const {
    createdByUserId: _createdByUserId,
    applicationStatus: _applicationStatus,
    companyId: _companyId,
    candidateUserId: _candidateUserId,
    ...candidateOffer
  } = offer as LockedOfferContext;
  return candidateOffer;
}
