import { Router, type IRouter } from "express";
import {
  conversationIdParamsSchema,
  createConversationSchema,
  createMessageSchema,
  idempotencyKeySchema,
  messageHistoryQuerySchema,
  notificationIdParamsSchema,
  notificationListQuerySchema,
} from "@workspace/api-zod/inbox";
import { db } from "@workspace/db";
import { authenticate, authorize } from "../middlewares/auth";
import {
  createConversation,
  getConversation,
  listConversations,
  listMessages,
  listNotificationDeliveries,
  listNotifications,
  markAllNotificationsRead,
  markConversationRead,
  markNotificationRead,
  sendMessage,
} from "../services/inbox-workflow";

type HttpError = Error & { statusCode: number; code?: string; details?: unknown };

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

function getUser(req: Express.Request) {
  const userId = Number(req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0 || !req.user) {
    throw createHttpError("Invalid authentication token", 401, "UNAUTHENTICATED");
  }
  if (req.user.role !== "candidate" && req.user.role !== "recruiter") {
    throw createHttpError("Insufficient permissions", 403, "FORBIDDEN");
  }
  return { userId, role: req.user.role };
}

function validationError(message: string, details: unknown): HttpError {
  return createHttpError(message, 400, "VALIDATION_ERROR", details);
}

export function createInboxRouter(database: typeof db = db): IRouter {
  const router: IRouter = Router();

  router.get(
    "/conversations",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      try {
        const user = getUser(req);
        res.json(await listConversations(database, user.userId, user.role));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/conversations",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const body = createConversationSchema.safeParse(req.body);
      if (!body.success) {
        next(validationError("Invalid conversation data", body.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        const result = await createConversation(database, {
          actorUserId: user.userId,
          actorRole: user.role,
          ...body.data,
        });
        res.status(result.created ? 201 : 200).json(result.conversation);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/conversations/:conversationId/messages",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const params = conversationIdParamsSchema.safeParse(req.params);
      const query = messageHistoryQuerySchema.safeParse(req.query);
      if (!params.success || !query.success) {
        next(validationError("Invalid message query", {
          ...(params.success ? {} : { params: params.error.flatten() }),
          ...(query.success ? {} : { query: query.error.flatten() }),
        }));
        return;
      }
      try {
        const user = getUser(req);
        res.json(await listMessages(database, {
          conversationId: params.data.conversationId,
          actorUserId: user.userId,
          actorRole: user.role,
          ...query.data,
        }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/conversations/:conversationId/messages",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const params = conversationIdParamsSchema.safeParse(req.params);
      const body = createMessageSchema.safeParse(req.body);
      const idempotencyKey = idempotencyKeySchema.safeParse(req.get("Idempotency-Key"));
      if (!params.success || !body.success || !idempotencyKey.success) {
        next(validationError("Invalid message data", {
          ...(params.success ? {} : { params: params.error.flatten() }),
          ...(body.success ? {} : { body: body.error.flatten() }),
          ...(idempotencyKey.success
            ? {}
            : { headers: { "Idempotency-Key": "A non-empty key of at most 200 characters is required" } }),
        }));
        return;
      }
      try {
        const user = getUser(req);
        const result = await sendMessage(database, {
          conversationId: params.data.conversationId,
          actorUserId: user.userId,
          actorRole: user.role,
          idempotencyKey: idempotencyKey.data,
          content: body.data.content,
        });
        res.status(result.created ? 201 : 200).json(result.message);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/conversations/:conversationId/read",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const params = conversationIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid conversation ID", params.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        res.json(await markConversationRead(database, {
          conversationId: params.data.conversationId,
          actorUserId: user.userId,
          actorRole: user.role,
        }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/notifications/delivery",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const query = notificationListQuerySchema.safeParse(req.query);
      if (!query.success) {
        next(validationError("Invalid notification delivery query", query.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        res.json(await listNotificationDeliveries(database, {
          actorUserId: user.userId,
          ...query.data,
        }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/notifications",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const query = notificationListQuerySchema.safeParse(req.query);
      if (!query.success) {
        next(validationError("Invalid notification query", query.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        res.json(await listNotifications(database, {
          actorUserId: user.userId,
          ...query.data,
        }));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/notifications/:notificationId/read",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const params = notificationIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid notification ID", params.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        const updated = await markNotificationRead(
          database,
          params.data.notificationId,
          user.userId,
        );
        if (!updated) {
          next(createHttpError("Notification not found", 404, "NOTIFICATION_NOT_FOUND"));
          return;
        }
        res.json({ success: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/notifications/read-all",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      try {
        const user = getUser(req);
        const updatedCount = await markAllNotificationsRead(database, user.userId);
        res.json({ success: true, updatedCount });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/conversations/:conversationId",
    authenticate,
    authorize("candidate", "recruiter"),
    async (req, res, next) => {
      const params = conversationIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid conversation ID", params.error.flatten()));
        return;
      }
      try {
        const user = getUser(req);
        res.json(await getConversation(
          database,
          params.data.conversationId,
          user.userId,
          user.role,
        ));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
