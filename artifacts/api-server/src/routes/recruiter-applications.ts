import { Router, type IRouter } from "express";
import { and, asc, count, desc, eq, gte, ilike, inArray, notInArray, or, sql } from "drizzle-orm";
import {
  applicationEvents,
  applications,
  candidateProfiles,
  companyMembers,
  companies,
  db,
  interviews,
  jobs,
  users,
} from "@workspace/db";
import {
  recruiterApplicationStages,
  recruiterApplicationStatuses,
  recruiterApplicationListQuerySchema,
  recruiterApplicationComparisonSchema,
  recruiterApplicationEventQuerySchema,
  recruiterApplicationParamsSchema,
  recruiterApplicationStageTransitionSchema,
  recruiterApplicationTransitionSchema,
  recruiterBulkApplicationStageSchema,
  recruiterBulkApplicationStatusSchema,
  recruiterCandidateListQuerySchema,
  recruiterCandidateParamsSchema,
  recruiterJobApplicantsParamsSchema,
  recruiterPipelineQuerySchema,
  type RecruiterCapability,
  type RecruiterApplicationListQuery,
  type RecruiterApplicationStageTransition,
  type RecruiterApplicationTransition,
  type RecruiterTenantRole,
} from "@workspace/api-zod/recruiter";
import { authenticate, authorize } from "../middlewares/auth";
import { createResumeStorage, type ResumeStorage } from "../lib/resume-storage";
import { transitionApplication } from "../services/application-workflow";
import { requireCapability, roleCapabilities } from "../services/recruiter-authorization";

type HttpError = Error & { statusCode: number; code: string; details?: unknown };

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
    throw createHttpError("Invalid authentication token", 401, "UNAUTHENTICATED");
  }
  return userId;
}

function rolesWithCapability(capability: RecruiterCapability): RecruiterTenantRole[] {
  return (Object.keys(roleCapabilities) as RecruiterTenantRole[]).filter((role) =>
    roleCapabilities[role].includes(capability),
  );
}

function companyMembershipScope(userId: number, capability: RecruiterCapability) {
  return and(
    eq(companyMembers.userId, userId),
    eq(companyMembers.status, "active"),
    inArray(companyMembers.role, rolesWithCapability(capability)),
    eq(companyMembers.companyId, jobs.companyId),
  );
}

export function createRecruiterApplicationsRouter(
  database: typeof db = db,
  resumeStorage: ResumeStorage = createResumeStorage(),
): IRouter {
  const router: IRouter = Router();
  router.use(authenticate, authorize("recruiter"));

  async function getApplicationList(
    query: RecruiterApplicationListQuery,
    userId: number,
    jobId?: number,
  ) {
    const filters = [companyMembershipScope(userId, "applications.view")];
    if (query.status !== undefined) filters.push(eq(applications.status, query.status));
    if (query.stage !== undefined) filters.push(eq(applications.stage, query.stage));
    if (jobId !== undefined) filters.push(eq(jobs.id, jobId));
    else if (query.jobId !== undefined) filters.push(eq(jobs.id, query.jobId));
    if (query.search) {
      const pattern = `%${query.search}%`;
      filters.push(or(
        ilike(users.name, pattern),
        ilike(candidateProfiles.headline, pattern),
        sql`${candidateProfiles.skills}::text ILIKE ${pattern}`,
        ilike(jobs.title, pattern),
      )!);
    }
    const where = and(...filters);
    const [{ total }] = await database
      .select({ total: count() })
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
      .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
      .innerJoin(users, eq(candidateProfiles.userId, users.id))
      .where(where);
    const appliedAtColumn = query.sortBy === "updatedAt" ? applications.updatedAt : applications.createdAt;
    const orderBy = query.sortBy === "name"
      ? (query.sortOrder === "asc" ? asc(users.name) : desc(users.name))
      : (query.sortOrder === "asc" ? asc(appliedAtColumn) : desc(appliedAtColumn));
    const items = await database
      .select({
        id: applications.id,
        status: applications.status,
        stage: applications.stage,
        createdAt: applications.createdAt,
        updatedAt: applications.updatedAt,
        coverLetter: applications.coverLetter,
        aiScore: applications.aiScore,
        aiSummary: applications.aiSummary,
        candidate: {
          id: candidateProfiles.id,
          name: users.name,
          headline: candidateProfiles.headline,
          location: candidateProfiles.location,
          skills: candidateProfiles.skills,
          yearsOfExperience: candidateProfiles.yearsOfExperience,
          avatarUrl: users.avatarUrl,
        },
        job: { id: jobs.id, title: jobs.title },
        company: { id: companies.id, name: companies.name },
      })
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
      .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
      .innerJoin(users, eq(candidateProfiles.userId, users.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(where)
      .orderBy(orderBy, asc(applications.id))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit);
    const numericTotal = Number(total);

    return {
      applications: items.map((item) => ({
        ...item,
        aiScore: item.aiScore === null ? null : Number(item.aiScore),
        candidate: {
          ...item.candidate,
          yearsOfExperience: item.candidate.yearsOfExperience === null
            ? null
            : Number(item.candidate.yearsOfExperience),
        },
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: numericTotal,
        totalPages: numericTotal === 0 ? 0 : Math.ceil(numericTotal / query.limit),
      },
    };
  }

  router.get("/recruiter/dashboard", async (req, res, next) => {
    try {
      const userId = getUserId(req);
      const authorizedScope = companyMembershipScope(userId, "applications.view");
      const [{ total: activeJobs }] = await database
        .select({ total: count() })
        .from(jobs)
        .innerJoin(companyMembers, authorizedScope)
        .where(eq(jobs.status, "published"));
      const [{ total: totalApplications }] = await database
        .select({ total: count() })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope);
      const [{ total: totalCandidates }] = await database
        .select({ total: sql<number>`count(distinct ${applications.candidateId})` })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope);
      const [{ total: pendingReviews }] = await database
        .select({ total: count() })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope)
        .where(inArray(applications.status, ["applied", "reviewing"]));
      const [{ total: openOffers }] = await database
        .select({ total: count() })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope)
        .where(eq(applications.status, "offered"));
      const [{ total: scheduledInterviews }] = await database
        .select({ total: count() })
        .from(interviews)
        .innerJoin(applications, eq(interviews.applicationId, applications.id))
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope)
        .where(and(
          gte(interviews.scheduledAt, new Date()),
          notInArray(interviews.status, ["completed", "cancelled"]),
        ));
      const stageCounts = await database
        .select({ stage: applications.stage, total: count() })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, authorizedScope)
        .groupBy(applications.stage);
      const pipelineByStage = Object.fromEntries(
        recruiterApplicationStages.map((stage) => [stage, 0]),
      ) as Record<(typeof recruiterApplicationStages)[number], number>;
      for (const row of stageCounts) pipelineByStage[row.stage] = Number(row.total);

      res.json({
        activeJobs: Number(activeJobs),
        totalApplications: Number(totalApplications),
        totalCandidates: Number(totalCandidates),
        pendingReviews: Number(pendingReviews),
        scheduledInterviews: Number(scheduledInterviews),
        openOffers: Number(openOffers),
        pipelineByStage,
      });
    } catch (error) {
      next(error);
    }
  });

  async function ownsReadableJob(userId: number, jobId: number): Promise<boolean> {
    const [job] = await database
      .select({ id: jobs.id })
      .from(jobs)
      .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
      .where(eq(jobs.id, jobId))
      .limit(1);
    return Boolean(job);
  }

  router.get("/recruiter/applications", async (req, res, next) => {
    const parsed = recruiterApplicationListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(createHttpError("Invalid application query", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }
    try {
      res.json(await getApplicationList(parsed.data, getUserId(req)));
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/jobs/:jobId/applicants", async (req, res, next) => {
    const parsedParams = recruiterJobApplicantsParamsSchema.safeParse(req.params);
    const parsedQuery = recruiterApplicationListQuerySchema.safeParse(req.query);
    if (!parsedParams.success || !parsedQuery.success) {
      next(createHttpError("Invalid job applicants query", 400, "VALIDATION_ERROR", {
        ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
        ...(parsedQuery.success ? {} : { query: parsedQuery.error.flatten() }),
      }));
      return;
    }
    if (
      parsedQuery.data.jobId !== undefined &&
      parsedQuery.data.jobId !== parsedParams.data.jobId
    ) {
      next(createHttpError("Job ID query must match the requested job", 400, "VALIDATION_ERROR"));
      return;
    }
    try {
      const userId = getUserId(req);
      if (!(await ownsReadableJob(userId, parsedParams.data.jobId))) {
        next(createHttpError("Job not found", 404, "JOB_NOT_FOUND"));
        return;
      }
      res.json(await getApplicationList(parsedQuery.data, userId, parsedParams.data.jobId));
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/applications/:applicationId", async (req, res, next) => {
    const parsed = recruiterApplicationParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      next(createHttpError("Invalid application ID", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }

    try {
      const userId = getUserId(req);
      const [application] = await database
        .select({
          id: applications.id,
          status: applications.status,
          stage: applications.stage,
          resumeAvailable: applications.resumeUrl,
          coverLetter: applications.coverLetter,
          notes: applications.notes,
          aiScore: applications.aiScore,
          aiSummary: applications.aiSummary,
          rejectionReason: applications.rejectionReason,
          createdAt: applications.createdAt,
          updatedAt: applications.updatedAt,
          candidate: {
            id: candidateProfiles.id,
            name: users.name,
            email: users.email,
            avatarUrl: users.avatarUrl,
            headline: candidateProfiles.headline,
            phone: candidateProfiles.phone,
            location: candidateProfiles.location,
            education: candidateProfiles.education,
            experience: candidateProfiles.experience,
            skills: candidateProfiles.skills,
            summary: candidateProfiles.summary,
            yearsOfExperience: candidateProfiles.yearsOfExperience,
            availability: candidateProfiles.availability,
            portfolioUrl: candidateProfiles.portfolioUrl,
            linkedinUrl: candidateProfiles.linkedinUrl,
            githubUrl: candidateProfiles.githubUrl,
          },
          job: {
            id: jobs.id,
            title: jobs.title,
            department: jobs.department,
            location: jobs.location,
            locationType: jobs.locationType,
            type: jobs.type,
            description: jobs.description,
            requirements: jobs.requirements,
            responsibilities: jobs.responsibilities,
            benefits: jobs.benefits,
            skills: jobs.skills,
            experienceLevel: jobs.experienceLevel,
            salaryMin: jobs.salaryMin,
            salaryMax: jobs.salaryMax,
            salaryCurrency: jobs.salaryCurrency,
            status: jobs.status,
            postedAt: jobs.postedAt,
            closingDate: jobs.closingDate,
          },
          company: { id: companies.id, name: companies.name },
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(eq(applications.id, parsed.data.applicationId))
        .limit(1);
      if (!application) {
        next(createHttpError("Application not found", 404, "APPLICATION_NOT_FOUND"));
        return;
      }

      const { resumeAvailable, ...applicationDetails } = application;
      const [applicationInterviews, events] = await Promise.all([
        database
          .select({
            id: interviews.id,
            type: interviews.type,
            status: interviews.status,
            scheduledAt: interviews.scheduledAt,
            deadline: interviews.deadline,
            durationMinutes: interviews.durationMinutes,
            invitationNote: interviews.invitationNote,
            completedAt: interviews.completedAt,
            createdAt: interviews.createdAt,
            updatedAt: interviews.updatedAt,
          })
          .from(interviews)
          .where(eq(interviews.applicationId, application.id))
          .orderBy(asc(interviews.createdAt), asc(interviews.id)),
        database
          .select({
            id: applicationEvents.id,
            type: applicationEvents.type,
            previousStatus: applicationEvents.previousStatus,
            newStatus: applicationEvents.newStatus,
            actorUserId: applicationEvents.actorUserId,
            actorName: users.name,
            metadata: applicationEvents.metadata,
            createdAt: applicationEvents.createdAt,
          })
          .from(applicationEvents)
          .innerJoin(users, eq(applicationEvents.actorUserId, users.id))
          .where(eq(applicationEvents.applicationId, application.id))
          .orderBy(asc(applicationEvents.createdAt), asc(applicationEvents.id)),
      ]);

      res.json({
        ...applicationDetails,
        resumeUrl: resumeAvailable
          ? `/api/recruiter/applications/${application.id}/resume`
          : null,
        aiScore: application.aiScore === null ? null : Number(application.aiScore),
        candidate: {
          ...application.candidate,
          yearsOfExperience: application.candidate.yearsOfExperience === null
            ? null
            : Number(application.candidate.yearsOfExperience),
        },
        interviews: applicationInterviews,
        events,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/pipeline", async (req, res, next) => {
    const parsed = recruiterPipelineQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(createHttpError("Invalid pipeline query", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }
    try {
      const userId = getUserId(req);
      if (parsed.data.jobId !== undefined && !(await ownsReadableJob(userId, parsed.data.jobId))) {
        next(createHttpError("Job not found", 404, "JOB_NOT_FOUND"));
        return;
      }
      const filters = [companyMembershipScope(userId, "applications.view")];
      if (parsed.data.jobId !== undefined) filters.push(eq(jobs.id, parsed.data.jobId));
      const rows = await database
        .select({
          applicationId: applications.id,
          status: applications.status,
          stage: applications.stage,
          appliedAt: applications.createdAt,
          updatedAt: applications.updatedAt,
          candidate: {
            id: candidateProfiles.id,
            name: users.name,
            headline: candidateProfiles.headline,
            avatarUrl: users.avatarUrl,
          },
          job: { id: jobs.id, title: jobs.title },
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(and(...filters))
        .orderBy(desc(applications.updatedAt), desc(applications.id));

      const statusCounts = Object.fromEntries(
        recruiterApplicationStatuses.map((status) => [status, 0]),
      ) as Record<(typeof recruiterApplicationStatuses)[number], number>;
      const stageApplications = new Map(
        recruiterApplicationStages.map((stage) => [stage, [] as typeof rows]),
      );
      for (const application of rows) {
        statusCounts[application.status] += 1;
        stageApplications.get(application.stage)?.push(application);
      }
      res.json({
        statusCounts,
        stages: recruiterApplicationStages.map((stage) => {
          const stageRows = stageApplications.get(stage) ?? [];
          return { stage, count: stageRows.length, applications: stageRows };
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/recruiter/applications/compare", async (req, res, next) => {
    const parsed = recruiterApplicationComparisonSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createHttpError("Invalid application comparison", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }
    try {
      const userId = getUserId(req);
      const rows = await database
        .select({
          applicationId: applications.id,
          status: applications.status,
          stage: applications.stage,
          appliedAt: applications.createdAt,
          aiScore: applications.aiScore,
          aiSummary: applications.aiSummary,
          candidate: {
            id: candidateProfiles.id,
            name: users.name,
            email: users.email,
            avatarUrl: users.avatarUrl,
            headline: candidateProfiles.headline,
            location: candidateProfiles.location,
            skills: candidateProfiles.skills,
            education: candidateProfiles.education,
            experience: candidateProfiles.experience,
            summary: candidateProfiles.summary,
            yearsOfExperience: candidateProfiles.yearsOfExperience,
          },
          job: { id: jobs.id, title: jobs.title },
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(inArray(applications.id, parsed.data.applicationIds));
      if (rows.length !== parsed.data.applicationIds.length) {
        next(createHttpError("One or more applications were not found", 404, "APPLICATION_NOT_FOUND"));
        return;
      }

      const byId = new Map(rows.map((row) => [row.applicationId, row]));
      res.json({
        applications: parsed.data.applicationIds.map((id) => {
          const row = byId.get(id);
          if (!row) {
        throw createHttpError("Application comparison could not be completed", 500, "COMPARISON_FAILED");
          }
          return {
            applicationId: row.applicationId,
            status: row.status,
            stage: row.stage,
            appliedAt: row.appliedAt,
            aiScore: row.aiScore === null ? null : Number(row.aiScore),
            aiSummary: row.aiSummary,
            candidate: {
              ...row.candidate,
              yearsOfExperience: row.candidate.yearsOfExperience === null
                ? null
                : Number(row.candidate.yearsOfExperience),
            },
            job: row.job,
          };
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  async function bulkTransition(
    req: Express.Request,
    applicationIds: number[],
    transition: { nextStatus: RecruiterApplicationTransition["status"] }
      | { nextStage: RecruiterApplicationStageTransition["stage"] },
  ) {
    const seen = new Set<number>();
    const results: Array<
      | { applicationId: number; application: Awaited<ReturnType<typeof transitionApplication>> }
      | { applicationId: number; error: { code: string; message: string } }
    > = [];
    for (const applicationId of applicationIds) {
      if (seen.has(applicationId)) {
        results.push({
          applicationId,
          error: {
            code: "DUPLICATE_APPLICATION_ID",
            message: "Application ID appears more than once in the request",
          },
        });
        continue;
      }
      seen.add(applicationId);
      try {
        const application = await transitionApplication(database, {
          applicationId,
          actorUserId: getUserId(req),
          actorRole: "recruiter",
          ...transition,
        });
        results.push({ applicationId, application });
      } catch (error) {
        const httpError = error as HttpError;
        const statusCode = httpError.statusCode ?? 500;
        const logger = (req as Express.Request & {
          log?: { error: (context: unknown, message: string) => void };
        }).log;
        if (statusCode >= 500 && logger) {
          logger.error({ err: error, applicationId }, "Bulk application update failed");
        }
        results.push({
          applicationId,
          error: {
            code: httpError.code ?? "APPLICATION_UPDATE_FAILED",
            message: statusCode >= 500 ? "Application could not be updated" : httpError.message,
          },
        });
      }
    }
    return {
      applications: results.flatMap((result) => "application" in result ? [result.application] : []),
      succeededApplicationIds: results.flatMap((result) => "application" in result ? [result.applicationId] : []),
      failedApplications: results.flatMap((result) => "error" in result
        ? [{ applicationId: result.applicationId, ...result.error }]
        : []),
    };
  }

  router.patch("/recruiter/applications/bulk/status", async (req, res, next) => {
    const parsed = recruiterBulkApplicationStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createHttpError("Invalid bulk application status", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }
    try {
      res.json(await bulkTransition(req, parsed.data.applicationIds, { nextStatus: parsed.data.status }));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/recruiter/applications/bulk/stage", async (req, res, next) => {
    const parsed = recruiterBulkApplicationStageSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createHttpError("Invalid bulk application stage", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }
    try {
      res.json(await bulkTransition(req, parsed.data.applicationIds, { nextStage: parsed.data.stage }));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/recruiter/applications/:applicationId/status", async (req, res, next) => {
    const parsedParams = recruiterApplicationParamsSchema.safeParse(req.params);
    const parsedBody = recruiterApplicationTransitionSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      next(createHttpError("Invalid application transition", 400, "VALIDATION_ERROR", {
        ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
        ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
      }));
      return;
    }

    try {
      const application = await transitionApplication(database, {
        applicationId: parsedParams.data.applicationId,
        actorUserId: getUserId(req),
        actorRole: "recruiter",
        nextStatus: parsedBody.data.status,
      });
      res.json(application);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/recruiter/applications/:applicationId/stage", async (req, res, next) => {
    const parsedParams = recruiterApplicationParamsSchema.safeParse(req.params);
    const parsedBody = recruiterApplicationStageTransitionSchema.safeParse(req.body);
    if (!parsedParams.success || !parsedBody.success) {
      next(createHttpError("Invalid application stage transition", 400, "VALIDATION_ERROR", {
        ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
        ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
      }));
      return;
    }
    try {
      const application = await transitionApplication(database, {
        applicationId: parsedParams.data.applicationId,
        actorUserId: getUserId(req),
        actorRole: "recruiter",
        nextStage: parsedBody.data.stage,
      });
      res.json(application);
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/applications/:applicationId/events", async (req, res, next) => {
    const parsed = recruiterApplicationParamsSchema.safeParse(req.params);
    const parsedQuery = recruiterApplicationEventQuerySchema.safeParse(req.query);
    if (!parsed.success || !parsedQuery.success) {
      next(createHttpError("Invalid application event query", 400, "VALIDATION_ERROR", {
        ...(parsed.success ? {} : { params: parsed.error.flatten() }),
        ...(parsedQuery.success ? {} : { query: parsedQuery.error.flatten() }),
      }));
      return;
    }

    try {
      const userId = getUserId(req);
      const [authorizedApplication] = await database
        .select({ id: applications.id })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .where(eq(applications.id, parsed.data.applicationId))
        .limit(1);
      if (!authorizedApplication) {
        next(createHttpError("Application not found", 404, "APPLICATION_NOT_FOUND"));
        return;
      }

      const [{ total }] = await database
        .select({ total: count() })
        .from(applicationEvents)
        .where(eq(applicationEvents.applicationId, authorizedApplication.id));
      const events = await database
        .select({
          id: applicationEvents.id,
          type: applicationEvents.type,
          previousStatus: applicationEvents.previousStatus,
          newStatus: applicationEvents.newStatus,
          actorUserId: applicationEvents.actorUserId,
          actorName: users.name,
          metadata: applicationEvents.metadata,
          createdAt: applicationEvents.createdAt,
        })
        .from(applicationEvents)
        .innerJoin(users, eq(applicationEvents.actorUserId, users.id))
        .where(eq(applicationEvents.applicationId, authorizedApplication.id))
        .orderBy(asc(applicationEvents.createdAt), asc(applicationEvents.id))
        .limit(parsedQuery.data.limit)
        .offset((parsedQuery.data.page - 1) * parsedQuery.data.limit);

      res.json({
        events,
        pagination: {
          page: parsedQuery.data.page,
          limit: parsedQuery.data.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / parsedQuery.data.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/applications/:applicationId/resume", async (req, res, next) => {
    const parsed = recruiterApplicationParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      next(createHttpError("Invalid application ID", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }

    try {
      const userId = getUserId(req);
      const [application] = await database
        .select({
          id: applications.id,
          resumeUrl: applications.resumeUrl,
          candidateUserId: candidateProfiles.userId,
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .where(eq(applications.id, parsed.data.applicationId))
        .limit(1);
      if (!application) {
        next(createHttpError("Application not found", 404, "APPLICATION_NOT_FOUND"));
        return;
      }
      if (!application.resumeUrl?.trim()) {
        next(createHttpError("Application resume not found", 404, "RESUME_NOT_FOUND"));
        return;
      }

      const internalResume = application.resumeUrl.match(
        /^\/api\/candidates\/profile\/resume\/([0-9a-f-]{36}\.(?:pdf|docx))$/i,
      );
      if (internalResume) {
        const resume = await resumeStorage.download(application.candidateUserId, internalResume[1]);
        res
          .status(200)
          .set("Content-Type", resume.contentType)
          .set("Content-Disposition", `attachment; filename="${internalResume[1]}"`)
          .set("X-Content-Type-Options", "nosniff")
          .send(Buffer.from(resume.body));
        return;
      }

      let externalResume: URL;
      try {
        externalResume = new URL(application.resumeUrl);
      } catch {
        next(createHttpError("Application resume not found", 404, "RESUME_NOT_FOUND"));
        return;
      }
      if (
        (externalResume.protocol !== "http:" && externalResume.protocol !== "https:") ||
        !externalResume.hostname
      ) {
        next(createHttpError("Application resume not found", 404, "RESUME_NOT_FOUND"));
        return;
      }

      res.json({ resumeUrl: externalResume.toString() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/candidates", async (req, res, next) => {
    const parsed = recruiterCandidateListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(createHttpError("Invalid candidate query", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }

    try {
      const userId = getUserId(req);
      const filters = [companyMembershipScope(userId, "applications.view")];
      if (parsed.data.jobId !== undefined) filters.push(eq(jobs.id, parsed.data.jobId));
      if (parsed.data.stage !== undefined) filters.push(eq(applications.stage, parsed.data.stage));
      if (parsed.data.status !== undefined) filters.push(eq(applications.status, parsed.data.status));
      if (parsed.data.activeOnly) {
        filters.push(notInArray(applications.status, ["rejected", "withdrawn"]));
        filters.push(notInArray(applications.stage, ["hired", "rejected"]));
      }
      if (parsed.data.search) {
        const pattern = `%${parsed.data.search}%`;
        filters.push(or(
          ilike(users.name, pattern),
          ilike(candidateProfiles.headline, pattern),
          sql`${candidateProfiles.skills}::text ILIKE ${pattern}`,
        )!);
      }
      const where = and(...filters);
      const [{ total }] = await database
        .select({ total: sql<number>`count(distinct ${candidateProfiles.id})` })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(where);
      const applicationSortColumn = parsed.data.sortBy === "updatedAt"
        ? applications.updatedAt
        : applications.createdAt;
      const order = parsed.data.sortBy === "name"
        ? (parsed.data.sortOrder === "asc" ? asc(users.name) : desc(users.name))
        : (parsed.data.sortOrder === "asc"
          ? asc(sql`max(${applicationSortColumn})`)
          : desc(sql`max(${applicationSortColumn})`));
      const items = await database
        .select({
          id: candidateProfiles.id,
          name: users.name,
          email: users.email,
          avatarUrl: users.avatarUrl,
          headline: candidateProfiles.headline,
          location: candidateProfiles.location,
          skills: candidateProfiles.skills,
          yearsOfExperience: candidateProfiles.yearsOfExperience,
          latestAppliedAt: sql<Date>`max(${applications.createdAt})`,
          applicationCount: count(applications.id),
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(where)
        .groupBy(
          candidateProfiles.id,
          users.name,
          users.email,
          users.avatarUrl,
          candidateProfiles.headline,
          candidateProfiles.location,
          candidateProfiles.skills,
          candidateProfiles.yearsOfExperience,
        )
        .orderBy(order, asc(candidateProfiles.id))
        .limit(parsed.data.limit)
        .offset((parsed.data.page - 1) * parsed.data.limit);

      res.json({
        candidates: items.map((candidate) => ({
          ...candidate,
          yearsOfExperience: candidate.yearsOfExperience === null
            ? null
            : Number(candidate.yearsOfExperience),
        })),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total: Number(total),
          totalPages: total === 0 ? 0 : Math.ceil(Number(total) / parsed.data.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/candidates/:candidateId", async (req, res, next) => {
    const parsed = recruiterCandidateParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      next(createHttpError("Invalid candidate ID", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }

    try {
      const userId = getUserId(req);
      const [candidate] = await database
        .select({
          id: candidateProfiles.id,
          name: users.name,
          email: users.email,
          avatarUrl: users.avatarUrl,
          headline: candidateProfiles.headline,
          phone: candidateProfiles.phone,
          location: candidateProfiles.location,
          education: candidateProfiles.education,
          experience: candidateProfiles.experience,
          skills: candidateProfiles.skills,
          summary: candidateProfiles.summary,
          yearsOfExperience: candidateProfiles.yearsOfExperience,
          availability: candidateProfiles.availability,
          portfolioUrl: candidateProfiles.portfolioUrl,
          linkedinUrl: candidateProfiles.linkedinUrl,
          githubUrl: candidateProfiles.githubUrl,
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .innerJoin(candidateProfiles, eq(applications.candidateId, candidateProfiles.id))
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(eq(candidateProfiles.id, parsed.data.candidateId))
        .limit(1);
      if (!candidate) {
        next(createHttpError("Candidate not found", 404, "CANDIDATE_NOT_FOUND"));
        return;
      }

      const candidateApplications = await database
        .select({
          id: applications.id,
          status: applications.status,
          stage: applications.stage,
          appliedAt: applications.createdAt,
          updatedAt: applications.updatedAt,
          aiScore: applications.aiScore,
          aiSummary: applications.aiSummary,
          job: { id: jobs.id, title: jobs.title },
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .where(eq(applications.candidateId, parsed.data.candidateId))
        .orderBy(desc(applications.createdAt), desc(applications.id));

      res.json({
        ...candidate,
        yearsOfExperience: candidate.yearsOfExperience === null
          ? null
          : Number(candidate.yearsOfExperience),
        applications: candidateApplications.map((application) => ({
          ...application,
          aiScore: application.aiScore === null ? null : Number(application.aiScore),
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default createRecruiterApplicationsRouter();
