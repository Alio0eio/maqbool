import { Router, type IRouter } from "express";
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import {
  applicationEvents,
  applications,
  candidateProfiles,
  companyMembers,
  companies,
  db,
  jobs,
  users,
} from "@workspace/db";
import {
  recruiterApplicationListQuerySchema,
  recruiterApplicationEventQuerySchema,
  recruiterApplicationParamsSchema,
  recruiterApplicationTransitionSchema,
  recruiterCandidateListQuerySchema,
  recruiterCandidateParamsSchema,
  type RecruiterCapability,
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

  router.get("/recruiter/applications", async (req, res, next) => {
    const parsed = recruiterApplicationListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(createHttpError("Invalid application query", 400, "VALIDATION_ERROR", parsed.error.flatten()));
      return;
    }

    try {
      const userId = getUserId(req);
      const filters = [companyMembershipScope(userId, "applications.view")];
      if (parsed.data.status !== undefined) {
        filters.push(eq(applications.status, parsed.data.status));
      }
      if (parsed.data.jobId !== undefined) {
        filters.push(eq(jobs.id, parsed.data.jobId));
      }
      const where = and(...filters);
      const [{ total }] = await database
        .select({ total: count() })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .innerJoin(companyMembers, companyMembershipScope(userId, "applications.view"))
        .where(where);
      const items = await database
        .select({
          id: applications.id,
          status: applications.status,
          stage: applications.stage,
          createdAt: applications.createdAt,
          updatedAt: applications.updatedAt,
          coverLetter: applications.coverLetter,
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
        .orderBy(desc(applications.createdAt), desc(applications.id))
        .limit(parsed.data.limit)
        .offset((parsed.data.page - 1) * parsed.data.limit);

      res.json({
        applications: items.map((item) => ({
          ...item,
          candidate: {
            ...item.candidate,
            yearsOfExperience: item.candidate.yearsOfExperience === null
              ? null
              : Number(item.candidate.yearsOfExperience),
          },
        })),
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / parsed.data.limit),
        },
      });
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

      res.json({
        ...candidate,
        yearsOfExperience: candidate.yearsOfExperience === null
          ? null
          : Number(candidate.yearsOfExperience),
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default createRecruiterApplicationsRouter();
