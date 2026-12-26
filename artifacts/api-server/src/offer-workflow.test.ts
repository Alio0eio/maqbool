import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";

const {
  applicationEvents,
  applications,
  companyMembers,
  notificationOutbox,
  offers,
} =
  await import("@workspace/db");
const {
  createDraftOffer,
  expireOfferIfDue,
  getCandidateOffer,
  getRecruiterOffer,
  listCandidateOffers,
  listRecruiterOffers,
  respondToOffer,
  sendOffer,
  updateDraftOffer,
  withdrawOffer,
} = await import("./services/offer-workflow");
const { createOfferSchema } = await import("@workspace/api-zod/offers");

type TestApplication = {
  id: number;
  status:
    | "applied"
    | "reviewing"
    | "shortlisted"
    | "interviewing"
    | "offered"
    | "hired"
    | "offer_declined"
    | "rejected"
    | "withdrawn";
  stage:
    | "applied"
    | "screening"
    | "interview"
    | "decision"
    | "offer"
    | "hired"
    | "rejected";
  candidateId: number;
  candidateUserId: number;
  companyId: number;
  resumeUrl: string | null;
  coverLetter: string | null;
  rejectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type TestOffer = {
  id: number;
  applicationId: number;
  status: "draft" | "sent" | "accepted" | "declined" | "withdrawn" | "expired";
  salary: string | null;
  currency: string | null;
  employmentType: "full_time" | "part_time" | "contract" | "internship";
  proposedStartDate: string | null;
  expiresAt: Date | null;
  message: string | null;
  createdByUserId: number;
  previousApplicationStatus: TestApplication["status"] | null;
  sentAt: Date | null;
  respondedAt: Date | null;
  candidateResponseMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function createOfferDatabase(
  options: {
    applicationStatus?: TestApplication["status"];
    offer?: Partial<TestOffer>;
    candidateUserId?: number;
    membershipRole?:
      "owner" | "admin" | "recruiter" | "hiring_manager" | "billing_admin";
    membershipStatus?: "active" | "invited" | "inactive";
    membershipCompanyId?: number;
    eventInsertFails?: boolean;
  } = {},
) {
  let application: TestApplication = {
    id: 41,
    status: options.applicationStatus ?? "applied",
    stage: "applied",
    candidateId: 7,
    candidateUserId: options.candidateUserId ?? 70,
    companyId: 9,
    resumeUrl: null,
    coverLetter: null,
    rejectionReason: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-01T00:00:00.000Z"),
  };
  let offer: TestOffer | undefined = options.offer
    ? {
        id: 91,
        applicationId: 41,
        status: "sent",
        salary: "90000.00",
        currency: "USD",
        employmentType: "full_time",
        proposedStartDate: "2027-01-01",
        expiresAt: null,
        message: "We are pleased to offer you this role.",
        createdByUserId: 30,
        previousApplicationStatus: "applied",
        sentAt: new Date("2026-10-02T00:00:00.000Z"),
        respondedAt: null,
        candidateResponseMessage: null,
        createdAt: new Date("2026-10-02T00:00:00.000Z"),
        updatedAt: new Date("2026-10-02T00:00:00.000Z"),
        ...options.offer,
      }
    : undefined;
  const events: Array<Record<string, unknown>> = [];
  let nextOfferId = 100;
  let transactionTail = Promise.resolve();

  function makeQueryLayer(current: {
    application: TestApplication;
    offer: TestOffer | undefined;
    events: Array<Record<string, unknown>>;
    nextOfferId: number;
  }) {
    const select = (selection?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        function rows(): unknown[] {
          if (table === applications) {
            if (selection && "applicationStatus" in selection) {
              return [
                {
                  applicationStatus: current.application.status,
                  companyId: current.application.companyId,
                  candidateUserId: current.application.candidateUserId,
                },
              ];
            }
            if (selection && "candidateId" in selection) {
              return [
                {
                  ...current.application,
                  candidateUserId: current.application.candidateUserId,
                  companyId: current.application.companyId,
                },
              ];
            }
            return [
              {
                id: current.application.id,
                status: current.application.status,
                companyId: current.application.companyId,
              },
            ];
          }
          if (table === companyMembers) {
            return options.membershipRole &&
              (options.membershipStatus ?? "active") === "active" &&
              (options.membershipCompanyId ?? current.application.companyId) ===
                current.application.companyId
              ? [{ role: options.membershipRole }]
              : [];
          }
          if (table === offers) {
            if (!current.offer) return [];
            if (
              selection &&
              "status" in selection &&
              current.offer.status !== "sent"
            ) {
              return [];
            }
            if (
              selection &&
              Object.keys(selection).length === 1 &&
              "id" in selection &&
              (current.offer.status !== "sent" ||
                !current.offer.expiresAt ||
                current.offer.expiresAt.getTime() > Date.now())
            ) {
              return [];
            }
            return [current.offer];
          }
          return [];
        }

        const builder = {
          innerJoin: () => builder,
          where: () => builder,
          for: () => builder,
          limit: async () => rows(),
          orderBy: async () => rows(),
          then: (
            resolve: (value: unknown) => unknown,
            reject: (reason: unknown) => unknown,
          ) => Promise.resolve(rows()).then(resolve, reject),
        };
        return builder;
      },
    });

    return {
      select,
      insert: (table: unknown) => ({
        values: (values: Record<string, unknown>) => {
          if (table === applicationEvents) {
            if (options.eventInsertFails)
              throw new Error("event insert failed");
            current.events.push(values);
            return {
              returning: async () => [{ id: current.events.length }],
            };
          }
          if (table === notificationOutbox) {
            return { onConflictDoNothing: async () => undefined };
          }
          if (table === offers) {
            if (
              current.offer &&
              ["draft", "sent"].includes(current.offer.status)
            ) {
              const error = new Error("duplicate active offer") as Error & {
                code: string;
              };
              error.code = "23505";
              throw error;
            }
            current.offer = {
              id: current.nextOfferId++,
              applicationId: Number(values.applicationId),
              status: values.status as TestOffer["status"],
              salary: values.salary == null ? null : String(values.salary),
              currency:
                values.currency == null ? null : String(values.currency),
              employmentType:
                values.employmentType as TestOffer["employmentType"],
              proposedStartDate:
                values.proposedStartDate == null
                  ? null
                  : String(values.proposedStartDate),
              expiresAt:
                values.expiresAt instanceof Date ? values.expiresAt : null,
              message: values.message == null ? null : String(values.message),
              createdByUserId: Number(values.createdByUserId),
              previousApplicationStatus: null,
              sentAt: null,
              respondedAt: null,
              candidateResponseMessage: null,
              createdAt: values.createdAt as Date,
              updatedAt: values.updatedAt as Date,
            };
            return {
              returning: async () =>
                current.offer ? [{ ...current.offer }] : [],
            };
          }
          throw new Error("Unexpected insert target");
        },
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              if (table === applications) {
                if (values.status)
                  current.application.status =
                    values.status as TestApplication["status"];
                if (values.stage)
                  current.application.stage =
                    values.stage as TestApplication["stage"];
                current.application.updatedAt = values.updatedAt as Date;
                return [
                  {
                    id: current.application.id,
                    status: current.application.status,
                    stage: current.application.stage,
                    resumeUrl: current.application.resumeUrl,
                    coverLetter: current.application.coverLetter,
                    rejectionReason: current.application.rejectionReason,
                    createdAt: current.application.createdAt,
                    updatedAt: current.application.updatedAt,
                  },
                ];
              }
              if (table === offers && current.offer) {
                const expectedStatus =
                  values.status === "expired"
                    ? "sent"
                    : values.status === "sent"
                      ? "draft"
                      : values.status === "accepted" ||
                          values.status === "declined" ||
                          values.status === "withdrawn"
                        ? "sent"
                        : "draft";
                if (current.offer.status !== expectedStatus) return [];
                if (
                  values.status === "expired" &&
                  (!current.offer.expiresAt ||
                    current.offer.expiresAt.getTime() > Date.now())
                ) {
                  return [];
                }
                if (
                  (values.status === "accepted" ||
                    values.status === "declined" ||
                    values.status === "withdrawn") &&
                  current.offer.expiresAt &&
                  current.offer.expiresAt.getTime() <= Date.now()
                ) {
                  return [];
                }
                Object.assign(current.offer, values);
                return [{ ...current.offer }];
              }
              return [];
            },
          }),
        }),
      }),
    };
  }

  const database = {
    select: (selection?: Record<string, unknown>) =>
      makeQueryLayer({ application, offer, events, nextOfferId }).select(
        selection,
      ),
    transaction: async (callback: (transaction: never) => Promise<unknown>) => {
      let release!: () => void;
      const previous = transactionTail;
      transactionTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const staged = {
        application: { ...application },
        offer: offer ? { ...offer } : undefined,
        events: [...events],
        nextOfferId,
      };
      try {
        const result = await callback(makeQueryLayer(staged) as never);
        application = staged.application;
        offer = staged.offer;
        events.splice(0, events.length, ...staged.events);
        nextOfferId = staged.nextOfferId;
        return result;
      } finally {
        release();
      }
    },
  };

  return {
    database: database as never,
    get application() {
      return application;
    },
    get offer() {
      return offer;
    },
    events,
  };
}

const terms = {
  salary: 90000,
  currency: "USD",
  employmentType: "full_time" as const,
  proposedStartDate: "2027-01-01",
  expiresAt: null,
  message: "We are pleased to offer you this role.",
};

describe("offer workflow", () => {
  it("creates and edits drafts while preserving their status", async () => {
    const fake = createOfferDatabase({ membershipRole: "recruiter" });
    const created = await createDraftOffer(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    const edited = await updateDraftOffer(fake.database, {
      offerId: created.id,
      actorUserId: 30,
      terms: { salary: 95000, message: "Updated terms" },
    });

    assert.equal(created.status, "draft");
    assert.equal(edited.salary, "95000.00");
    assert.equal(edited.message, "Updated terms");
    assert.equal(fake.application.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("sends an offer transactionally and restores the prior status when withdrawn", async () => {
    const fake = createOfferDatabase({
      applicationStatus: "reviewing",
      membershipRole: "recruiter",
    });
    const draft = await createDraftOffer(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    const sent = await sendOffer(fake.database, {
      offerId: draft.id,
      actorUserId: 30,
    });
    const history = await listRecruiterOffers(fake.database, {
      applicationId: 41,
      actorUserId: 30,
    });

    assert.equal(sent.status, "sent");
    assert.deepEqual(
      history.map((item) => item.id),
      [draft.id],
    );
    assert.equal(sent.previousApplicationStatus, "reviewing");
    assert.equal(fake.application.status, "offered");
    assert.equal(fake.events[0].type, "offer_sent");
    assert.equal(fake.events[0].newStatus, "offered");
    assert.equal(
      (fake.events[0].metadata as Record<string, unknown>).offerId,
      draft.id,
    );

    const withdrawn = await withdrawOffer(fake.database, {
      offerId: draft.id,
      actorUserId: 30,
    });
    assert.equal(withdrawn.status, "withdrawn");
    assert.equal(fake.application.status, "reviewing");
    assert.equal(fake.events[1].type, "offer_withdrawn");
    await assert.rejects(
      updateDraftOffer(fake.database, {
        offerId: draft.id,
        actorUserId: 30,
        terms: { salary: 100000 },
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 409,
    );
  });

  it("accepts and declines candidate-owned offers with centralized application transitions", async () => {
    const accepted = createOfferDatabase({ membershipRole: "recruiter" });
    const acceptDraft = await createDraftOffer(accepted.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await sendOffer(accepted.database, {
      offerId: acceptDraft.id,
      actorUserId: 30,
    });
    const acceptedOffer = await respondToOffer(accepted.database, {
      offerId: acceptDraft.id,
      actorUserId: 70,
      response: "accepted",
    });
    assert.equal(acceptedOffer.status, "accepted");
    assert.equal(accepted.application.status, "hired");
    assert.equal(accepted.events.at(-1)?.type, "offer_accepted");

    const declined = createOfferDatabase({ membershipRole: "recruiter" });
    const declineDraft = await createDraftOffer(declined.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await sendOffer(declined.database, {
      offerId: declineDraft.id,
      actorUserId: 30,
    });
    const declinedOffer = await respondToOffer(declined.database, {
      offerId: declineDraft.id,
      actorUserId: 70,
      response: "declined",
      responseMessage: "I accepted another position.",
    });
    assert.equal(declinedOffer.status, "declined");
    assert.equal(
      declinedOffer.candidateResponseMessage,
      "I accepted another position.",
    );
    assert.equal(declined.application.status, "offer_declined");
    assert.equal(declined.events.at(-1)?.type, "offer_declined");
  });

  it("rejects duplicate and concurrent candidate responses", async () => {
    const fake = createOfferDatabase({
      membershipRole: "recruiter",
    });
    const draft = await createDraftOffer(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await sendOffer(fake.database, { offerId: draft.id, actorUserId: 30 });

    const results = await Promise.allSettled([
      respondToOffer(fake.database, {
        offerId: draft.id,
        actorUserId: 70,
        response: "accepted",
      }),
      respondToOffer(fake.database, {
        offerId: draft.id,
        actorUserId: 70,
        response: "declined",
      }),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      fake.events.filter((event) => String(event.type).startsWith("offer_"))
        .length,
      2,
    );
    assert.notEqual(fake.application.status, "offered");
  });

  it("expires due offers, restores the prior application status, and rejects late responses", async () => {
    const fake = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await expireOfferIfDue(fake.database, {
      offerId: 91,
      actorUserId: 70,
      actorRole: "candidate",
    });
    assert.equal(expired?.status, "expired");
    assert.equal(fake.application.status, "applied");
    assert.equal(fake.events[0].type, "offer_expired");

    const responseFake = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    await assert.rejects(
      respondToOffer(responseFake.database, {
        offerId: 91,
        actorUserId: 70,
        response: "accepted",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "OFFER_EXPIRED",
    );
    assert.equal(responseFake.offer?.status, "expired");
    assert.equal(responseFake.application.status, "applied");
  });

  it("expires offers during lists and detail retrieval and exposes the updated status", async () => {
    const recruiter = createOfferDatabase({
      applicationStatus: "offered",
      membershipRole: "recruiter",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    const recruiterOffers = await listRecruiterOffers(recruiter.database, {
      applicationId: 41,
      actorUserId: 30,
    });
    assert.equal(recruiterOffers[0]?.status, "expired");
    assert.equal(recruiter.application.status, "applied");

    const recruiterDetail = createOfferDatabase({
      applicationStatus: "offered",
      membershipRole: "recruiter",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    const recruiterOffer = await getRecruiterOffer(recruiterDetail.database, {
      offerId: 91,
      actorUserId: 30,
    });
    assert.equal(recruiterOffer.status, "expired");
    assert.equal(recruiterDetail.application.status, "applied");

    const candidate = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    const candidateOffer = await getCandidateOffer(candidate.database, {
      offerId: 91,
      actorUserId: 70,
    });
    assert.equal(candidateOffer.status, "expired");
    assert.equal(candidate.application.status, "applied");

    const listedCandidate = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    assert.deepEqual(
      await listCandidateOffers(listedCandidate.database, {
        actorUserId: 70,
      }),
      [],
    );
    assert.equal(listedCandidate.offer?.status, "expired");
    assert.equal(listedCandidate.application.status, "applied");
  });

  it("serializes expiration against candidate responses and rejects expired withdrawal or decline", async () => {
    const concurrent = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    const results = await Promise.allSettled([
      expireOfferIfDue(concurrent.database, {
        offerId: 91,
        actorUserId: 70,
        actorRole: "candidate",
      }),
      respondToOffer(concurrent.database, {
        offerId: 91,
        actorUserId: 70,
        response: "accepted",
      }),
    ]);
    assert.equal(concurrent.offer?.status, "expired");
    assert.equal(concurrent.application.status, "applied");
    assert.equal(
      concurrent.events.filter((event) => event.type === "offer_expired")
        .length,
      1,
    );
    assert.equal(
      results.filter(
        (result) => result.status === "rejected" &&
          result.reason?.code === "OFFER_EXPIRED",
      ).length,
      1,
    );

    const declined = createOfferDatabase({
      applicationStatus: "offered",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    await assert.rejects(
      respondToOffer(declined.database, {
        offerId: 91,
        actorUserId: 70,
        response: "declined",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "OFFER_EXPIRED" &&
        "details" in error &&
        (error.details as { offer?: { status?: string } }).offer?.status ===
          "expired",
    );
    assert.equal(declined.offer?.status, "expired");
    assert.equal(declined.application.status, "applied");

    const withdrawn = createOfferDatabase({
      applicationStatus: "offered",
      membershipRole: "recruiter",
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    await assert.rejects(
      withdrawOffer(withdrawn.database, { offerId: 91, actorUserId: 30 }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "OFFER_EXPIRED" &&
        "details" in error &&
        (error.details as { offer?: { status?: string } }).offer?.status ===
          "expired",
    );
    assert.equal(withdrawn.offer?.status, "expired");
    assert.equal(withdrawn.application.status, "applied");
  });

  it("rejects all actions on offers that are already expired", async () => {
    const candidate = createOfferDatabase({
      applicationStatus: "applied",
      offer: { status: "expired" },
    });
    for (const response of ["accepted", "declined"] as const) {
      await assert.rejects(
        respondToOffer(candidate.database, {
          offerId: 91,
          actorUserId: 70,
          response,
        }),
        (error: unknown) =>
          error instanceof Error &&
          "code" in error &&
          error.code === "OFFER_EXPIRED",
      );
    }

    const recruiter = createOfferDatabase({
      applicationStatus: "applied",
      membershipRole: "recruiter",
      offer: { status: "expired" },
    });
    await assert.rejects(
      withdrawOffer(recruiter.database, { offerId: 91, actorUserId: 30 }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "OFFER_EXPIRED",
    );
    assert.equal(candidate.offer?.status, "expired");
    assert.equal(candidate.application.status, "applied");
    assert.equal(recruiter.offer?.status, "expired");
    assert.equal(recruiter.application.status, "applied");
    assert.equal(candidate.events.length + recruiter.events.length, 0);
  });

  it("rolls back expiration if its application event cannot be recorded", async () => {
    const fake = createOfferDatabase({
      applicationStatus: "offered",
      eventInsertFails: true,
      offer: { expiresAt: new Date(Date.now() - 1000) },
    });
    await assert.rejects(
      expireOfferIfDue(fake.database, {
        offerId: 91,
        actorUserId: 70,
        actorRole: "candidate",
      }),
      /event insert failed/,
    );
    assert.equal(fake.offer?.status, "sent");
    assert.equal(fake.application.status, "offered");
    assert.equal(fake.events.length, 0);
  });

  it("limits candidate retrieval to the owner and hides draft offers", async () => {
    const fake = createOfferDatabase({
      membershipRole: "recruiter",
    });
    const draft = await createDraftOffer(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await assert.rejects(
      getCandidateOffer(fake.database, { offerId: draft.id, actorUserId: 70 }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );

    const sentFake = createOfferDatabase({
      membershipRole: "recruiter",
    });
    const sentDraft = await createDraftOffer(sentFake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await sendOffer(sentFake.database, {
      offerId: sentDraft.id,
      actorUserId: 30,
    });
    const candidateOffer = await getCandidateOffer(sentFake.database, {
      offerId: sentDraft.id,
      actorUserId: 70,
    });
    assert.equal(candidateOffer.id, sentDraft.id);
    assert.equal("createdByUserId" in candidateOffer, false);
    assert.equal("candidateUserId" in candidateOffer, false);
    assert.equal("companyId" in candidateOffer, false);
    assert.equal("applicationStatus" in candidateOffer, false);
    const recruiterOffer = await getRecruiterOffer(sentFake.database, {
      offerId: sentDraft.id,
      actorUserId: 30,
    });
    assert.equal("candidateUserId" in recruiterOffer, false);
    assert.equal("companyId" in recruiterOffer, false);
    assert.equal("applicationStatus" in recruiterOffer, false);
    assert.deepEqual(
      await listCandidateOffers(sentFake.database, { actorUserId: 70 }).then(
        (rows) => rows.map((row) => row.id),
      ),
      [sentDraft.id],
    );

    await assert.rejects(
      getCandidateOffer(sentFake.database, {
        offerId: sentDraft.id,
        actorUserId: 71,
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );
  });

  it("rejects candidate responses when the authenticated user does not own the offer", async () => {
    for (const response of ["accepted", "declined"] as const) {
      const fake = createOfferDatabase({
        applicationStatus: "offered",
        offer: { status: "sent" },
      });
      await assert.rejects(
        respondToOffer(fake.database, {
          offerId: 91,
          actorUserId: 71,
          response,
        }),
        (error: unknown) =>
          error instanceof Error &&
          "statusCode" in error &&
          error.statusCode === 404,
      );
      assert.equal(fake.offer?.status, "sent");
      assert.equal(fake.application.status, "offered");
      assert.equal(fake.events.length, 0);
    }
  });

  it("rejects ineligible applications, cross-company recruiters, and repeat sends", async () => {
    const ineligible = createOfferDatabase({
      applicationStatus: "rejected",
      membershipRole: "recruiter",
    });
    await assert.rejects(
      createDraftOffer(ineligible.database, {
        applicationId: 41,
        actorUserId: 30,
        terms,
      }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "APPLICATION_NOT_ELIGIBLE",
    );

    const crossCompany = createOfferDatabase({
      membershipRole: "recruiter",
      membershipCompanyId: 11,
    });
    await assert.rejects(
      createDraftOffer(crossCompany.database, {
        applicationId: 41,
        actorUserId: 30,
        terms,
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );
    await assert.rejects(
      listRecruiterOffers(crossCompany.database, {
        applicationId: 41,
        actorUserId: 30,
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );

    const sent = createOfferDatabase({ membershipRole: "recruiter" });
    const draft = await createDraftOffer(sent.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await sendOffer(sent.database, { offerId: draft.id, actorUserId: 30 });
    await assert.rejects(
      sendOffer(sent.database, { offerId: draft.id, actorUserId: 30 }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        error.code === "INVALID_OFFER_TRANSITION",
    );
  });

  it("requires active offers.manage membership for every recruiter operation", async () => {
    const operations = [
      (database: never) =>
        createDraftOffer(database, {
          applicationId: 41,
          actorUserId: 30,
          terms,
        }),
      (database: never) =>
        listRecruiterOffers(database, {
          applicationId: 41,
          actorUserId: 30,
        }),
      (database: never) =>
        getRecruiterOffer(database, { offerId: 91, actorUserId: 30 }),
      (database: never) =>
        updateDraftOffer(database, {
          offerId: 91,
          actorUserId: 30,
          terms: { salary: 95000 },
        }),
      (database: never) =>
        sendOffer(database, { offerId: 91, actorUserId: 30 }),
      (database: never) =>
        withdrawOffer(database, { offerId: 91, actorUserId: 30 }),
    ];
    const membershipCases = [
      {
        membership: {
          membershipRole: "recruiter" as const,
          membershipCompanyId: 11,
        },
        statusCode: 404,
      },
      {
        membership: {
          membershipRole: "recruiter" as const,
          membershipStatus: "inactive" as const,
        },
        statusCode: 404,
      },
      {
        membership: { membershipRole: "billing_admin" as const },
        statusCode: 403,
      },
    ];

    for (const membershipCase of membershipCases) {
      for (const [index, operation] of operations.entries()) {
        const offerStatus = index === 5 ? "sent" : "draft";
        const fake = createOfferDatabase({
          ...membershipCase.membership,
          offer: { status: offerStatus },
        });
        await assert.rejects(
          operation(fake.database),
          (error: unknown) =>
            error instanceof Error &&
            "statusCode" in error &&
            error.statusCode === membershipCase.statusCode,
        );
        assert.equal(fake.offer?.status, offerStatus);
      }
    }
  });

  it("maps active-offer uniqueness violations to conflicts and permits a new offer after terminal statuses", async () => {
    for (const activeStatus of ["draft", "sent"] as const) {
      const fake = createOfferDatabase({
        membershipRole: "recruiter",
        offer: { status: activeStatus },
      });
      await assert.rejects(
        createDraftOffer(fake.database, {
          applicationId: 41,
          actorUserId: 30,
          terms,
        }),
        (error: unknown) =>
          error instanceof Error &&
          "statusCode" in error &&
          error.statusCode === 409 &&
          "code" in error &&
          error.code === "ACTIVE_OFFER_EXISTS",
      );
    }

    for (const terminalStatus of [
      "accepted",
      "declined",
      "withdrawn",
      "expired",
    ] as const) {
      const fake = createOfferDatabase({
        membershipRole: "recruiter",
        offer: { status: terminalStatus },
      });
      const created = await createDraftOffer(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        terms,
      });
      assert.equal(created.status, "draft");
    }
  });

  it("allows only one successful concurrent active-offer creation", async () => {
    const fake = createOfferDatabase({ membershipRole: "recruiter" });
    const results = await Promise.allSettled([
      createDraftOffer(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        terms,
      }),
      createDraftOffer(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        terms,
      }),
    ]);

    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    const failure = results.find((result) => result.status === "rejected");
    assert.ok(failure && failure.status === "rejected");
    assert.equal(failure.reason.statusCode, 409);
    assert.equal(failure.reason.code, "ACTIVE_OFFER_EXISTS");
  });

  it("rolls back offer, application status, and event when event insertion fails", async () => {
    const fake = createOfferDatabase({
      membershipRole: "recruiter",
      eventInsertFails: true,
    });
    const draft = await createDraftOffer(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      terms,
    });
    await assert.rejects(
      sendOffer(fake.database, { offerId: draft.id, actorUserId: 30 }),
      /event insert failed/,
    );
    assert.equal(fake.offer?.status, "draft");
    assert.equal(fake.application.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("validates offer terms on the API schema", () => {
    assert.equal(createOfferSchema.safeParse(terms).success, true);
    assert.equal(
      createOfferSchema.safeParse({ ...terms, currency: "usd" }).success,
      false,
    );
    assert.equal(
      createOfferSchema.safeParse({ ...terms, salary: -1 }).success,
      false,
    );
    assert.equal(
      createOfferSchema.safeParse({ ...terms, extra: "untrusted" }).success,
      false,
    );
    assert.equal(
      createOfferSchema.safeParse({ ...terms, companyId: 9 }).success,
      false,
    );
  });
});
