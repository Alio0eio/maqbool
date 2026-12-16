import { Router, type IRouter } from "express";
import {
  applicationOffersParamsSchema,
  createOfferSchema,
  declineOfferSchema,
  offerIdParamsSchema,
  updateDraftOfferSchema,
} from "@workspace/api-zod/offers";
import { db } from "@workspace/db";
import { authenticate, authorize } from "../middlewares/auth";
import {
  createDraftOffer,
  getCandidateOffer,
  getRecruiterOffer,
  listCandidateOffers,
  listRecruiterOffers,
  respondToOffer,
  sendOffer,
  updateDraftOffer,
  withdrawOffer,
} from "../services/offer-workflow";

type HttpError = Error & {
  statusCode: number;
  code: string;
  details?: unknown;
};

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

function getUserId(req: Express.Request): number {
  const userId = Number(req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw createHttpError(
      "Invalid authentication token",
      401,
      "UNAUTHENTICATED",
    );
  }
  return userId;
}

function validationError(message: string, details: unknown): HttpError {
  return createHttpError(message, 400, "VALIDATION_ERROR", details);
}

export function createOffersRouter(database: typeof db = db): IRouter {
  const router: IRouter = Router();

  router.post(
    "/recruiter/applications/:applicationId/offers",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = applicationOffersParamsSchema.safeParse(req.params);
      const body = createOfferSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        next(
          validationError("Invalid offer data", {
            ...(params.success ? {} : { params: params.error.flatten() }),
            ...(body.success ? {} : { body: body.error.flatten() }),
          }),
        );
        return;
      }
      try {
        const offer = await createDraftOffer(database, {
          applicationId: params.data.applicationId,
          actorUserId: getUserId(req),
          terms: body.data,
        });
        res.status(201).json(offer);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/recruiter/applications/:applicationId/offers",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = applicationOffersParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid application ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await listRecruiterOffers(database, {
            applicationId: params.data.applicationId,
            actorUserId: getUserId(req),
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/recruiter/offers/:offerId",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid offer ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await getRecruiterOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/recruiter/offers/:offerId",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      const body = updateDraftOfferSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        next(
          validationError("Invalid draft offer update", {
            ...(params.success ? {} : { params: params.error.flatten() }),
            ...(body.success ? {} : { body: body.error.flatten() }),
          }),
        );
        return;
      }
      try {
        res.json(
          await updateDraftOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
            terms: body.data,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/recruiter/offers/:offerId/send",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid offer ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await sendOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/recruiter/offers/:offerId/withdraw",
    authenticate,
    authorize("recruiter"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid offer ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await withdrawOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/candidates/offers",
    authenticate,
    authorize("candidate"),
    async (req, res, next) => {
      try {
        res.json(
          await listCandidateOffers(database, { actorUserId: getUserId(req) }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/candidates/offers/:offerId",
    authenticate,
    authorize("candidate"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid offer ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await getCandidateOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/candidates/offers/:offerId/accept",
    authenticate,
    authorize("candidate"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      if (!params.success) {
        next(validationError("Invalid offer ID", params.error.flatten()));
        return;
      }
      try {
        res.json(
          await respondToOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
            response: "accepted",
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/candidates/offers/:offerId/decline",
    authenticate,
    authorize("candidate"),
    async (req, res, next) => {
      const params = offerIdParamsSchema.safeParse(req.params);
      const body = declineOfferSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        next(
          validationError("Invalid offer response", {
            ...(params.success ? {} : { params: params.error.flatten() }),
            ...(body.success ? {} : { body: body.error.flatten() }),
          }),
        );
        return;
      }
      try {
        res.json(
          await respondToOffer(database, {
            offerId: params.data.offerId,
            actorUserId: getUserId(req),
            response: "declined",
            responseMessage: body.data.responseMessage,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
