import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";

const { notificationOutbox, notifications } = await import("@workspace/db");
const { dispatchNotificationOutbox } = await import("./services/notification-workflow");

function createOutboxDatabase() {
  let remainingInsertFailures = 1;
  const state = {
    item: {
      id: 8,
      recipientUserId: 70,
      type: "application_update",
      title: "Application status updated",
      body: "Your application status is now reviewing.",
      actionUrl: "/applications/41",
      messageId: null,
      applicationEventId: 90,
      idempotencyKey: "application-event:90:recipient:70",
      deliveryStatus: "pending" as "pending" | "delivered" | "failed",
      deliveryAttemptCount: 0,
      deliveryLastAttemptAt: null as Date | null,
      deliveryDeliveredAt: null as Date | null,
      deliveryLastError: null as string | null,
      deliveryNextAttemptAt: new Date(Date.now() - 1000),
      createdAt: new Date(),
    },
    inbox: [] as Array<Record<string, unknown>>,
  };

  function createFacade(current: typeof state) {
    const database = {
      select: (selection?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          let rows: unknown[] = [];
          if (table === notificationOutbox && current.item.id === 8) {
            const eligible = current.item.deliveryStatus === "pending" ||
              (current.item.deliveryStatus === "failed" &&
                current.item.deliveryNextAttemptAt.getTime() <= Date.now());
            rows = eligible
              ? [selection ? { id: current.item.id } : { ...current.item }]
              : [];
          } else if (table === notifications) {
            rows = current.inbox.filter(
              (item) => item.deliveryOutboxId === current.item.id,
            ).map((item) => ({ id: item.id }));
          }
          const builder: Record<string, (...args: never[]) => unknown> = {};
          builder.where = () => builder;
          builder.orderBy = () => builder;
          builder.for = () => builder;
          builder.limit = (limit: number) => Promise.resolve(rows.slice(0, limit));
          builder.then = (
            resolve: (value: unknown) => unknown,
            reject: (reason: unknown) => unknown,
          ) => Promise.resolve(rows).then(resolve, reject);
          return builder;
        },
      }),
      insert: (table: unknown) => ({
        values: (value: Record<string, unknown>) => {
          const builder = {
            onConflictDoNothing: () => {
              if (table !== notifications) return builder;
              if (remainingInsertFailures > 0) {
                remainingInsertFailures -= 1;
                throw new Error("temporary inbox failure");
              }
              if (!current.inbox.some((item) => item.deliveryOutboxId === value.deliveryOutboxId)) {
                current.inbox.push({ id: 21, ...value });
              }
              return builder;
            },
            then: (
              resolve: (value: unknown) => unknown,
              reject: (reason: unknown) => unknown,
            ) => Promise.resolve(undefined).then(resolve, reject),
          };
          return builder;
        },
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => {
          let updated = false;
          const applyUpdate = () => {
            if (updated || table !== notificationOutbox || current.item.id !== 8) return;
            updated = true;
            if (values.deliveryStatus === "delivered") {
              current.item.deliveryStatus = "delivered";
              current.item.deliveryDeliveredAt = values.deliveryDeliveredAt as Date;
              current.item.deliveryLastError = null;
            } else if (values.deliveryStatus === "failed") {
              current.item.deliveryStatus = "failed";
              current.item.deliveryLastError = values.deliveryLastError as string;
              current.item.deliveryNextAttemptAt = new Date(Date.now() + 30_000);
            }
            if ("deliveryAttemptCount" in values) current.item.deliveryAttemptCount += 1;
            if ("deliveryLastAttemptAt" in values) {
              current.item.deliveryLastAttemptAt = values.deliveryLastAttemptAt as Date;
            }
          };
          const builder = {
            where: () => builder,
            returning: async () => {
              applyUpdate();
              return [{ id: current.item.id }];
            },
            then: (
              resolve: (value: unknown) => unknown,
              reject: (reason: unknown) => unknown,
            ) => {
              applyUpdate();
              return Promise.resolve(undefined).then(resolve, reject);
            },
          };
          return builder;
        },
      }),
      transaction: async (callback: (transaction: never) => Promise<unknown>) => {
        const staged = {
          ...current,
          item: { ...current.item },
          inbox: [...current.inbox],
        };
        const result = await callback(createFacade(staged) as never);
        Object.assign(current.item, staged.item);
        current.inbox.splice(0, current.inbox.length, ...staged.inbox);
        return result;
      },
    };
    return database;
  }

  return { database: createFacade(state) as never, state };
}

describe("notification transactional outbox", () => {
  it("tracks failures and retries without duplicating Inbox notifications", async () => {
    const fake = createOutboxDatabase();

    const failed = await dispatchNotificationOutbox(fake.database);
    assert.deepEqual(failed, { delivered: 0, failed: 1 });
    assert.equal(fake.state.item.deliveryStatus, "failed");
    assert.equal(fake.state.item.deliveryAttemptCount, 1);
    assert.equal(fake.state.item.deliveryLastError, "temporary inbox failure");
    assert.ok(fake.state.item.deliveryNextAttemptAt.getTime() > Date.now());
    assert.equal(fake.state.inbox.length, 0);

    assert.deepEqual(await dispatchNotificationOutbox(fake.database), {
      delivered: 0,
      failed: 0,
    });

    fake.state.item.deliveryNextAttemptAt = new Date(Date.now() - 1000);
    assert.deepEqual(await dispatchNotificationOutbox(fake.database), {
      delivered: 1,
      failed: 0,
    });
    assert.equal(fake.state.item.deliveryStatus, "delivered");
    assert.equal(fake.state.item.deliveryAttemptCount, 2);
    assert.ok(fake.state.item.deliveryDeliveredAt instanceof Date);
    assert.equal(fake.state.inbox.length, 1);

    assert.deepEqual(await dispatchNotificationOutbox(fake.database), {
      delivered: 0,
      failed: 0,
    });
    assert.equal(fake.state.inbox.length, 1);
  });
});
