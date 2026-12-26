import { Router, type IRouter } from "express";
import authRouter from "./auth";
import candidatesRouter from "./candidates";
import healthRouter from "./health";
import jobsRouter from "./jobs";
import recruiterRouter from "./recruiter";
import recruiterApplicationsRouter from "./recruiter-applications";
import recruiterCompanyRegistrationRouter from "./recruiter-company-registration";
import { createOffersRouter } from "./offers";
import { createInboxRouter } from "./inbox";
import { config } from "../config";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(candidatesRouter);
router.use(jobsRouter);
router.use(createInboxRouter());
router.use(recruiterCompanyRegistrationRouter);
if (config.recruiter.liveEnabled) {
  router.use(recruiterRouter);
  router.use(recruiterApplicationsRouter);
  router.use(createOffersRouter());
}

export default router;
