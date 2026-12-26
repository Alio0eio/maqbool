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
