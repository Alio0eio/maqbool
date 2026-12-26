import {
  and,
  count,
  desc,
  eq,
  inArray,
  lt,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import {
  applications,
  candidateProfiles,
  companyMembers,
  conversations,
  db,
  jobs,
  messageReadReceipts,
  messages,
  notifications,
  notificationOutbox,
  users,
} from "@workspace/db";
import type { UserRole } from "../middlewares/auth";
import { createMessageNotification } from "./notification-workflow";
import { roleCapabilities } from "./recruiter-authorization";

type InboxTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DatabaseOrTransaction = typeof db | InboxTransaction;
type HttpError = Error & { statusCode: number; code?: string };

function createHttpError(message: string, statusCode: number, code?: string): HttpError {
  const error = new Error(message) as HttpError;
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

type ConversationContext = {
  id: number;
  applicationId: number;
  candidateUserId: number;
  recruiterUserId: number;
  companyId: number;
  jobTitle: string;
  createdAt: Date;
  updatedAt: Date;
};

async function getAuthorizedConversation(
  database: DatabaseOrTransaction,
  conversationId: number,
  actorUserId: number,
  actorRole: UserRole,
): Promise<ConversationContext> {
  const [conversation] = await database
    .select({
      id: conversations.id,
      applicationId: conversations.applicationId,
      candidateUserId: conversations.candidateUserId,
      recruiterUserId: conversations.recruiterUserId,
      companyId: jobs.companyId,
      jobTitle: jobs.title,
      createdAt: conversations.createdAt,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .innerJoin(applications, eq(conversations.applicationId, applications.id))
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conversation) {
    throw createHttpError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  if (actorRole === "candidate") {
    if (conversation.candidateUserId !== actorUserId) {
      throw createHttpError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
    }
    return conversation;
  }

  if (actorRole !== "recruiter") {
    throw createHttpError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  const [membership] = await database
    .select({ role: companyMembers.role })
    .from(companyMembers)
    .where(and(
      eq(companyMembers.companyId, conversation.companyId),
      eq(companyMembers.userId, actorUserId),
      eq(companyMembers.status, "active"),
    ))
    .limit(1);

  if (!membership || !roleCapabilities[membership.role].includes("messages.manage")) {
    throw createHttpError("Conversation not found", 404, "CONVERSATION_NOT_FOUND");
  }

  return conversation;
}

function messageDto(
  message: {
    id: number;
    conversationId: number;
    senderUserId: number;
    senderName: string;
    senderAvatarUrl: string | null;
    content: string;
    createdAt: Date;
  },
  receipts: Array<{ messageId: number; readerUserId: number; readAt: Date }>,
) {
  const messageReceipts = receipts.filter((receipt) => receipt.messageId === message.id);
  const [recipientReceipt] = messageReceipts
    .filter((receipt) => receipt.readerUserId !== message.senderUserId)
    .sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
  return {
    id: message.id,
    conversationId: message.conversationId,
    senderId: message.senderUserId,
    sender: {
      id: message.senderUserId,
      name: message.senderName,
      avatarUrl: message.senderAvatarUrl,
    },
    content: message.content,
    read: Boolean(recipientReceipt),
    readAt: recipientReceipt?.readAt.toISOString() ?? null,
    createdAt: message.createdAt.toISOString(),
  };
}

export async function createConversation(
  database: typeof db,
  input: {
    actorUserId: number;
    actorRole: Extract<UserRole, "candidate" | "recruiter">;
    participantId: number;
    relatedJobId?: number | null;
  },
): Promise<{ conversation: Awaited<ReturnType<typeof getConversation>>; created: boolean }> {
  const result = await database.transaction(async (transaction) => {
    let applicationId: number | undefined;

    if (input.actorRole === "candidate") {
      const matches = await transaction
        .select({
          applicationId: applications.id,
          companyMemberRole: companyMembers.role,
        })
        .from(applications)
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(
          companyMembers,
          and(
            eq(companyMembers.companyId, jobs.companyId),
            eq(companyMembers.userId, input.participantId),
            eq(companyMembers.status, "active"),
          ),
        )
        .where(and(
          eq(candidateProfiles.userId, input.actorUserId),
          ...(input.relatedJobId ? [eq(jobs.id, input.relatedJobId)] : []),
        ))
        .limit(2);

      const authorizedMatches = matches.filter((match) =>
        roleCapabilities[match.companyMemberRole].includes("messages.manage"),
      );
      if (authorizedMatches.length > 1) {
        throw createHttpError(
          "A job ID is required when this recruiter has multiple applications",
          409,
          "APPLICATION_REQUIRED",
        );
      }
      applicationId = authorizedMatches[0]?.applicationId;
    } else {
      const matches = await transaction
        .select({
          applicationId: applications.id,
          companyMemberRole: companyMembers.role,
        })
        .from(applications)
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(
          companyMembers,
          and(
            eq(companyMembers.companyId, jobs.companyId),
            eq(companyMembers.userId, input.actorUserId),
            eq(companyMembers.status, "active"),
          ),
        )
        .where(and(
          eq(candidateProfiles.userId, input.participantId),
          ...(input.relatedJobId ? [eq(jobs.id, input.relatedJobId)] : []),
        ))
        .limit(2);

      const authorizedMatches = matches.filter((match) =>
        roleCapabilities[match.companyMemberRole].includes("messages.manage"),
      );
      if (authorizedMatches.length > 1) {
        throw createHttpError(
          "A job ID is required when this candidate has multiple applications",
          409,
          "APPLICATION_REQUIRED",
        );
      }
      applicationId = authorizedMatches[0]?.applicationId;
    }

    if (applicationId === undefined) {
      throw createHttpError(
        "No authorized application was found for this conversation",
        404,
        "APPLICATION_NOT_FOUND",
      );
    }

    const candidateUserId = input.actorRole === "candidate"
      ? input.actorUserId
      : input.participantId;
    const recruiterUserId = input.actorRole === "recruiter"
      ? input.actorUserId
      : input.participantId;
    const [inserted] = await transaction
      .insert(conversations)
      .values({ applicationId, candidateUserId, recruiterUserId })
      .onConflictDoNothing({ target: conversations.applicationId })
      .returning({ id: conversations.id });

    if (inserted) return { id: inserted.id, created: true };

    const [existing] = await transaction
      .select({
        id: conversations.id,
        recruiterUserId: conversations.recruiterUserId,
      })
      .from(conversations)
      .where(eq(conversations.applicationId, applicationId))
      .limit(1);

    if (!existing) {
      throw createHttpError("Conversation could not be created", 500);
    }
    if (input.actorRole === "candidate" && existing.recruiterUserId !== input.participantId) {
      throw createHttpError(
        "A conversation already exists for this application with another recruiter",
        409,
        "CONVERSATION_EXISTS",
      );
    }
    return { id: existing.id, created: false };
  });

  return {
    conversation: await getConversation(database, result.id, input.actorUserId, input.actorRole),
    created: result.created,
  };
}

export async function getConversation(
  database: typeof db,
  conversationId: number,
  actorUserId: number,
  actorRole: UserRole,
) {
  const conversation = await getAuthorizedConversation(
    database,
    conversationId,
    actorUserId,
    actorRole,
  );
  const [candidate, recruiter, [lastMessage], [unread]] = await Promise.all([
    database
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(eq(users.id, conversation.candidateUserId))
      .limit(1),
    database
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(eq(users.id, conversation.recruiterUserId))
      .limit(1),
    database
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderUserId: messages.senderUserId,
        senderName: users.name,
        senderAvatarUrl: users.avatarUrl,
        content: messages.content,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderUserId, users.id))
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1),
    database
      .select({ total: count() })
      .from(messages)
      .where(and(
        eq(messages.conversationId, conversation.id),
        ne(messages.senderUserId, actorUserId),
        notExists(
          database
            .select({ id: messageReadReceipts.id })
            .from(messageReadReceipts)
            .where(and(
              eq(messageReadReceipts.messageId, messages.id),
              eq(messageReadReceipts.readerUserId, actorUserId),
            )),
        ),
      )),
  ]);
  const lastMessageReceipts = lastMessage
    ? await database
        .select({
          messageId: messageReadReceipts.messageId,
          readerUserId: messageReadReceipts.readerUserId,
          readAt: messageReadReceipts.readAt,
        })
        .from(messageReadReceipts)
        .where(eq(messageReadReceipts.messageId, lastMessage.id))
    : [];

  return {
    id: conversation.id,
    applicationId: conversation.applicationId,
    participants: [candidate[0], recruiter[0]].filter(Boolean),
    ...(lastMessage
      ? {
          lastMessage: messageDto(lastMessage, lastMessageReceipts),
        }
      : {}),
    unreadCount: Number(unread.total),
    relatedJobTitle: conversation.jobTitle,
    createdAt: conversation.createdAt.toISOString(),
  };
}

export async function listConversations(
  database: typeof db,
  actorUserId: number,
  actorRole: Extract<UserRole, "candidate" | "recruiter">,
) {
  const query = database
    .select({ id: conversations.id })
    .from(conversations);
  const rows = actorRole === "candidate"
    ? await query
        .where(eq(conversations.candidateUserId, actorUserId))
        .orderBy(desc(conversations.updatedAt), desc(conversations.id))
        .limit(50)
    : await query
        .innerJoin(applications, eq(conversations.applicationId, applications.id))
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(
          companyMembers,
          and(
            eq(companyMembers.companyId, jobs.companyId),
            eq(companyMembers.userId, actorUserId),
            eq(companyMembers.status, "active"),
          ),
        )
        .where(inArray(companyMembers.role, [
          "owner",
          "admin",
          "recruiter",
          "hiring_manager",
        ]))
        .orderBy(desc(conversations.updatedAt), desc(conversations.id))
        .limit(50);

  return Promise.all(rows.map(({ id }) =>
    getConversation(database, id, actorUserId, actorRole),
  ));
}

export async function listMessages(
  database: typeof db,
  input: {
    conversationId: number;
    actorUserId: number;
    actorRole: UserRole;
    limit: number;
    beforeId?: number;
  },
) {
  await getAuthorizedConversation(
    database,
    input.conversationId,
    input.actorUserId,
    input.actorRole,
  );
  const filters = [eq(messages.conversationId, input.conversationId)];
  if (input.beforeId !== undefined) filters.push(lt(messages.id, input.beforeId));
  const page = await database
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      senderUserId: messages.senderUserId,
      senderName: users.name,
      senderAvatarUrl: users.avatarUrl,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(users, eq(messages.senderUserId, users.id))
    .where(and(...filters))
    .orderBy(desc(messages.id))
    .limit(input.limit);
  const ordered = page.reverse();
  if (!ordered.length) return [];
  const receipts = await database
    .select({
      messageId: messageReadReceipts.messageId,
      readerUserId: messageReadReceipts.readerUserId,
      readAt: messageReadReceipts.readAt,
    })
    .from(messageReadReceipts)
    .where(inArray(
      messageReadReceipts.messageId,
      ordered.map((message) => message.id),
    ));
  return ordered.map((message) => messageDto(message, receipts));
}

export async function sendMessage(
  database: typeof db,
  input: {
    conversationId: number;
    actorUserId: number;
    actorRole: UserRole;
    idempotencyKey: string;
    content: string;
  },
): Promise<{ message: Awaited<ReturnType<typeof listMessages>>[number]; created: boolean }> {
  const result = await database.transaction(async (transaction) => {
    const conversation = await getAuthorizedConversation(
      transaction,
      input.conversationId,
      input.actorUserId,
      input.actorRole,
    );
    const [existing] = await transaction
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderUserId: messages.senderUserId,
        content: messages.content,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(and(
        eq(messages.senderUserId, input.actorUserId),
        eq(messages.idempotencyKey, input.idempotencyKey),
      ))
      .limit(1);

    if (existing) {
      if (
        existing.conversationId !== input.conversationId ||
        existing.content !== input.content
      ) {
        throw createHttpError(
          "The idempotency key was already used with a different message",
          409,
          "IDEMPOTENCY_KEY_REUSED",
        );
      }
      return { id: existing.id, created: false };
    }

    const now = new Date();
    const [inserted] = await transaction
      .insert(messages)
      .values({
        conversationId: input.conversationId,
        senderUserId: input.actorUserId,
        idempotencyKey: input.idempotencyKey,
        content: input.content,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: messages.id });

    if (!inserted) {
      const [concurrent] = await transaction
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          content: messages.content,
        })
        .from(messages)
        .where(and(
          eq(messages.senderUserId, input.actorUserId),
          eq(messages.idempotencyKey, input.idempotencyKey),
        ))
        .limit(1);
      if (
        !concurrent ||
        concurrent.conversationId !== input.conversationId ||
        concurrent.content !== input.content
      ) {
        throw createHttpError(
          "The idempotency key was already used with a different message",
          409,
          "IDEMPOTENCY_KEY_REUSED",
        );
      }
      return { id: concurrent.id, created: false };
    }

    const [sender] = await transaction
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, input.actorUserId))
      .limit(1);
    if (!sender) throw createHttpError("Sender not found", 401, "UNAUTHENTICATED");

    await createMessageNotification(transaction, {
      messageId: inserted.id,
      recipientUserId: input.actorUserId === conversation.candidateUserId
        ? conversation.recruiterUserId
        : conversation.candidateUserId,
      senderName: sender.name,
      conversationId: conversation.id,
      createdAt: now,
    });
    await transaction
      .update(conversations)
      .set({ updatedAt: now })
      .where(eq(conversations.id, conversation.id));
    return { id: inserted.id, created: true };
  });

  const [message] = await listMessages(database, {
    conversationId: input.conversationId,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    limit: 1,
    beforeId: result.id + 1,
  });
  if (!message || message.id !== result.id) {
    throw createHttpError("Message could not be retrieved after sending", 500);
  }
  return { message, created: result.created };
}

export async function markConversationRead(
  database: typeof db,
  input: {
    conversationId: number;
    actorUserId: number;
    actorRole: UserRole;
  },
): Promise<{ createdReceipts: number }> {
  return database.transaction(async (transaction) => {
    await getAuthorizedConversation(
      transaction,
      input.conversationId,
      input.actorUserId,
      input.actorRole,
    );
    const received = await transaction
      .select({ id: messages.id })
      .from(messages)
      .where(and(
        eq(messages.conversationId, input.conversationId),
        ne(messages.senderUserId, input.actorUserId),
      ));
    if (!received.length) return { createdReceipts: 0 };

    const now = new Date();
    const inserted = await transaction
      .insert(messageReadReceipts)
      .values(received.map(({ id }) => ({
        messageId: id,
        readerUserId: input.actorUserId,
        readAt: now,
      })))
      .onConflictDoNothing()
      .returning({ id: messageReadReceipts.id });
    return { createdReceipts: inserted.length };
  });
}

export async function listNotifications(
  database: typeof db,
  input: { actorUserId: number; limit: number; beforeId?: number },
) {
  const filters = [eq(notifications.recipientUserId, input.actorUserId)];
  if (input.beforeId !== undefined) filters.push(lt(notifications.id, input.beforeId));
  const rows = await database
    .select({
      id: notifications.id,
      recipientUserId: notifications.recipientUserId,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      actionUrl: notifications.actionUrl,
      isRead: notifications.isRead,
      createdAt: notifications.createdAt,
      deliveryStatus: notificationOutbox.deliveryStatus,
      deliveryAttemptCount: notificationOutbox.deliveryAttemptCount,
      deliveryLastAttemptAt: notificationOutbox.deliveryLastAttemptAt,
      deliveryDeliveredAt: notificationOutbox.deliveryDeliveredAt,
      deliveryLastError: notificationOutbox.deliveryLastError,
      deliveryNextAttemptAt: notificationOutbox.deliveryNextAttemptAt,
    })
    .from(notifications)
    .innerJoin(
      notificationOutbox,
      eq(notifications.deliveryOutboxId, notificationOutbox.id),
    )
    .where(and(...filters))
    .orderBy(desc(notifications.id))
    .limit(input.limit);
  return rows.map((notification) => ({
    id: notification.id,
    userId: notification.recipientUserId,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    read: notification.isRead,
    actionUrl: notification.actionUrl,
    createdAt: notification.createdAt.toISOString(),
    deliveryStatus: notification.deliveryStatus,
    deliveryAttemptCount: notification.deliveryAttemptCount,
    deliveryLastAttemptAt: notification.deliveryLastAttemptAt?.toISOString() ?? null,
    deliveryDeliveredAt: notification.deliveryDeliveredAt?.toISOString() ?? null,
    deliveryLastError: notification.deliveryLastError === null
      ? null
      : "Delivery attempt failed",
    deliveryNextAttemptAt: notification.deliveryNextAttemptAt.toISOString(),
  }));
}

export async function listNotificationDeliveries(
  database: typeof db,
  input: { actorUserId: number; limit: number; beforeId?: number },
) {
  const filters = [eq(notificationOutbox.recipientUserId, input.actorUserId)];
  if (input.beforeId !== undefined) {
    filters.push(lt(notificationOutbox.id, input.beforeId));
  }
  const rows = await database
    .select({
      id: notificationOutbox.id,
      notificationId: notifications.id,
      userId: notificationOutbox.recipientUserId,
      type: notificationOutbox.type,
      sourceMessageId: notificationOutbox.messageId,
      sourceApplicationEventId: notificationOutbox.applicationEventId,
      deliveryStatus: notificationOutbox.deliveryStatus,
      deliveryAttemptCount: notificationOutbox.deliveryAttemptCount,
      deliveryLastAttemptAt: notificationOutbox.deliveryLastAttemptAt,
      deliveryDeliveredAt: notificationOutbox.deliveryDeliveredAt,
      deliveryLastError: notificationOutbox.deliveryLastError,
      deliveryNextAttemptAt: notificationOutbox.deliveryNextAttemptAt,
      createdAt: notificationOutbox.createdAt,
    })
    .from(notificationOutbox)
    .leftJoin(
      notifications,
      eq(notifications.deliveryOutboxId, notificationOutbox.id),
    )
    .where(and(...filters))
    .orderBy(desc(notificationOutbox.id))
    .limit(input.limit);
  return rows.map((delivery) => ({
    id: delivery.id,
    notificationId: delivery.notificationId,
    userId: delivery.userId,
    type: delivery.type,
    sourceMessageId: delivery.sourceMessageId,
    sourceApplicationEventId: delivery.sourceApplicationEventId,
    deliveryStatus: delivery.deliveryStatus,
    deliveryAttemptCount: delivery.deliveryAttemptCount,
    lastAttemptAt: delivery.deliveryLastAttemptAt?.toISOString() ?? null,
    deliveredAt: delivery.deliveryDeliveredAt?.toISOString() ?? null,
    lastError: delivery.deliveryLastError === null ? null : "Delivery attempt failed",
    nextAttemptAt: delivery.deliveryNextAttemptAt.toISOString(),
    createdAt: delivery.createdAt.toISOString(),
  }));
}

export async function markNotificationRead(
  database: typeof db,
  notificationId: number,
  actorUserId: number,
): Promise<boolean> {
  const [updated] = await database
    .update(notifications)
    .set({ isRead: true, readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(
      eq(notifications.id, notificationId),
      eq(notifications.recipientUserId, actorUserId),
    ))
    .returning({ id: notifications.id });
  return Boolean(updated);
}

export async function markAllNotificationsRead(
  database: typeof db,
  actorUserId: number,
): Promise<number> {
  const updated = await database
    .update(notifications)
    .set({ isRead: true, readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(
      eq(notifications.recipientUserId, actorUserId),
      eq(notifications.isRead, false),
    ))
    .returning({ id: notifications.id });
  return updated.length;
}
