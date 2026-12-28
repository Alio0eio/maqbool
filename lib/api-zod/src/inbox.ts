import { z } from "zod";

export const conversationIdParamsSchema = z.object({
  conversationId: z.coerce.number().int().positive(),
}).strict();

export const notificationIdParamsSchema = z.object({
  notificationId: z.coerce.number().int().positive(),
}).strict();

export const createConversationSchema = z.object({
  participantId: z.number().int().positive(),
  relatedJobId: z.number().int().positive().nullable().optional(),
}).strict();

export const createMessageSchema = z.object({
  content: z.string().trim().min(1).max(5000),
}).strict();

export const messageHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  beforeId: z.coerce.number().int().positive().optional(),
}).strict();

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  beforeId: z.coerce.number().int().positive().optional(),
}).strict();

export const idempotencyKeySchema = z.string().trim().min(1).max(200);

export const inboxParticipantResponseSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  email: z.string().optional(),
  role: z.string().optional(),
  avatarUrl: z.string().nullable().optional(),
});

export const inboxMessageResponseSchema = z.object({
  id: z.number().int().positive(),
  conversationId: z.number().int().positive(),
  senderId: z.number().int().positive(),
  sender: inboxParticipantResponseSchema,
  content: z.string(),
  read: z.boolean(),
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export const inboxConversationResponseSchema = z.object({
  id: z.number().int().positive(),
  applicationId: z.number().int().positive(),
  participants: z.array(inboxParticipantResponseSchema),
  lastMessage: inboxMessageResponseSchema.optional(),
  unreadCount: z.number().int().nonnegative(),
  relatedJobTitle: z.string(),
  createdAt: z.string().datetime(),
});

export const inboxNotificationResponseSchema = z.object({
  id: z.number().int().positive(),
  userId: z.number().int().positive(),
  type: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  read: z.boolean(),
  actionUrl: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export const inboxConversationListResponseSchema = z.array(inboxConversationResponseSchema);
export const inboxMessageListResponseSchema = z.array(inboxMessageResponseSchema);
export const inboxNotificationListResponseSchema = z.array(inboxNotificationResponseSchema);

export type InboxParticipantResponse = z.infer<typeof inboxParticipantResponseSchema>;
export type InboxMessageResponse = z.infer<typeof inboxMessageResponseSchema>;
export type InboxConversationResponse = z.infer<typeof inboxConversationResponseSchema>;
export type InboxNotificationResponse = z.infer<typeof inboxNotificationResponseSchema>;
