import crypto from "node:crypto";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gt, ilike, isNull, notInArray, or, sql } from "drizzle-orm";
import {
  companies,
  companyInvitations,
  companyMembers,
  db,
  jobScreeningQuestions,
  jobs,
  users,
} from "@workspace/db";
import {
  recruiterActiveCompanySchema,
  recruiterCompanyUpdateSchema,
  recruiterInvitationCreateSchema,
  recruiterJobCreateSchema,
  recruiterJobListQuerySchema,
  recruiterJobParamsSchema,
  recruiterJobTransitionSchema,
  recruiterJobUpdateSchema,
  recruiterScreeningQuestionsCreateSchema,
  recruiterScreeningQuestionsReplaceSchema,
  recruiterTeamMemberUpdateSchema,
  recruiterTeamParamsSchema,
  type RecruiterCapability,
  type RecruiterTenantRole,
} from "../../../../lib/api-zod/src/recruiter";
import { authenticate } from "../middlewares/auth";
import { getJobTransition, validateJobForPublication, type JobTransitionAction } from "../services/job-workflow";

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
  error.details = details;
  return error;
}

function getUserId(req: { user?: { id: string } }): number {
  const userId = Number(req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw createHttpError("Invalid authentication token", 401, "UNAUTHENTICATED");
  }
  return userId;
}

const roleCapabilities: Record<RecruiterTenantRole, RecruiterCapability[]> = {
  owner: ["company.read","company.update","team.manage","billing.manage","jobs.manage","applications.view","applications.manage","interviews.manage","offers.manage","messages.manage","reports.view"],
  admin: ["company.read","company.update","team.manage","billing.manage","jobs.manage","applications.view","applications.manage","interviews.manage","offers.manage","messages.manage","reports.view"],
  recruiter: ["company.read","jobs.manage","applications.view","applications.manage","interviews.manage","offers.manage","messages.manage","reports.view"],
  hiring_manager: ["company.read","jobs.manage","applications.view","applications.manage","interviews.manage","messages.manage"],
  billing_admin: ["company.read","billing.manage"],
};

function requireCapability(role: RecruiterTenantRole, capability: RecruiterCapability): void {
  if (!roleCapabilities[role].includes(capability)) {
    throw createHttpError("You do not have permission to perform this action", 403, "FORBIDDEN");
  }
}

type RecruiterRequest = {
  user?: { id: string };
  params?: Record<string, string>;
  body?: unknown;
  query?: Record<string, unknown>;
  cookies?: Record<string, string>;
};

export function createRecruiterRouter(database: typeof db = db): IRouter {
  const router: IRouter = Router();
  router.use(authenticate);

  async function getActiveMembership(req: RecruiterRequest) {
    const userId = getUserId(req);
    const memberships = await database
      .select({
        membershipId: companyMembers.id,
        companyId: companyMembers.companyId,
        companyName: companies.name,
        role: companyMembers.role,
        status: companyMembers.status,
      })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(eq(companyMembers.userId, userId));

    const active = memberships.filter((membership) => membership.status === "active");
    if (active.length === 0) return { memberships, active: null };
    const requestedCompanyId =
      typeof req.query?.companyId === "string"
        ? Number(req.query.companyId)
        : typeof req.cookies?.recruiter_company_id === "string"
          ? Number(req.cookies.recruiter_company_id)
          : undefined;
    const selected = requestedCompanyId !== undefined
      ? active.find((membership) => membership.companyId === requestedCompanyId) ?? null
      : active.length === 1
        ? active[0]
        : null;
    return { memberships, active: selected };
  }

  async function getAuthorizedJob(req: RecruiterRequest, jobId: number) {
    const { active } = await getActiveMembership(req);
    if (!active) {
      throw createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY");
    }
    requireCapability(active.role, "jobs.manage");

    const [job] = await database
      .select({ id: jobs.id, version: jobs.version })
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.companyId, active.companyId)))
      .limit(1);
    if (!job) {
      throw createHttpError("Job not found", 404, "JOB_NOT_FOUND");
    }
    return job;
  }

  function serializeJob(job: typeof jobs.$inferSelect) {
    return {
      ...job,
      postedAt: job.postedAt?.toISOString() ?? null,
      closedAt: job.closedAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }

  async function getCompanyScopedJob(req: RecruiterRequest, jobId: number) {
    await getAuthorizedJob(req, jobId);
    const [job] = await database
      .select()
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);
    if (!job) throw createHttpError("Job not found", 404, "JOB_NOT_FOUND");
    return job;
  }

  router.get("/recruiter/jobs", async (req, res, next) => {
    try {
      const parsed = recruiterJobListQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(createHttpError("Invalid job query", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const { active } = await getActiveMembership(req);
      if (!active) throw createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY");
      requireCapability(active.role, "jobs.manage");

      const filters = [eq(jobs.companyId, active.companyId)];
      if (parsed.data.status) filters.push(eq(jobs.status, parsed.data.status));
      if (parsed.data.search) {
        const pattern = `%${parsed.data.search}%`;
        filters.push(
          or(
            ilike(jobs.title, pattern),
            ilike(jobs.department, pattern),
            ilike(jobs.location, pattern),
            sql`${jobs.skills}::text ILIKE ${pattern}`,
          )!,
        );
      }
      const where = and(...filters);
      const [{ count }] = await database
        .select({ count: sql<number>`count(*)` })
        .from(jobs)
        .where(where);
      const items = await database
        .select()
        .from(jobs)
        .where(where)
        .orderBy(desc(jobs.updatedAt), desc(jobs.id))
        .limit(parsed.data.limit)
        .offset((parsed.data.page - 1) * parsed.data.limit);
      const total = Number(count);
      res.json({
        jobs: items.map(serializeJob),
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

  router.post("/recruiter/jobs", async (req, res, next) => {
    try {
      const parsed = recruiterJobCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        next(createHttpError("Invalid job data", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const { active } = await getActiveMembership(req);
      if (!active) throw createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY");
      requireCapability(active.role, "jobs.manage");
      const now = new Date();
      const [job] = await database
        .insert(jobs)
        .values({
          ...parsed.data,
          companyId: active.companyId,
          status: "draft",
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!job) throw createHttpError("Job could not be created", 500, "JOB_CREATE_FAILED");
      res.status(201).json(serializeJob(job));
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/jobs/:jobId", async (req, res, next) => {
    try {
      const parsed = recruiterJobParamsSchema.safeParse(req.params);
      if (!parsed.success) {
        next(createHttpError("Invalid job ID", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const job = await getCompanyScopedJob(req, parsed.data.jobId);
      res.json(serializeJob(job));
    } catch (error) {
      next(error);
    }
  });

  router.put("/recruiter/jobs/:jobId", async (req, res, next) => {
    try {
      const parsedParams = recruiterJobParamsSchema.safeParse(req.params);
      const parsedBody = recruiterJobUpdateSchema.safeParse(req.body);
      if (!parsedParams.success || !parsedBody.success) {
        next(createHttpError("Invalid job update", 400, "VALIDATION_ERROR", {
          ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
          ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
        }));
        return;
      }
      const job = await getCompanyScopedJob(req, parsedParams.data.jobId);
      if (job.version !== parsedBody.data.expectedVersion) {
        throw createHttpError("Job changed before this update.", 409, "JOB_STALE", {
          currentVersion: job.version,
        });
      }

      const { expectedVersion, ...changes } = parsedBody.data;
      const changed = Object.entries(changes).some(([key, value]) => {
        const current = job[key as keyof typeof job];
        return JSON.stringify(current ?? null) !== JSON.stringify(value ?? null);
      });
      if (!changed) {
        res.json(serializeJob(job));
        return;
      }
      const [updated] = await database
        .update(jobs)
        .set({ ...changes, version: sql`${jobs.version} + 1`, updatedAt: new Date() })
        .where(and(
          eq(jobs.id, job.id),
          eq(jobs.companyId, job.companyId),
          eq(jobs.version, expectedVersion),
        ))
        .returning();
      if (!updated) {
        throw createHttpError("Job changed before this update.", 409, "JOB_STALE");
      }
      res.json(serializeJob(updated));
    } catch (error) {
      next(error);
    }
  });

  async function transitionJob(
    req: RecruiterRequest,
    jobId: number,
    action: JobTransitionAction,
    expectedVersion: number,
  ) {
    const job = await getCompanyScopedJob(req, jobId);
    const nextStatus = getJobTransition(job.status, action);
    if (!nextStatus) {
      throw createHttpError("Invalid job status transition.", 409, "JOB_INVALID_TRANSITION", {
        status: job.status,
        action,
      });
    }
    if (job.version !== expectedVersion) {
      throw createHttpError("Job changed before this update.", 409, "JOB_STALE", {
        currentVersion: job.version,
      });
    }
    if (action === "publish" || action === "reopen") {
      const questions = await database
        .select()
        .from(jobScreeningQuestions)
        .where(eq(jobScreeningQuestions.jobId, jobId));
      const validationErrors = validateJobForPublication(job, true, questions);
      if (validationErrors.length > 0) {
        throw createHttpError("Job is not ready for publication.", 422, "JOB_PUBLICATION_INVALID", {
          errors: validationErrors,
        });
      }
    }

    const now = new Date();
    const [updated] = await database
      .update(jobs)
      .set({
        status: nextStatus,
        version: sql`${jobs.version} + 1`,
        updatedAt: now,
        ...(action === "publish" || action === "reopen" ? { postedAt: now, closedAt: null } : {}),
        ...(action === "unpublish" ? { postedAt: null, closedAt: null } : {}),
        ...(action === "close" ? { closedAt: now } : {}),
      })
      .where(and(
        eq(jobs.id, jobId),
        eq(jobs.companyId, job.companyId),
        eq(jobs.status, job.status),
        eq(jobs.version, expectedVersion),
      ))
      .returning();
    if (!updated) {
      throw createHttpError("Job changed before this update.", 409, "JOB_STALE");
    }
    return serializeJob(updated);
  }

  for (const [action, path] of [
    ["publish", "publish"],
    ["unpublish", "unpublish"],
    ["close", "close"],
    ["reopen", "reopen"],
  ] as const) {
    router.post(`/recruiter/jobs/:jobId/${path}`, async (req, res, next) => {
      try {
        const parsedParams = recruiterJobParamsSchema.safeParse(req.params);
        const parsedBody = recruiterJobTransitionSchema.safeParse(req.body);
        if (!parsedParams.success || !parsedBody.success) {
          next(createHttpError("Invalid job transition", 400, "VALIDATION_ERROR", {
            ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
            ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
          }));
          return;
        }
        res.json(await transitionJob(
          req,
          parsedParams.data.jobId,
          action,
          parsedBody.data.expectedVersion,
        ));
      } catch (error) {
        next(error);
      }
    });
  }

  function serializeScreeningQuestion(question: typeof jobScreeningQuestions.$inferSelect) {
    return {
      id: question.id,
      jobId: question.jobId,
      question: question.question,
      type: question.type,
      options: question.options,
      required: question.required,
      order: question.displayOrder,
      createdAt: question.createdAt.toISOString(),
      updatedAt: question.updatedAt.toISOString(),
    };
  }

  async function listScreeningQuestions(jobId: number) {
    const questions = await database
      .select()
      .from(jobScreeningQuestions)
      .where(eq(jobScreeningQuestions.jobId, jobId))
      .orderBy(asc(jobScreeningQuestions.displayOrder), asc(jobScreeningQuestions.id));
    return questions.map(serializeScreeningQuestion);
  }

  async function bumpJobVersion(
    transaction: Parameters<Parameters<typeof database.transaction>[0]>[0],
    jobId: number,
    expectedVersion?: number,
  ) {
    const condition = expectedVersion === undefined
      ? eq(jobs.id, jobId)
      : and(eq(jobs.id, jobId), eq(jobs.version, expectedVersion));
    const update = transaction
      .update(jobs)
      .set({ version: sql`${jobs.version} + 1`, updatedAt: new Date() })
      .where(condition);
    if (expectedVersion !== undefined) {
      const [updated] = await update.returning({ version: jobs.version });
      if (!updated) {
        throw createHttpError("Job changed before this update.", 409, "JOB_STALE");
      }
    } else {
      await update;
    }
  }

  router.get("/jobs/:jobId/screening-questions", async (req, res, next) => {
    try {
      const parsed = recruiterJobParamsSchema.safeParse(req.params);
      if (!parsed.success) {
        next(createHttpError("Invalid job ID", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      await getAuthorizedJob(req, parsed.data.jobId);
      res.json(await listScreeningQuestions(parsed.data.jobId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/jobs/:jobId/screening-questions", async (req, res, next) => {
    try {
      const parsedParams = recruiterJobParamsSchema.safeParse(req.params);
      const parsedBody = recruiterScreeningQuestionsCreateSchema.safeParse(req.body);
      if (!parsedParams.success || !parsedBody.success) {
        next(createHttpError("Invalid screening questions", 400, "VALIDATION_ERROR", {
          ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
          ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
        }));
        return;
      }

      await getAuthorizedJob(req, parsedParams.data.jobId);
      const now = new Date();
      await database.transaction(async (transaction) => {
        const existing = await transaction
          .select({ displayOrder: jobScreeningQuestions.displayOrder })
          .from(jobScreeningQuestions)
          .where(eq(jobScreeningQuestions.jobId, parsedParams.data.jobId));
        const existingOrders = new Set(existing.map((question) => question.displayOrder));
        if (parsedBody.data.questions.some((question) => existingOrders.has(question.order))) {
          throw createHttpError("Screening question order already exists", 409, "QUESTION_ORDER_CONFLICT");
        }
        await bumpJobVersion(transaction, parsedParams.data.jobId, parsedBody.data.expectedVersion);
        await transaction.insert(jobScreeningQuestions).values(
          parsedBody.data.questions.map((question) => ({
            jobId: parsedParams.data.jobId,
            question: question.question,
            type: question.type,
            options: question.options ?? [],
            required: question.required,
            displayOrder: question.order,
            createdAt: now,
            updatedAt: now,
          })),
        );
      });

      res.status(201).json(await listScreeningQuestions(parsedParams.data.jobId));
    } catch (error) {
      next(error);
    }
  });

  router.put("/jobs/:jobId/screening-questions", async (req, res, next) => {
    try {
      const parsedParams = recruiterJobParamsSchema.safeParse(req.params);
      const parsedBody = recruiterScreeningQuestionsReplaceSchema.safeParse(req.body);
      if (!parsedParams.success || !parsedBody.success) {
        next(createHttpError("Invalid screening questions", 400, "VALIDATION_ERROR", {
          ...(parsedParams.success ? {} : { params: parsedParams.error.flatten() }),
          ...(parsedBody.success ? {} : { body: parsedBody.error.flatten() }),
        }));
        return;
      }

      const authorizedJob = await getAuthorizedJob(req, parsedParams.data.jobId);
      const { jobId } = parsedParams.data;
      const questions = parsedBody.data.questions;
      if (
        parsedBody.data.expectedVersion !== undefined &&
        parsedBody.data.expectedVersion !== authorizedJob.version
      ) {
        throw createHttpError("Job changed before this update.", 409, "JOB_STALE", {
          currentVersion: authorizedJob.version,
        });
      }
      await database.transaction(async (transaction) => {
        const existing = await transaction
          .select()
          .from(jobScreeningQuestions)
          .where(eq(jobScreeningQuestions.jobId, jobId));
        const existingIds = new Set(existing.map((question) => question.id));
        const submittedIds = questions.flatMap((question) => question.id === undefined ? [] : [question.id]);
        if (submittedIds.some((id) => !existingIds.has(id))) {
          throw createHttpError("Screening question not found", 404, "QUESTION_NOT_FOUND");
        }

        const sameQuestions = existing.length === questions.length &&
          existing.every((current) => {
            const submitted = questions.find((question) => question.id === current.id);
            return submitted !== undefined &&
              current.question === submitted.question &&
              current.type === submitted.type &&
              current.required === submitted.required &&
              current.displayOrder === submitted.order &&
              JSON.stringify(current.options) === JSON.stringify(submitted.options ?? []);
          });
        if (sameQuestions) return;
        await bumpJobVersion(transaction, jobId, parsedBody.data.expectedVersion);

        if (submittedIds.length === 0) {
          await transaction
            .delete(jobScreeningQuestions)
            .where(eq(jobScreeningQuestions.jobId, jobId));
        } else {
          await transaction
            .delete(jobScreeningQuestions)
            .where(and(
              eq(jobScreeningQuestions.jobId, jobId),
              notInArray(jobScreeningQuestions.id, submittedIds),
            ));
        }

        const now = new Date();
        for (const question of questions) {
          const values = {
            question: question.question,
            type: question.type,
            options: question.options ?? [],
            required: question.required,
            displayOrder: question.order,
            updatedAt: now,
          };
          if (question.id === undefined) {
            await transaction.insert(jobScreeningQuestions).values({
              jobId,
              ...values,
              createdAt: now,
            });
          } else {
            await transaction
              .update(jobScreeningQuestions)
              .set(values)
              .where(and(
                eq(jobScreeningQuestions.id, question.id),
                eq(jobScreeningQuestions.jobId, jobId),
              ));
          }
        }
      });

      res.json(await listScreeningQuestions(jobId));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/jobs/:jobId/screening-questions/:questionId", async (req, res, next) => {
    try {
      const parsedJob = recruiterJobParamsSchema.safeParse({ jobId: req.params.jobId });
      const parsedQuestionId = Number(req.params.questionId);
      if (
        !parsedJob.success ||
        !Number.isSafeInteger(parsedQuestionId) ||
        parsedQuestionId <= 0
      ) {
        next(createHttpError("Invalid screening question ID", 400, "VALIDATION_ERROR"));
        return;
      }

      await getAuthorizedJob(req, parsedJob.data.jobId);
      const deleted = await database.transaction(async (transaction) => {
        const [deletedQuestion] = await transaction
          .delete(jobScreeningQuestions)
          .where(and(
            eq(jobScreeningQuestions.id, parsedQuestionId),
            eq(jobScreeningQuestions.jobId, parsedJob.data.jobId),
          ))
          .returning({ id: jobScreeningQuestions.id });
        if (deletedQuestion) await bumpJobVersion(transaction, parsedJob.data.jobId);
        return deletedQuestion;
      });
      if (!deleted) {
        next(createHttpError("Screening question not found", 404, "QUESTION_NOT_FOUND"));
        return;
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.get("/recruiter/context", async (req, res, next) => {
    try {
      const userId = getUserId(req);
      const [user] = await database
        .select({ id: users.id, name: users.name, email: users.email, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!user) {
        next(createHttpError("User not found", 404, "USER_NOT_FOUND"));
        return;
      }
      const { memberships, active } = await getActiveMembership(req);
      res.json({
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        activeCompany: active ? {
          id: active.companyId,
          name: active.companyName,
          role: active.role,
          capabilities: roleCapabilities[active.role],
        } : null,
        memberships: memberships.map((membership) => ({
          companyId: membership.companyId,
          companyName: membership.companyName,
          role: membership.role,
          status: membership.status,
        })),
      });
    } catch (error) { next(error); }
  });

  router.post("/recruiter/context/active", async (req, res, next) => {
    try {
      const parsed = recruiterActiveCompanySchema.safeParse(req.body);
      if (!parsed.success) {
        next(createHttpError("Invalid company selection", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const { active } = await getActiveMembership({
        ...req,
        query: { companyId: String(parsed.data.companyId) },
      });
      if (!active || active.companyId !== parsed.data.companyId) {
        next(createHttpError("Company membership not found", 404, "MEMBERSHIP_NOT_FOUND"));
        return;
      }
      res.cookie("recruiter_company_id", String(parsed.data.companyId), {
        httpOnly: true,
        sameSite: "lax",
        secure: req.secure,
      });
      res.json({ activeCompany: {
        id: active.companyId,
        name: active.companyName,
        role: active.role,
        capabilities: roleCapabilities[active.role],
      } });
    } catch (error) { next(error); }
  });

  router.get("/recruiter/company", async (req, res, next) => {
    try {
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "company.read");
      const [company] = await database
        .select({
          id: companies.id,
          name: companies.name,
          industry: companies.industry,
          website: companies.website,
          logoUrl: companies.logoUrl,
          size: companies.size,
          location: companies.location,
          description: companies.description,
          culture: companies.culture,
          benefits: companies.benefits,
          createdAt: companies.createdAt,
          updatedAt: companies.updatedAt,
        })
        .from(companies)
        .where(eq(companies.id, active.companyId))
        .limit(1);
      if (!company) { next(createHttpError("Company not found", 404, "COMPANY_NOT_FOUND")); return; }
      res.json({ company });
    } catch (error) { next(error); }
  });

  router.patch("/recruiter/company", async (req, res, next) => {
    try {
      const parsed = recruiterCompanyUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        next(createHttpError("Invalid company update", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "company.update");
      const [company] = await database.update(companies)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(companies.id, active.companyId))
        .returning({
          id: companies.id,
          name: companies.name,
          industry: companies.industry,
          website: companies.website,
          logoUrl: companies.logoUrl,
          size: companies.size,
          location: companies.location,
          description: companies.description,
          culture: companies.culture,
          benefits: companies.benefits,
          createdAt: companies.createdAt,
          updatedAt: companies.updatedAt,
        });
      if (!company) { next(createHttpError("Company not found", 404, "COMPANY_NOT_FOUND")); return; }
      res.json({ company });
    } catch (error) { next(error); }
  });

  router.get("/recruiter/team", async (req, res, next) => {
    try {
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "team.manage");
      const members = await database
        .select({
          id: companyMembers.id,
          userId: companyMembers.userId,
          name: users.name,
          email: users.email,
          role: companyMembers.role,
          status: companyMembers.status,
          joinedAt: companyMembers.joinedAt,
        })
        .from(companyMembers)
        .innerJoin(users, eq(users.id, companyMembers.userId))
        .where(eq(companyMembers.companyId, active.companyId));
      res.json({ members });
    } catch (error) { next(error); }
  });

  router.post("/recruiter/invitations", async (req, res, next) => {
    try {
      const parsed = recruiterInvitationCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        next(createHttpError("Invalid invitation", 400, "VALIDATION_ERROR", parsed.error.flatten()));
        return;
      }
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "team.manage");
      const email = parsed.data.email.toLowerCase();
      const pending = await database.select({ id: companyInvitations.id }).from(companyInvitations).where(
        and(
          eq(companyInvitations.companyId, active.companyId),
          eq(companyInvitations.email, email),
          isNull(companyInvitations.acceptedAt),
          isNull(companyInvitations.revokedAt),
          gt(companyInvitations.expiresAt, new Date()),
        ),
      ).limit(1);
      if (pending.length > 0) {
        next(createHttpError("An active invitation already exists", 409, "INVITATION_DUPLICATE"));
        return;
      }
      const token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const [invitation] = await database.insert(companyInvitations).values({
        companyId: active.companyId,
        email,
        role: parsed.data.role,
        invitedByUserId: getUserId(req),
        tokenHash,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      }).returning({
        id: companyInvitations.id,
        email: companyInvitations.email,
        role: companyInvitations.role,
        expiresAt: companyInvitations.expiresAt,
        createdAt: companyInvitations.createdAt,
      });
      res.status(201).json({ invitation: { ...invitation, token } });
    } catch (error) { next(error); }
  });

  router.post("/recruiter/invitations/:token/accept", async (req, res, next) => {
    try {
      const token = req.params.token;
      if (!token || token.length < 32) {
        next(createHttpError("Invitation is invalid", 404, "INVITATION_NOT_FOUND"));
        return;
      }
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const userId = getUserId(req);
      const [user] = await database.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
      if (!user) { next(createHttpError("Recruiter account not found", 404, "USER_NOT_FOUND")); return; }
      const [invitation] = await database.select().from(companyInvitations).where(eq(companyInvitations.tokenHash, tokenHash)).limit(1);
      if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date() || invitation.email !== user.email.toLowerCase()) {
        next(createHttpError("Invitation is invalid or expired", 404, "INVITATION_NOT_FOUND"));
        return;
      }
      const [company] = await database
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.id, invitation.companyId))
        .limit(1);
      if (!company) {
        next(createHttpError("Invitation is invalid or expired", 404, "INVITATION_NOT_FOUND"));
        return;
      }
      const [membership] = await database.insert(companyMembers).values({
        companyId: invitation.companyId,
        userId,
        role: invitation.role,
        status: "active",
        joinedAt: new Date(),
      }).onConflictDoUpdate({
        target: [companyMembers.companyId, companyMembers.userId],
        set: { role: invitation.role, status: "active", joinedAt: new Date() },
      }).returning();
      await database.update(companyInvitations).set({ acceptedAt: new Date(), acceptedByUserId: userId }).where(eq(companyInvitations.id, invitation.id));
      res.cookie("recruiter_company_id", String(invitation.companyId), { httpOnly: true, sameSite: "lax", secure: req.secure });
      res.json({ membership });
    } catch (error) { next(error); }
  });

  router.patch("/recruiter/team/:memberId", async (req, res, next) => {
    try {
      const parsedParams = recruiterTeamParamsSchema.safeParse(req.params);
      const parsedBody = recruiterTeamMemberUpdateSchema.safeParse(req.body);
      if (!parsedParams.success || !parsedBody.success) {
        next(createHttpError("Invalid team update", 400, "VALIDATION_ERROR"));
        return;
      }
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "team.manage");
      const [member] = await database.select().from(companyMembers).where(
        and(eq(companyMembers.id, parsedParams.data.memberId), eq(companyMembers.companyId, active.companyId)),
      ).limit(1);
      if (!member) { next(createHttpError("Team member not found", 404, "TEAM_MEMBER_NOT_FOUND")); return; }
      if (member.role === "owner" && parsedBody.data.role !== "owner") {
        const owners = await database.select({ id: companyMembers.id }).from(companyMembers).where(
          and(eq(companyMembers.companyId, active.companyId), eq(companyMembers.role, "owner"), eq(companyMembers.status, "active")),
        );
        if (owners.length <= 1) { next(createHttpError("The last owner cannot be demoted", 422, "LAST_OWNER")); return; }
      }
      const [updated] = await database.update(companyMembers).set({ role: parsedBody.data.role! }).where(eq(companyMembers.id, member.id)).returning();
      res.json({ member: updated });
    } catch (error) { next(error); }
  });

  router.delete("/recruiter/team/:memberId", async (req, res, next) => {
    try {
      const parsed = recruiterTeamParamsSchema.safeParse(req.params);
      if (!parsed.success) { next(createHttpError("Invalid team member", 400, "VALIDATION_ERROR")); return; }
      const { active } = await getActiveMembership(req);
      if (!active) { next(createHttpError("No active company membership", 404, "NO_ACTIVE_COMPANY")); return; }
      requireCapability(active.role, "team.manage");
      const [member] = await database.select().from(companyMembers).where(
        and(eq(companyMembers.id, parsed.data.memberId), eq(companyMembers.companyId, active.companyId)),
      ).limit(1);
      if (!member) { next(createHttpError("Team member not found", 404, "TEAM_MEMBER_NOT_FOUND")); return; }
      if (member.role === "owner") {
        const owners = await database.select({ id: companyMembers.id }).from(companyMembers).where(
          and(eq(companyMembers.companyId, active.companyId), eq(companyMembers.role, "owner"), eq(companyMembers.status, "active")),
        );
        if (owners.length <= 1) { next(createHttpError("The last owner cannot be removed", 422, "LAST_OWNER")); return; }
      }
      const [updated] = await database.update(companyMembers).set({ status: "inactive" }).where(eq(companyMembers.id, member.id)).returning();
      res.json({ member: updated });
    } catch (error) { next(error); }
  });

  return router;
}

export default createRecruiterRouter();
