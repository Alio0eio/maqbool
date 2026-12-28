import { z } from "zod";

export const recruiterTenantRoleSchema = z.enum([
  "owner",
  "admin",
  "recruiter",
  "hiring_manager",
  "billing_admin",
]);

export const recruiterMembershipStatusSchema = z.enum([
  "active",
  "invited",
  "inactive",
]);

export const recruiterCapabilitySchema = z.enum([
  "company.read",
  "company.update",
  "team.manage",
  "billing.manage",
  "jobs.manage",
  "applications.view",
  "applications.manage",
  "interviews.manage",
  "offers.manage",
  "messages.manage",
  "reports.view",
]);

const companyNameSchema = z.string().trim().min(1).max(255);
const companyIndustrySchema = z.string().trim().max(150).nullable().optional();
const companyWebsiteSchema = z.string().trim().url().nullable().optional();
const companyLogoUrlSchema = z.string().trim().url().nullable().optional();
const companySizeSchema = z.string().trim().max(50).nullable().optional();
const companyLocationSchema = z.string().trim().max(255).nullable().optional();
const companyDescriptionSchema = z.string().trim().max(5000).nullable().optional();
const companyCultureSchema = z.string().trim().max(5000).nullable().optional();
const companyBenefitsSchema = z.array(z.string().trim().min(1).max(150)).max(100).optional();

export const recruiterContextSchema = z
  .object({
    user: z.object({
      id: z.number().int().positive(),
      name: z.string().min(1).max(200),
      email: z.string().email(),
      role: z.enum(["candidate", "recruiter", "admin"]),
    }),
    activeCompany: z
      .object({
        id: z.number().int().positive(),
        name: z.string().min(1).max(255),
        role: recruiterTenantRoleSchema,
        capabilities: z.array(recruiterCapabilitySchema),
      })
      .nullable(),
    memberships: z.array(
      z.object({
        companyId: z.number().int().positive(),
        companyName: z.string().min(1).max(255),
        role: recruiterTenantRoleSchema,
        status: recruiterMembershipStatusSchema,
      }),
    ),
  })
  .strict();

export const recruiterCompanyRegistrationSchema = z
  .object({
    name: companyNameSchema,
    industry: companyIndustrySchema,
    website: companyWebsiteSchema,
    logoUrl: companyLogoUrlSchema,
    size: companySizeSchema,
    location: companyLocationSchema,
    description: companyDescriptionSchema,
    culture: companyCultureSchema,
    benefits: companyBenefitsSchema,
  })
  .strict();

export const recruiterCompanyUpdateSchema = z
  .object({
    name: companyNameSchema.optional(),
    industry: companyIndustrySchema,
    website: companyWebsiteSchema,
    logoUrl: companyLogoUrlSchema,
    size: companySizeSchema,
    location: companyLocationSchema,
    description: companyDescriptionSchema,
    culture: companyCultureSchema,
    benefits: companyBenefitsSchema,
  })
  .strict()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    { message: "At least one company field is required" },
  );

export const recruiterActiveCompanySchema = z
  .object({
    companyId: z.coerce.number().int().positive(),
  })
  .strict();

export const recruiterInvitationCreateSchema = z
  .object({
    email: z.string().trim().email().max(320),
    role: z.enum(["admin", "recruiter", "hiring_manager", "billing_admin"]),
  })
  .strict();

export const recruiterInvitationAcceptSchema = z.object({}).strict();

export const recruiterTeamMemberUpdateSchema = z
  .object({
    role: recruiterTenantRoleSchema.optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined, {
    message: "At least one team field is required",
  });

export const recruiterTeamParamsSchema = z
  .object({
    memberId: z.coerce.number().int().positive(),
  })
  .strict();

export const recruiterJobParamsSchema = z
  .object({
    jobId: z.coerce.number().int().positive(),
  })
  .strict();

export const recruiterApplicationParamsSchema = z
  .object({
    applicationId: z.coerce.number().int().positive(),
  })
  .strict();

export const recruiterApplicationStatuses = [
  "applied",
  "reviewing",
  "shortlisted",
  "interviewing",
  "offered",
  "hired",
  "offer_declined",
  "rejected",
  "withdrawn",
] as const;

export const recruiterApplicationStages = [
  "applied",
  "screening",
  "interview",
  "decision",
  "offer",
  "hired",
  "rejected",
] as const;

const recruiterApplicationStatusSchema = z.enum(recruiterApplicationStatuses);
const recruiterApplicationStageSchema = z.enum(recruiterApplicationStages);

export const recruiterApplicationEventQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const recruiterApplicationEventResponseSchema = z.object({
  id: z.number().int().positive(),
  type: z.enum([
    "application_created",
    "status_changed",
    "stage_changed",
    "offer_sent",
    "offer_accepted",
    "offer_declined",
    "offer_withdrawn",
    "offer_expired",
  ]),
  previousStatus: recruiterApplicationStatusSchema.nullable(),
  newStatus: recruiterApplicationStatusSchema.nullable(),
  actorUserId: z.number().int().positive(),
  actorName: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string().datetime(),
}).strict();

export const recruiterApplicationTransitionSchema = z
  .object({
    status: recruiterApplicationStatusSchema,
  })
  .strict();

export const recruiterApplicationStageTransitionSchema = z
  .object({ stage: recruiterApplicationStageSchema })
  .strict();

export const recruiterApplicationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: recruiterApplicationStatusSchema.optional(),
    stage: recruiterApplicationStageSchema.optional(),
    jobId: z.coerce.number().int().positive().optional(),
    search: z.string().trim().max(200).optional(),
    sortBy: z.enum(["appliedAt", "updatedAt", "name"]).default("appliedAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

export const recruiterJobApplicantsParamsSchema = z
  .object({ jobId: z.coerce.number().int().positive() })
  .strict();

export const recruiterBulkApplicationStatusSchema = z
  .object({
    applicationIds: z.array(z.number().int().positive()).min(1).max(100),
    status: recruiterApplicationStatusSchema,
  })
  .strict();

export const recruiterBulkApplicationStatusResponseSchema = z.object({
  applications: z.array(z.unknown()),
  succeededApplicationIds: z.array(z.number().int().positive()),
  failedApplications: z.array(z.object({
    applicationId: z.number().int().positive(),
    code: z.string(),
    message: z.string(),
  }).strict()),
}).strict();

export const recruiterBulkApplicationStageSchema = z
  .object({
    applicationIds: z.array(z.number().int().positive()).min(1).max(100),
    stage: recruiterApplicationStageSchema,
  })
  .strict();

export const recruiterApplicationComparisonSchema = z
  .object({
    applicationIds: z.array(z.number().int().positive()).min(2).max(10),
  })
  .strict()
  .superRefine(({ applicationIds }, context) => {
    if (new Set(applicationIds).size !== applicationIds.length) {
      context.addIssue({
        code: "custom",
        path: ["applicationIds"],
        message: "Application IDs must be unique",
      });
    }
  });

export const recruiterPipelineQuerySchema = z
  .object({ jobId: z.coerce.number().int().positive().optional() })
  .strict();

export const recruiterListMetaSchema = z
  .object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  })
  .strict();

const recruiterCandidateSummarySchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  email: z.string().email(),
  avatarUrl: z.string().nullable(),
  headline: z.string().nullable(),
  location: z.string().nullable(),
  skills: z.array(z.string()),
  yearsOfExperience: z.number().nullable(),
  latestAppliedAt: z.string().datetime(),
  applicationCount: z.number().int().nonnegative(),
}).strict();

export const recruiterCandidateListResponseSchema = z.object({
  candidates: z.array(recruiterCandidateSummarySchema),
  pagination: recruiterListMetaSchema,
}).strict();

export const recruiterCandidateProfileResponseSchema = recruiterCandidateSummarySchema
  .omit({ latestAppliedAt: true, applicationCount: true })
  .extend({
    phone: z.string().nullable(),
    education: z.string().nullable(),
    experience: z.string().nullable(),
    summary: z.string().nullable(),
    availability: z.string().nullable(),
    portfolioUrl: z.string().nullable(),
    linkedinUrl: z.string().nullable(),
    githubUrl: z.string().nullable(),
    applications: z.array(z.object({
      id: z.number().int().positive(),
      status: recruiterApplicationStatusSchema,
      stage: recruiterApplicationStageSchema,
      appliedAt: z.string().datetime(),
      updatedAt: z.string().datetime(),
      aiScore: z.number().nullable(),
      aiSummary: z.string().nullable(),
      job: z.object({ id: z.number().int().positive(), title: z.string() }).strict(),
    }).strict()),
  })
  .strict();

export const recruiterApplicationListResponseSchema = z.object({
  applications: z.array(z.object({
    id: z.number().int().positive(),
    status: recruiterApplicationStatusSchema,
    stage: recruiterApplicationStageSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    coverLetter: z.string().nullable(),
    aiScore: z.number().nullable(),
    aiSummary: z.string().nullable(),
    candidate: z.object({
      id: z.number().int().positive(),
      name: z.string(),
      headline: z.string().nullable(),
      location: z.string().nullable(),
      skills: z.array(z.string()),
      yearsOfExperience: z.number().nullable(),
      avatarUrl: z.string().nullable(),
    }).strict(),
    job: z.object({ id: z.number().int().positive(), title: z.string() }).strict(),
    company: z.object({ id: z.number().int().positive(), name: z.string() }).strict(),
  }).strict()),
  pagination: recruiterListMetaSchema,
}).strict();

export const recruiterApplicationDetailResponseSchema = z.object({
  id: z.number().int().positive(),
  status: recruiterApplicationStatusSchema,
  stage: recruiterApplicationStageSchema,
  resumeUrl: z.string().nullable(),
  coverLetter: z.string().nullable(),
  notes: z.string().nullable(),
  aiScore: z.number().nullable(),
  aiSummary: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  candidate: z.object({
    id: z.number().int().positive(),
    name: z.string(),
    email: z.string().email(),
    avatarUrl: z.string().nullable(),
    headline: z.string().nullable(),
    phone: z.string().nullable(),
    location: z.string().nullable(),
    education: z.string().nullable(),
    experience: z.string().nullable(),
    skills: z.array(z.string()),
    summary: z.string().nullable(),
    yearsOfExperience: z.number().nullable(),
    availability: z.string().nullable(),
    portfolioUrl: z.string().nullable(),
    linkedinUrl: z.string().nullable(),
    githubUrl: z.string().nullable(),
  }).strict(),
  job: z.object({
    id: z.number().int().positive(),
    title: z.string(),
    department: z.string().nullable(),
    location: z.string(),
    locationType: z.enum(["remote", "hybrid", "onsite"]),
    type: z.enum(["full_time", "part_time", "contract", "internship"]),
    description: z.string().nullable(),
    requirements: z.string().nullable(),
    responsibilities: z.string().nullable(),
    benefits: z.string().nullable(),
    skills: z.array(z.string()),
    experienceLevel: z.string().nullable(),
    salaryMin: z.number().nullable(),
    salaryMax: z.number().nullable(),
    salaryCurrency: z.string().nullable(),
    status: z.enum(["draft", "published", "closed", "paused"]),
    postedAt: z.string().datetime().nullable(),
    closingDate: z.string().nullable(),
  }).strict(),
  company: z.object({ id: z.number().int().positive(), name: z.string() }).strict(),
  interviews: z.array(z.object({
    id: z.number().int().positive(),
    type: z.enum(["async_video", "live_video", "phone", "in_person"]),
    status: z.enum(["pending", "invited", "in_progress", "completed", "cancelled"]),
    scheduledAt: z.string().datetime().nullable(),
    deadline: z.string().datetime().nullable(),
    durationMinutes: z.number().nullable(),
    invitationNote: z.string().nullable(),
    completedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  }).strict()),
  events: z.array(recruiterApplicationEventResponseSchema),
}).strict();

export const recruiterApplicationComparisonResponseSchema = z.object({
  applications: z.array(z.object({
    applicationId: z.number().int().positive(),
    status: recruiterApplicationStatusSchema,
    stage: recruiterApplicationStageSchema,
    appliedAt: z.string().datetime(),
    aiScore: z.number().nullable(),
    aiSummary: z.string().nullable(),
    candidate: z.object({
      id: z.number().int().positive(),
      name: z.string(),
      email: z.string().email(),
      avatarUrl: z.string().nullable(),
      headline: z.string().nullable(),
      location: z.string().nullable(),
      skills: z.array(z.string()),
      education: z.string().nullable(),
      experience: z.string().nullable(),
      summary: z.string().nullable(),
      yearsOfExperience: z.number().nullable(),
    }).strict(),
    job: z.object({ id: z.number().int().positive(), title: z.string() }).strict(),
  }).strict()),
}).strict();

export const recruiterPipelineResponseSchema = z.object({
  statusCounts: z.record(recruiterApplicationStatusSchema, z.number().int().nonnegative()),
  stages: z.array(z.object({
    stage: recruiterApplicationStageSchema,
    count: z.number().int().nonnegative(),
    applications: z.array(z.object({
      applicationId: z.number().int().positive(),
      status: recruiterApplicationStatusSchema,
      stage: recruiterApplicationStageSchema,
      appliedAt: z.string().datetime(),
      updatedAt: z.string().datetime(),
      candidate: z.object({
        id: z.number().int().positive(),
        name: z.string(),
        headline: z.string().nullable(),
        avatarUrl: z.string().nullable(),
      }).strict(),
      job: z.object({ id: z.number().int().positive(), title: z.string() }).strict(),
    }).strict()),
  }).strict()),
}).strict();

export const recruiterDashboardStatsResponseSchema = z.object({
  activeJobs: z.number().int().nonnegative(),
  totalApplications: z.number().int().nonnegative(),
  totalCandidates: z.number().int().nonnegative(),
  pendingReviews: z.number().int().nonnegative(),
  scheduledInterviews: z.number().int().nonnegative(),
  openOffers: z.number().int().nonnegative(),
  pipelineByStage: z.record(recruiterApplicationStageSchema, z.number().int().nonnegative()),
}).strict();

const recruiterJobFields = {
  title: z.string().trim().max(255),
  department: z.string().trim().max(150).nullable().optional(),
  location: z.string().trim().max(255),
  locationType: z.enum(["remote", "hybrid", "onsite"]),
  type: z.enum(["full_time", "part_time", "contract", "internship"]),
  salaryMin: z.number().int().min(0).nullable().optional(),
  salaryMax: z.number().int().min(0).nullable().optional(),
  salaryCurrency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  description: z.string().max(20000).nullable().optional(),
  requirements: z.string().max(20000).nullable().optional(),
  responsibilities: z.string().max(20000).nullable().optional(),
  benefits: z.string().max(20000).nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  experienceLevel: z.string().trim().max(100).nullable().optional(),
  closingDate: z.string().date().nullable().optional(),
};

export const recruiterJobCreateSchema = z.object(recruiterJobFields).strict().refine(
  (job) => job.salaryMin == null || job.salaryMax == null || job.salaryMin <= job.salaryMax,
  { message: "salaryMin must be less than or equal to salaryMax", path: ["salaryMin"] },
);

export const recruiterJobUpdateSchema = z.object({
  title: recruiterJobFields.title.optional(),
  department: recruiterJobFields.department,
  location: recruiterJobFields.location.optional(),
  locationType: recruiterJobFields.locationType.optional(),
  type: recruiterJobFields.type.optional(),
  salaryMin: recruiterJobFields.salaryMin,
  salaryMax: recruiterJobFields.salaryMax,
  salaryCurrency: recruiterJobFields.salaryCurrency,
  description: recruiterJobFields.description,
  requirements: recruiterJobFields.requirements,
  responsibilities: recruiterJobFields.responsibilities,
  benefits: recruiterJobFields.benefits,
  skills: recruiterJobFields.skills,
  experienceLevel: recruiterJobFields.experienceLevel,
  closingDate: recruiterJobFields.closingDate,
  expectedVersion: z.number().int().positive(),
}).strict().refine(
  (job) => job.salaryMin == null || job.salaryMax == null || job.salaryMin <= job.salaryMax,
  { message: "salaryMin must be less than or equal to salaryMax", path: ["salaryMin"] },
).refine(
    (job) => Object.keys(job).some((key) => key !== "expectedVersion"),
    { message: "At least one job field is required" },
);

export const recruiterJobListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(["draft", "published", "closed", "paused"]).optional(),
    search: z.string().trim().max(200).optional(),
  })
  .strict();

export const recruiterJobResponseSchema = z.object({
  id: z.number().int().positive(),
  companyId: z.number().int().positive(),
  title: z.string(),
  department: z.string().nullable(),
  location: z.string(),
  locationType: z.enum(["remote", "hybrid", "onsite"]),
  type: z.enum(["full_time", "part_time", "contract", "internship"]),
  salaryMin: z.number().nullable(),
  salaryMax: z.number().nullable(),
  salaryCurrency: z.string().nullable(),
  description: z.string().nullable(),
  requirements: z.string().nullable(),
  responsibilities: z.string().nullable(),
  benefits: z.string().nullable(),
  skills: z.array(z.string()),
  experienceLevel: z.string().nullable(),
  status: z.enum(["draft", "published", "closed", "paused"]),
  version: z.number().int().positive(),
  viewCount: z.number().int().nonnegative(),
  postedAt: z.string().datetime().nullable(),
  closedAt: z.string().datetime().nullable(),
  closingDate: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const recruiterJobTransitionSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();

export const recruiterScreeningQuestionTypeSchema = z.enum([
  "text",
  "single_choice",
  "multiple_choice",
  "yes_no",
  "number",
]);

const recruiterScreeningQuestionFields = {
  id: z.number().int().positive().optional(),
  question: z.string().trim().min(1).max(2000),
  type: recruiterScreeningQuestionTypeSchema,
  options: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  required: z.boolean(),
  order: z.number().int().min(0),
};

const recruiterScreeningQuestionSchema = z
  .object(recruiterScreeningQuestionFields)
  .strict()
  .superRefine((question, context) => {
    const options = question.options ?? [];
    if (
      question.type === "single_choice" ||
      question.type === "multiple_choice"
    ) {
      if (options.length < 2) {
        context.addIssue({
          code: "custom",
          path: ["options"],
          message: "Choice questions require at least two options",
        });
      }
      if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
        context.addIssue({
          code: "custom",
          path: ["options"],
          message: "Choice question options must be unique",
        });
      }
    } else if (options.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["options"],
        message: "This question type does not accept options",
      });
    }
  });

const recruiterScreeningQuestionListSchema = z
  .array(recruiterScreeningQuestionSchema)
  .max(50)
  .superRefine((questions, context) => {
    const ids = questions.flatMap((question) => question.id === undefined ? [] : [question.id]);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Question IDs must be unique",
      });
    }
    const orders = questions.map((question) => question.order);
    if (new Set(orders).size !== orders.length) {
      context.addIssue({
        code: "custom",
        message: "Question order values must be unique",
      });
    }
  });

export const recruiterScreeningQuestionsCreateSchema = z
  .object({
    questions: recruiterScreeningQuestionListSchema,
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((payload, context) => {
    if (payload.questions.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["questions"],
        message: "At least one question is required",
      });
    }
    if (payload.questions.some((question) => question.id !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["questions"],
        message: "New questions cannot include IDs",
      });
    }
  });

export const recruiterScreeningQuestionsReplaceSchema = z
  .object({
    questions: recruiterScreeningQuestionListSchema,
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict();

export const recruiterScreeningQuestionResponseSchema = z
  .object({
    id: z.number().int().positive(),
    jobId: z.number().int().positive(),
    question: z.string(),
    type: recruiterScreeningQuestionTypeSchema,
    options: z.array(z.string()),
    required: z.boolean(),
    order: z.number().int().min(0),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const recruiterCandidateParamsSchema = z
  .object({
    candidateId: z.coerce.number().int().positive(),
  })
  .strict();

export const recruiterCandidateListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(200).optional(),
    jobId: z.coerce.number().int().positive().optional(),
    stage: z
      .enum(recruiterApplicationStages)
      .optional(),
    status: recruiterApplicationStatusSchema.optional(),
    activeOnly: z.enum(["true", "false"]).transform((value) => value === "true").default("false"),
    sortBy: z.enum(["appliedAt", "updatedAt", "name"]).default("appliedAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

export const recruiterApiErrorSchema = z
  .object({
    error: z.object({
      code: z.string().min(1).max(100),
      message: z.string().min(1).max(1000),
      details: z.unknown().optional(),
    }),
  })
  .strict();

export type RecruiterTenantRole = z.infer<typeof recruiterTenantRoleSchema>;
export type RecruiterMembershipStatus = z.infer<typeof recruiterMembershipStatusSchema>;
export type RecruiterCapability = z.infer<typeof recruiterCapabilitySchema>;
export type RecruiterContext = z.infer<typeof recruiterContextSchema>;
export type RecruiterCompanyRegistration = z.infer<typeof recruiterCompanyRegistrationSchema>;
export type RecruiterCompanyUpdate = z.infer<typeof recruiterCompanyUpdateSchema>;
export type RecruiterActiveCompany = z.infer<typeof recruiterActiveCompanySchema>;
export type RecruiterInvitationCreate = z.infer<typeof recruiterInvitationCreateSchema>;
export type RecruiterInvitationAccept = z.infer<typeof recruiterInvitationAcceptSchema>;
export type RecruiterTeamMemberUpdate = z.infer<typeof recruiterTeamMemberUpdateSchema>;
export type RecruiterTeamParams = z.infer<typeof recruiterTeamParamsSchema>;
export type RecruiterJobParams = z.infer<typeof recruiterJobParamsSchema>;
export type RecruiterApplicationParams = z.infer<typeof recruiterApplicationParamsSchema>;
export type RecruiterApplicationEventQuery = z.infer<typeof recruiterApplicationEventQuerySchema>;
export type RecruiterApplicationEvent = z.infer<typeof recruiterApplicationEventResponseSchema>;
export type RecruiterApplicationTransition = z.infer<typeof recruiterApplicationTransitionSchema>;
export type RecruiterApplicationStageTransition = z.infer<typeof recruiterApplicationStageTransitionSchema>;
export type RecruiterApplicationListQuery = z.infer<typeof recruiterApplicationListQuerySchema>;
export type RecruiterJobApplicantsParams = z.infer<typeof recruiterJobApplicantsParamsSchema>;
export type RecruiterBulkApplicationStatus = z.infer<typeof recruiterBulkApplicationStatusSchema>;
export type RecruiterBulkApplicationStage = z.infer<typeof recruiterBulkApplicationStageSchema>;
export type RecruiterApplicationComparison = z.infer<typeof recruiterApplicationComparisonSchema>;
export type RecruiterPipelineQuery = z.infer<typeof recruiterPipelineQuerySchema>;
export type RecruiterJobCreate = z.infer<typeof recruiterJobCreateSchema>;
export type RecruiterJobUpdate = z.infer<typeof recruiterJobUpdateSchema>;
export type RecruiterJobListQuery = z.infer<typeof recruiterJobListQuerySchema>;
export type RecruiterJobResponse = z.infer<typeof recruiterJobResponseSchema>;
export type RecruiterListMeta = z.infer<typeof recruiterListMetaSchema>;
export type RecruiterScreeningQuestionType = z.infer<typeof recruiterScreeningQuestionTypeSchema>;
export type RecruiterScreeningQuestionsCreate = z.infer<typeof recruiterScreeningQuestionsCreateSchema>;
export type RecruiterScreeningQuestionsReplace = z.infer<typeof recruiterScreeningQuestionsReplaceSchema>;
export type RecruiterScreeningQuestionResponse = z.infer<typeof recruiterScreeningQuestionResponseSchema>;
export type RecruiterCandidateParams = z.infer<typeof recruiterCandidateParamsSchema>;
export type RecruiterCandidateListQuery = z.infer<typeof recruiterCandidateListQuerySchema>;
export type RecruiterApiError = z.infer<typeof recruiterApiErrorSchema>;
