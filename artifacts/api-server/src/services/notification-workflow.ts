import { and, asc, eq, lte, or, sql } from "drizzle-orm";
import {
  db,
  notifications,
  notificationOutbox,
  type ApplicationEvent,
  type Application,
} from "@workspace/db";

type NotificationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function createMessageNotification(
  transaction: NotificationTransaction,
  input: {
    messageId: number;
    recipientUserId: number;
    senderName: string;
    conversationId: number;
    createdAt: Date;
  },
): Promise<void> {
  await transaction.insert(notificationOutbox).values({
    recipientUserId: input.recipientUserId,
    type: "message",
    title: `New message from ${input.senderName}`,
    body: "You have a new message.",
    actionUrl: `/messages?conversationId=${input.conversationId}`,
    messageId: input.messageId,
    applicationEventId: null,
    idempotencyKey: `message:${input.messageId}:recipient:${input.recipientUserId}`,
    createdAt: input.createdAt,
  }).onConflictDoNothing();
}

export async function createApplicationEventNotification(
  transaction: NotificationTransaction,
  input: {
    eventId: number;
    recipientUserId: number;
    applicationId: number;
    status: Application["status"];
    eventType: ApplicationEvent["type"];
    createdAt: Date;
  },
): Promise<void> {
  const isOffer = input.eventType === "offer_sent";
  await transaction.insert(notificationOutbox).values({
    recipientUserId: input.recipientUserId,
    type: isOffer ? "offer_received" : "application_update",
    title: isOffer ? "You received an offer" : "Application status updated",
    body: `Your application status is now ${input.status.replaceAll("_", " ")}.`,
    actionUrl: `/applications/${input.applicationId}`,
    messageId: null,
    applicationEventId: input.eventId,
    idempotencyKey: `application-event:${input.eventId}:recipient:${input.recipientUserId}`,
    createdAt: input.createdAt,
  }).onConflictDoNothing();
}

export async function dispatchNotificationOutbox(
  database: typeof db,
): Promise<{ delivered: number; failed: number }> {
  const now = new Date();
  const ready = await database
    .select({ id: notificationOutbox.id })
    .from(notificationOutbox)
    .where(or(
      eq(notificationOutbox.deliveryStatus, "pending"),
      and(
        eq(notificationOutbox.deliveryStatus, "failed"),
        lte(notificationOutbox.deliveryNextAttemptAt, now),
      ),
    ))
    .orderBy(asc(notificationOutbox.createdAt), asc(notificationOutbox.id))
    .limit(50);

  let delivered = 0;
  let failed = 0;
  for (const candidate of ready) {
    try {
      const wasDelivered = await database.transaction(async (transaction) => {
        const [item] = await transaction
          .select()
          .from(notificationOutbox)
          .where(and(
            eq(notificationOutbox.id, candidate.id),
            or(
              eq(notificationOutbox.deliveryStatus, "pending"),
              and(
                eq(notificationOutbox.deliveryStatus, "failed"),
                lte(notificationOutbox.deliveryNextAttemptAt, new Date()),
              ),
            ),
          ))
          .for("update", { skipLocked: true })
          .limit(1);

        if (!item) return false;

        await transaction.insert(notifications).values({
          recipientUserId: item.recipientUserId,
          type: item.type,
          title: item.title,
          body: item.body,
          actionUrl: item.actionUrl,
          messageId: item.messageId,
          applicationEventId: item.applicationEventId,
          deliveryOutboxId: item.id,
          idempotencyKey: item.idempotencyKey,
          isRead: false,
          readAt: null,
          createdAt: item.createdAt,
        }).onConflictDoNothing();

        const [inboxNotification] = await transaction
          .select({ id: notifications.id })
          .from(notifications)
          .where(eq(notifications.deliveryOutboxId, item.id))
          .limit(1);
        if (!inboxNotification) {
          throw new Error("Inbox notification could not be persisted");
        }

        const deliveredAt = new Date();
        await transaction
          .update(notificationOutbox)
          .set({
            deliveryStatus: "delivered",
            deliveryAttemptCount: sql`${notificationOutbox.deliveryAttemptCount} + 1`,
            deliveryLastAttemptAt: deliveredAt,
            deliveryDeliveredAt: deliveredAt,
            deliveryLastError: null,
          })
          .where(eq(notificationOutbox.id, item.id));
        return true;
      });
      if (wasDelivered) delivered += 1;
    } catch (error) {
      const now = new Date();
      const message = error instanceof Error ? error.message : String(error);
      const [updated] = await database
        .update(notificationOutbox)
        .set({
          deliveryStatus: "failed",
          deliveryAttemptCount: sql`${notificationOutbox.deliveryAttemptCount} + 1`,
          deliveryLastAttemptAt: now,
          deliveryLastError: message.slice(0, 2000),
          deliveryNextAttemptAt: sql`now() + make_interval(secs => least(3600, 30 * power(2, least(${notificationOutbox.deliveryAttemptCount}, 7))))`,
        })
        .where(and(
          eq(notificationOutbox.id, candidate.id),
          or(
            eq(notificationOutbox.deliveryStatus, "pending"),
            eq(notificationOutbox.deliveryStatus, "failed"),
          ),
        ))
        .returning({ id: notificationOutbox.id });
      if (updated) failed += 1;
    }
  }

  return { delivered, failed };
}
