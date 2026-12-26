import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import express from "express";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.PORT ??= "5000";
process.env.JWT_SECRET ??= "test-secret";

const {
  applications,
  companyMembers,
  conversations,
  messageReadReceipts,
  messages,
  notificationOutbox,
  users,
} = await import("@workspace/db");
const {
  createConversation,
  getConversation,
  listMessages,
  markConversationRead,
  sendMessage,
} = await import("./services/inbox-workflow");
const { createInboxRouter } = await import("./routes/inbox");
const { errorHandler } = await import("./middlewares/error");
const { generateAccessToken } = await import("./lib/auth");

type StoredMessage = {
  id: number;
  conversationId: number;
  senderUserId: number;
  idempotencyKey: string;
  content: string;
  createdAt: Date;
};
type StoredReceipt = { id: number; messageId: number; readerUserId: number; readAt: Date };
type StoredNotification = Record<string, unknown>;

function createInboxDatabase(options: {
  actorUserId?: number;
  membershipRole?: "owner" | "admin" | "recruiter" | "hiring_manager" | "billing_admin";
  notificationInsertFails?: boolean;
  applicationMatch?: { applicationId: number; companyMemberRole: "owner" | "admin" | "recruiter" | "hiring_manager" | "billing_admin" } | null;
  messages?: StoredMessage[];
} = {}) {
  const initialContext = {
    id: 12,
    applicationId: 41,
    candidateUserId: 70,
    recruiterUserId: 30,
    companyId: 9,
    jobTitle: "Engineer",
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-01T00:00:00.000Z"),
  };
  const initialState = {
    context: initialContext as typeof initialContext | undefined,
    messages: [...(options.messages ?? [])],
    receipts: [] as StoredReceipt[],
    notifications: [] as StoredNotification[],
    nextMessageId: 100,
    nextReceiptId: 200,
  };
  let state = initialState;
  let transactionTail = Promise.resolve();

  function createDatabaseFacade(getState: () => typeof state) {
    function resolveRows(table: unknown, selection: Record<string, unknown>): unknown[] {
      const currentState = getState();
      const fields = Object.keys(selection);
      if (table === conversations) {
        return currentState.context ? [currentState.context] : [];
      }
      if (table === companyMembers) {
        return options.membershipRole ? [{ role: options.membershipRole }] : [];
      }
      if (table === applications) {
        return options.applicationMatch ? [options.applicationMatch] : [];
      }
      if (table === users) {
        return [{
          id: options.actorUserId ?? 30,
          name: "Recruiter",
          email: "recruiter@example.com",
          role: "recruiter",
          avatarUrl: null,
        }];
      }
      if (table === messages) {
        if (fields.includes("total")) {
          const incomingIds = currentState.messages
            .filter((message) => message.senderUserId !== (options.actorUserId ?? 70))
            .map((message) => message.id);
          return [{
            total: incomingIds.filter((id) =>
              !currentState.receipts.some((receipt) =>
                receipt.messageId === id && receipt.readerUserId === (options.actorUserId ?? 70),
              ),
            ).length,
          }];
        }
        if (fields.includes("senderName")) {
          return currentState.messages.map((message) => ({
            ...message,
            senderName: message.senderUserId === 70 ? "Candidate" : "Recruiter",
            senderAvatarUrl: null,
          }));
        }
        if (fields.includes("senderUserId")) return currentState.messages;
        return currentState.messages
          .filter((message) => message.senderUserId !== (options.actorUserId ?? 70))
          .map(({ id }) => ({ id }));
      }
      if (table === messageReadReceipts) return currentState.receipts;
      return [];
    }

    const database = {
      select: (selection: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const currentState = getState();
          let results = resolveRows(table, selection);
          const builder: Record<string, (...args: never[]) => unknown> = {};
          builder.innerJoin = () => builder;
          builder.where = () => builder;
          builder.orderBy = () => builder;
          builder.groupBy = () => builder;
          builder.offset = () => Promise.resolve(results);
          builder.for = () => builder;
          builder.limit = (limit: number) => Promise.resolve(results.slice(0, limit));
          builder.then = (
            resolve: (value: unknown) => unknown,
            reject: (reason: unknown) => unknown,
          ) => Promise.resolve(results).then(resolve, reject);
          return builder;
        },
      }),
      insert: (table: unknown) => ({
        values: (values: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const currentState = getState();
          let inserted: Array<{ id: number }> = [];
          let failed = false;
          const builder = {
            onConflictDoNothing: () => {
              const records = Array.isArray(values) ? values : [values];
              if (table === messages) {
                for (const value of records) {
                  const existing = currentState.messages.find((message) =>
                    message.senderUserId === value.senderUserId &&
                    message.idempotencyKey === value.idempotencyKey,
                  );
                  if (!existing) {
                    const id = currentState.nextMessageId++;
                    currentState.messages.push({
                      id,
                      conversationId: Number(value.conversationId),
                      senderUserId: Number(value.senderUserId),
                      idempotencyKey: String(value.idempotencyKey),
                      content: String(value.content),
                      createdAt: value.createdAt as Date,
                    });
                    inserted.push({ id });
                  }
                }
              } else if (table === messageReadReceipts) {
                for (const value of records) {
                  const exists = currentState.receipts.some((receipt) =>
                    receipt.messageId === value.messageId &&
                    receipt.readerUserId === value.readerUserId,
                  );
                  if (!exists) {
                    const id = currentState.nextReceiptId++;
                    currentState.receipts.push({
                      id,
                      messageId: Number(value.messageId),
                      readerUserId: Number(value.readerUserId),
                      readAt: value.readAt as Date,
                    });
                    inserted.push({ id });
                  }
                }
              } else               if (table === notificationOutbox) {
                if (options.notificationInsertFails) {
                  failed = true;
                  throw new Error("notification insert failed");
                }
                currentState.notifications.push(...records);
              } else if (table === conversations) {
                const value = records[0];
                if (currentState.context?.applicationId !== value.applicationId) {
                  currentState.context = {
                    ...initialContext,
                    id: 13,
                    applicationId: Number(value.applicationId),
                    candidateUserId: Number(value.candidateUserId),
                    recruiterUserId: Number(value.recruiterUserId),
                  };
                  inserted = [{ id: 13 }];
                }
              }
              return builder;
            },
            returning: async () => inserted,
            then: (
              resolve: (value: unknown) => unknown,
              reject: (reason: unknown) => unknown,
            ) => {
              if (failed) return Promise.reject(new Error("notification insert failed")).then(resolve, reject);
              return Promise.resolve(undefined).then(resolve, reject);
            },
          };
          return builder;
        },
      }),
      update: () => ({
        set: () => ({
          where: () => Promise.resolve(undefined),
        }),
      }),
      transaction: async (callback: (transaction: never) => Promise<unknown>) => {
        let release!: () => void;
        const previous = transactionTail;
        transactionTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        const currentState = getState();
        const staged = {
          ...currentState,
          context: currentState.context ? { ...currentState.context } : undefined,
          messages: [...currentState.messages],
          receipts: [...currentState.receipts],
          notifications: [...currentState.notifications],
        };
        try {
          const result = await callback(createDatabaseFacade(() => staged) as never);
          state = staged;
          return result;
        } finally {
          release();
        }
      },
    };
    return database;
  }

  const database = createDatabaseFacade(() => state);
  return {
    database: database as never,
    get messages() { return state.messages; },
    get receipts() { return state.receipts; },
    get notifications() { return state.notifications; },
  };
}

describe("shared Inbox workflows", () => {
  it("creates and retrieves a conversation only for an application relationship", async () => {
    const fake = createInboxDatabase({
      actorUserId: 70,
      applicationMatch: { applicationId: 42, companyMemberRole: "recruiter" },
    });

    describe("shared Inbox API authorization and validation", () => {
      async function withServer(
        action: (baseUrl: string) => Promise<void>,
      ): Promise<void> {
        const app = express();
        app.use(express.json());
        app.use(createInboxRouter({} as never));
        app.use(errorHandler);
        const server = http.createServer(app);
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const address = server.address();
        assert.ok(address && typeof address !== "string");
        try {
          await action(`http://127.0.0.1:${address.port}`);
        } finally {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
          });
        }
      }

      it("requires authentication and blocks admin access to candidate/recruiter inbox routes", async () => {
        await withServer(async (baseUrl) => {
          const unauthenticated = await fetch(`${baseUrl}/conversations/12/messages`);
          assert.equal(unauthenticated.status, 401);

          const adminToken = generateAccessToken(1, { role: "admin" });
          const admin = await fetch(`${baseUrl}/conversations`, {
            headers: { authorization: `Bearer ${adminToken}` },
          });
          assert.equal(admin.status, 403);
        });
      });

      it("rejects invalid message bodies and missing idempotency keys before persistence", async () => {
        await withServer(async (baseUrl) => {
          const candidateToken = generateAccessToken(70, { role: "candidate" });
          const response = await fetch(`${baseUrl}/conversations/12/messages`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${candidateToken}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ content: "   " }),
          });

          assert.equal(response.status, 400);
        });
      });
    });

    const created = await createConversation(fake.database, {
      actorUserId: 70,
      actorRole: "candidate",
      participantId: 30,
      relatedJobId: 12,
    });
    const retrieved = await getConversation(fake.database, 13, 70, "candidate");

    assert.equal(created.created, true);
    assert.equal(created.conversation.applicationId, 42);
    assert.equal(retrieved.id, 13);
    assert.equal(retrieved.relatedJobTitle, "Engineer");
  });

  it("rejects candidates who do not own the conversation application", async () => {
    const fake = createInboxDatabase({ actorUserId: 71 });

    await assert.rejects(
      getConversation(fake.database, 12, 71, "candidate"),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );
  });

  it("requires recruiter message-management membership", async () => {
    const fake = createInboxDatabase({
      actorUserId: 30,
      membershipRole: "billing_admin",
    });

    await assert.rejects(
      getConversation(fake.database, 12, 30, "recruiter"),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 404,
    );
  });

  it("returns the original message on same-key retry and rejects a changed payload", async () => {
    const fake = createInboxDatabase({ actorUserId: 30, membershipRole: "recruiter" });
    const input = {
      conversationId: 12,
      actorUserId: 30,
      actorRole: "recruiter" as const,
      idempotencyKey: "msg-01",
      content: "Hello candidate",
    };

    const first = await sendMessage(fake.database, input);
    const retry = await sendMessage(fake.database, input);

    assert.equal(first.created, true);
    assert.equal(retry.created, false);
    assert.equal(retry.message.id, first.message.id);
    assert.equal(fake.messages.length, 1);
    assert.equal(fake.notifications.length, 1);
    await assert.rejects(
      sendMessage(fake.database, { ...input, content: "Different payload" }),
      (error: unknown) =>
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 409,
    );
  });

  it("serializes concurrent requests with the same idempotency key", async () => {
    const fake = createInboxDatabase({ actorUserId: 30, membershipRole: "recruiter" });
    const input = {
      conversationId: 12,
      actorUserId: 30,
      actorRole: "recruiter" as const,
      idempotencyKey: "concurrent-message",
      content: "One message",
    };

    const [first, second] = await Promise.all([
      sendMessage(fake.database, input),
      sendMessage(fake.database, input),
    ]);

    assert.deepEqual(
      [first.message.id, second.message.id].sort((a, b) => a - b),
      [first.message.id, first.message.id],
    );
    assert.equal(fake.messages.length, 1);
    assert.equal(fake.notifications.length, 1);
  });

  it("creates read receipts only for received messages and makes repeats idempotent", async () => {
    const received: StoredMessage = {
      id: 5,
      conversationId: 12,
      senderUserId: 30,
      idempotencyKey: "recruiter-msg",
      content: "Received",
      createdAt: new Date(),
    };
    const own: StoredMessage = {
      ...received,
      id: 6,
      senderUserId: 70,
      idempotencyKey: "candidate-msg",
      content: "Sent",
    };
    const fake = createInboxDatabase({ actorUserId: 70, messages: [received, own] });
    const input = {
      conversationId: 12,
      actorUserId: 70,
      actorRole: "candidate" as const,
    };

    const first = await markConversationRead(fake.database, input);
    const second = await markConversationRead(fake.database, input);

    assert.equal(first.createdReceipts, 1);
    assert.equal(second.createdReceipts, 0);
    assert.equal(fake.receipts.length, 1);
    assert.equal(fake.receipts[0].messageId, received.id);
    const messagesInThread = await listMessages(fake.database, {
      conversationId: 12,
      actorUserId: 70,
      actorRole: "candidate",
      limit: 10,
    });
    assert.equal(messagesInThread.find((message) => message.id === received.id)?.read, true);
  });

  it("rolls back a message when its notification cannot be queued", async () => {
    const fake = createInboxDatabase({
      actorUserId: 30,
      membershipRole: "recruiter",
      notificationInsertFails: true,
    });

    await assert.rejects(
      sendMessage(fake.database, {
        conversationId: 12,
        actorUserId: 30,
        actorRole: "recruiter",
        idempotencyKey: "rollback-message",
        content: "Must be atomic",
      }),
      /notification insert failed/,
    );
    assert.equal(fake.messages.length, 0);
    assert.equal(fake.notifications.length, 0);
  });
});
