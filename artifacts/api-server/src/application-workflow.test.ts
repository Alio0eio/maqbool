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
} = await import("@workspace/db");
const {
  isApplicationStageTransitionAllowed,
  isApplicationTransitionAllowed,
  submitApplicationWithEvent,
  transitionApplication,
} =
  await import("./services/application-workflow");

type TestApplication = {
  id: number;
  status: "applied" | "reviewing" | "shortlisted" | "interviewing" | "offered" | "rejected" | "withdrawn";
  stage: "applied" | "screening" | "interview" | "decision" | "offer" | "hired" | "rejected";
  candidateId: number;
  candidateUserId: number;
  companyId: number;
  resumeUrl: string | null;
  coverLetter: string | null;
  rejectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function createWorkflowDatabase(options: {
  application?: Partial<TestApplication> | null;
  candidateUserId?: number;
  membershipRole?: "owner" | "admin" | "recruiter" | "hiring_manager" | "billing_admin";
  eventInsertFails?: boolean;
  notificationInsertFails?: boolean;
} = {}) {
  let application: TestApplication | undefined = options.application === null ? undefined : {
    id: 41,
    status: "applied",
    stage: "applied",
    candidateId: 7,
    candidateUserId: 70,
    companyId: 9,
    resumeUrl: "https://example.com/resume.pdf",
    coverLetter: null,
    rejectionReason: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-01T00:00:00.000Z"),
    ...options.application,
  };
  const events: Array<Record<string, unknown>> = [];
  const deliveredNotifications: Array<Record<string, unknown>> = [];
  let nextEventId = 100;
  let transactionTail = Promise.resolve();

  const database = {
    transaction: async (callback: (transaction: never) => Promise<unknown>) => {
      let release!: () => void;
      const previous = transactionTail;
      transactionTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;

      let stagedApplication = application ? { ...application } : undefined;
      const stagedEvents = [...events];
      const stagedNotifications = [...deliveredNotifications];
      const transaction = {
        select: () => ({
          from: (table: unknown) => {
            const builder = {
              innerJoin: () => builder,
              where: () => builder,
              for: () => builder,
              limit: async () => {
                if (table === applications && stagedApplication) {
                  return [{
                    ...stagedApplication,
                    candidateUserId: options.candidateUserId ?? stagedApplication.candidateUserId,
                    companyId: stagedApplication.companyId,
                  }];
                }
                if (table === companyMembers && options.membershipRole) {
                  return [{ role: options.membershipRole }];
                }
                return [];
              },
              then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
                Promise.resolve([]).then(resolve, reject),
            };
            return builder;
          },
        }),
        update: () => ({
          set: (values: { status?: TestApplication["status"]; stage?: TestApplication["stage"]; updatedAt: Date }) => ({
            where: () => ({
              returning: async () => {
                if (!stagedApplication) return [];
                if (values.status !== undefined) stagedApplication.status = values.status;
                if (values.stage !== undefined) stagedApplication.stage = values.stage;
                stagedApplication.updatedAt = values.updatedAt;
                return [{
                  id: stagedApplication.id,
                  status: stagedApplication.status,
                  stage: stagedApplication.stage,
                  resumeUrl: stagedApplication.resumeUrl,
                  coverLetter: stagedApplication.coverLetter,
                  rejectionReason: stagedApplication.rejectionReason,
                  createdAt: stagedApplication.createdAt,
                  updatedAt: stagedApplication.updatedAt,
                }];
              },
            }),
          }),
        }),
        insert: (table: unknown) => ({
          values: (values: Record<string, unknown>) => {
            if (table === applicationEvents && options.eventInsertFails) {
              throw new Error("event insert failed");
            }
            if (table === applicationEvents) stagedEvents.push(values);
            if (table === notificationOutbox) {
              if (options.notificationInsertFails) {
                throw new Error("notification insert failed");
              }
              stagedNotifications.push(values);
            }
            if (table === applications) {
              stagedApplication = {
                id: 52,
                status: "applied",
                stage: "applied",
                candidateId: Number(values.candidateId),
                candidateUserId: Number(options.candidateUserId ?? 70),
                companyId: 9,
                resumeUrl: String(values.resumeUrl),
                coverLetter: typeof values.coverLetter === "string" ? values.coverLetter : null,
                rejectionReason: null,
                createdAt: values.createdAt as Date,
                updatedAt: values.updatedAt as Date,
              };
            }
            return {
              onConflictDoNothing: async () => undefined,
              returning: async () => {
                if (table === applicationEvents) return [{ id: nextEventId++ }];
                return stagedApplication ? [stagedApplication] : [];
              },
            };
          },
        }),
      };

      try {
        const result = await callback(transaction as never);
        application = stagedApplication;
        events.splice(0, events.length, ...stagedEvents);
        deliveredNotifications.splice(0, deliveredNotifications.length, ...stagedNotifications);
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
    events,
    notifications: deliveredNotifications,
  };
}

describe("application workflow", () => {
  it("records application creation in the same transaction", async () => {
    const fake = createWorkflowDatabase({ application: null });
    const application = await submitApplicationWithEvent(fake.database, {
      jobId: 12,
      candidateId: 7,
      actorUserId: 70,
      resumeUrl: "https://example.com/resume.pdf",
      coverLetter: null,
    });

    assert.equal(application.id, 52);
    assert.equal(fake.events.length, 1);
    assert.equal(fake.events[0].applicationId, 52);
    assert.equal(fake.events[0].type, "application_created");
    assert.equal(fake.events[0].previousStatus, null);
    assert.equal(fake.events[0].newStatus, "applied");
    assert.equal(fake.events[0].actorUserId, 70);
  });

  it("rolls back application creation when its event cannot be inserted", async () => {
    const fake = createWorkflowDatabase({ application: null, eventInsertFails: true });

    await assert.rejects(submitApplicationWithEvent(fake.database, {
      jobId: 12,
      candidateId: 7,
      actorUserId: 70,
      resumeUrl: "https://example.com/resume.pdf",
      coverLetter: null,
    }), /event insert failed/);

    assert.equal(fake.application, undefined);
    assert.equal(fake.events.length, 0);
  });

  it("updates valid recruiter transitions and appends immutable history", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });

    const first = await transitionApplication(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      actorRole: "recruiter",
      nextStatus: "reviewing",
    });
    const firstEvent = { ...fake.events[0] };
    const second = await transitionApplication(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      actorRole: "recruiter",
      nextStatus: "shortlisted",
    });

    assert.equal(first.status, "reviewing");
    assert.equal(second.status, "shortlisted");
    assert.equal(fake.application?.status, "shortlisted");
    assert.equal(fake.events.length, 2);
    assert.equal(fake.events[0].previousStatus, "applied");
    assert.equal(fake.events[0].newStatus, "reviewing");
    assert.equal(fake.events[0].actorUserId, 30);
    assert.deepEqual(fake.events[0], firstEvent);
    assert.equal(fake.events[1].previousStatus, "reviewing");
    assert.equal(fake.events[1].newStatus, "shortlisted");
    assert.equal(fake.notifications.length, 2);
    assert.equal(fake.notifications[0].recipientUserId, 70);
    assert.equal(fake.notifications[0].applicationEventId, 100);
    assert.equal(fake.notifications[0].type, "application_update");
  });

  it("rejects unsupported transitions without changing status or history", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "offered",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 409,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
    assert.equal(fake.notifications.length, 0);
  });

  it("updates valid pipeline stages and records stage history transactionally", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });

    const updated = await transitionApplication(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      actorRole: "recruiter",
      nextStage: "screening",
    });

    assert.equal(updated.status, "applied");
    assert.equal(updated.stage, "screening");
    assert.equal(fake.events.length, 1);
    assert.equal(fake.events[0].type, "stage_changed");
    assert.equal(fake.events[0].previousStatus, null);
    assert.equal(fake.events[0].newStatus, null);
    assert.deepEqual(fake.events[0].metadata, {
      previousStage: "applied",
      newStage: "screening",
    });
  });

  it("rejects invalid pipeline stages without changing state or history", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStage: "hired",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 409,
    );

    assert.equal(fake.application?.stage, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("does not allow users without active company membership to transition", async () => {
    const fake = createWorkflowDatabase();

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("enforces application-management capability for the company member role", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "billing_admin" });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 403,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("rolls back a status update when its event insert fails", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter", eventInsertFails: true });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
      /event insert failed/,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("rolls back a successful transition when its notification cannot be queued", async () => {
    const fake = createWorkflowDatabase({
      membershipRole: "recruiter",
      notificationInsertFails: true,
    });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
      /notification insert failed/,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
    assert.equal(fake.notifications.length, 0);
  });

  it("uses the offer notification type for a successfully sent offer", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });

    const updated = await transitionApplication(fake.database, {
      applicationId: 41,
      actorUserId: 30,
      actorRole: "recruiter",
      offerTransition: true,
      eventType: "offer_sent",
      nextStatus: "offered",
    });

    assert.equal(updated.status, "offered");
    assert.equal(fake.notifications.length, 1);
    assert.equal(fake.notifications[0].type, "offer_received");
  });

  it("allows candidates to withdraw only their own active application", async () => {
    const fake = createWorkflowDatabase();

    const updated = await transitionApplication(fake.database, {
      applicationId: 41,
      actorUserId: 70,
      actorRole: "candidate",
      nextStatus: "withdrawn",
    });

    assert.equal(updated.status, "withdrawn");
    assert.equal(fake.events.length, 1);
    assert.equal(fake.events[0].previousStatus, "applied");
    assert.equal(fake.events[0].newStatus, "withdrawn");
  });

  it("does not allow a candidate to withdraw another candidate's application", async () => {
    const fake = createWorkflowDatabase({ candidateUserId: 71 });

    await assert.rejects(
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 70,
        actorRole: "candidate",
        nextStatus: "withdrawn",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );

    assert.equal(fake.application?.status, "applied");
    assert.equal(fake.events.length, 0);
  });

  it("serializes concurrent transitions so history follows persisted status", async () => {
    const fake = createWorkflowDatabase({ membershipRole: "recruiter" });
    const results = await Promise.allSettled([
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
      transitionApplication(fake.database, {
        applicationId: 41,
        actorUserId: 30,
        actorRole: "recruiter",
        nextStatus: "reviewing",
      }),
    ]);

    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    assert.equal(fake.application?.status, "reviewing");
    assert.equal(fake.events.length, 1);
    assert.equal(fake.events[0].previousStatus, "applied");
    assert.equal(fake.events[0].newStatus, "reviewing");
  });

  it("keeps transitions constrained to the existing lifecycle", () => {
    assert.equal(isApplicationTransitionAllowed("applied", "reviewing", "recruiter"), true);
    assert.equal(isApplicationTransitionAllowed("applied", "offered", "recruiter"), false);
    assert.equal(isApplicationTransitionAllowed("interviewing", "offered", "recruiter"), false);
    assert.equal(isApplicationTransitionAllowed("offered", "withdrawn", "candidate"), false);
    assert.equal(isApplicationStageTransitionAllowed("applied", "screening"), true);
    assert.equal(isApplicationStageTransitionAllowed("applied", "hired"), false);
  });
});
