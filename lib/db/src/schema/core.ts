import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const userRoleEnum = pgEnum("user_role", ["candidate", "recruiter", "admin"]);
export const companyMemberStatusEnum = pgEnum("company_member_status", [
  "active",
  "invited",
  "inactive",
]);
export const recruiterTenantRoleEnum = pgEnum("recruiter_tenant_role", [
  "owner",
  "admin",
  "recruiter",
  "hiring_manager",
  "billing_admin",
]);
export const jobStatusEnum = pgEnum("job_status", ["draft", "published", "closed", "paused"]);
export const screeningQuestionTypeEnum = pgEnum("screening_question_type", [
  "text",
  "single_choice",
  "multiple_choice",
  "yes_no",
  "number",
]);
export const jobLocationTypeEnum = pgEnum("job_location_type", ["remote", "hybrid", "onsite"]);
export const jobTypeEnum = pgEnum("job_type", [
  "full_time",
  "part_time",
  "contract",
  "internship",
]);
export const applicationStatusEnum = pgEnum("application_status", [
  "applied",
  "reviewing",
  "shortlisted",
  "interviewing",
  "offered",
  "hired",
  "offer_declined",
  "rejected",
  "withdrawn",
]);
export const applicationStageEnum = pgEnum("application_stage", [
  "applied",
  "screening",
  "interview",
  "decision",
  "offer",
  "hired",
  "rejected",
]);
export const applicationEventTypeEnum = pgEnum("application_event_type", [
  "application_created",
  "status_changed",
  "stage_changed",
  "offer_sent",
  "offer_accepted",
  "offer_declined",
  "offer_withdrawn",
  "offer_expired",
]);
export const offerStatusEnum = pgEnum("offer_status", [
  "draft",
  "sent",
  "accepted",
  "declined",
  "withdrawn",
  "expired",
]);
export const interviewTypeEnum = pgEnum("interview_type", [
  "async_video",
  "live_video",
  "phone",
  "in_person",
]);
export const interviewStatusEnum = pgEnum("interview_status", [
  "pending",
  "invited",
  "in_progress",
  "completed",
  "cancelled",
]);
export const notificationTypeEnum = pgEnum("notification_type", [
  "application_update",
  "interview_invite",
  "offer_received",
  "message",
  "system",
]);
export const notificationDeliveryStatusEnum = pgEnum("notification_delivery_status", [
  "pending",
  "delivered",
  "failed",
]);

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: varchar("email", { length: 320 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRoleEnum("role").notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    avatarUrl: text("avatar_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const candidateProfiles = pgTable(
  "candidate_profiles",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    headline: varchar("headline", { length: 255 }),
    location: varchar("location", { length: 255 }),
    phone: varchar("phone", { length: 30 }),
    education: text("education"),
    experience: text("experience"),
    address: text("address"),
    resumeUrl: text("resume_url"),
    portfolioUrl: text("portfolio_url"),
    linkedinUrl: text("linkedin_url"),
    githubUrl: text("github_url"),
    summary: text("summary"),
    skills: jsonb("skills").$type<string[]>().default([]).notNull(),
    yearsOfExperience: numeric("years_of_experience", { precision: 4, scale: 1 }),
    availability: varchar("availability", { length: 100 }),
    salaryExpectation: integer("salary_expectation"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("candidate_profiles_user_unique").on(table.userId)],
);

export const companies = pgTable("companies", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  industry: varchar("industry", { length: 150 }),
  website: text("website"),
  logoUrl: text("logo_url"),
  size: varchar("size", { length: 50 }),
  location: varchar("location", { length: 255 }),
  description: text("description"),
  culture: text("culture"),
  benefits: jsonb("benefits").$type<string[]>().default([]).notNull(),
  applicantUserId: integer("applicant_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const companyMembers = pgTable(
  "company_members",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: recruiterTenantRoleEnum("role").notNull(),
    status: companyMemberStatusEnum("status").notNull().default("invited"),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("company_members_company_user_unique").on(table.companyId, table.userId)],
);

export const companyInvitations = pgTable(
  "company_invitations",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 320 }).notNull(),
    role: recruiterTenantRoleEnum("role").notNull(),
    invitedByUserId: integer("invited_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedByUserId: integer("accepted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("company_invitations_token_hash_unique").on(table.tokenHash),
    index("company_invitations_company_email_idx").on(table.companyId, table.email),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 255 }).notNull(),
    department: varchar("department", { length: 150 }),
    location: varchar("location", { length: 255 }).notNull(),
    locationType: jobLocationTypeEnum("location_type").notNull(),
    type: jobTypeEnum("type").notNull(),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: varchar("salary_currency", { length: 3 }),
    description: text("description"),
    requirements: text("requirements"),
    responsibilities: text("responsibilities"),
    benefits: text("benefits"),
    skills: jsonb("skills").$type<string[]>().default([]).notNull(),
    experienceLevel: varchar("experience_level", { length: 100 }),
    status: jobStatusEnum("status").notNull().default("draft"),
    version: integer("version").notNull().default(1),
    viewCount: integer("view_count").notNull().default(0),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closingDate: date("closing_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("jobs_company_id_idx").on(table.companyId),
    index("jobs_status_idx").on(table.status),
    check("jobs_version_positive", sql`${table.version} >= 1`),
  ],
);

export const jobScreeningQuestions = pgTable(
  "job_screening_questions",
  {
    id: serial("id").primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    type: screeningQuestionTypeEnum("type").notNull(),
    options: jsonb("options").$type<string[]>().default([]).notNull(),
    required: boolean("required").notNull().default(false),
    displayOrder: integer("display_order").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("job_screening_questions_job_order_idx").on(table.jobId, table.displayOrder),
    check("job_screening_questions_order_nonnegative", sql`${table.displayOrder} >= 0`),
    check("job_screening_questions_text_nonempty", sql`length(trim(${table.question})) > 0`),
    check(
      "job_screening_questions_options_match_type",
      sql`case
        when jsonb_typeof(${table.options}) <> 'array' then false
        when ${table.type} in ('single_choice', 'multiple_choice') then jsonb_array_length(${table.options}) >= 2
        else jsonb_array_length(${table.options}) = 0
      end`,
    ),
  ],
);

export const savedJobs = pgTable(
  "saved_jobs",
  {
    id: serial("id").primaryKey(),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: "cascade" }),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("saved_jobs_candidate_job_unique").on(table.candidateId, table.jobId),
    index("saved_jobs_candidate_id_idx").on(table.candidateId),
    index("saved_jobs_job_id_idx").on(table.jobId),
  ],
);

export const applications = pgTable(
  "applications",
  {
    id: serial("id").primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: "cascade" }),
    status: applicationStatusEnum("status").notNull().default("applied"),
    stage: applicationStageEnum("stage").notNull().default("applied"),
    resumeUrl: text("resume_url"),
    coverLetter: text("cover_letter"),
    aiScore: numeric("ai_score", { precision: 5, scale: 2 }),
    aiSummary: text("ai_summary"),
    notes: text("notes"),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("applications_job_candidate_unique").on(table.jobId, table.candidateId),
    index("applications_job_id_idx").on(table.jobId),
    index("applications_candidate_id_idx").on(table.candidateId),
    index("applications_stage_idx").on(table.stage),
  ],
);

export const applicationEvents = pgTable(
  "application_events",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "restrict" }),
    type: applicationEventTypeEnum("type").notNull(),
    previousStatus: applicationStatusEnum("previous_status"),
    newStatus: applicationStatusEnum("new_status"),
    actorUserId: integer("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    metadata: jsonb("metadata").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("application_events_application_created_idx").on(table.applicationId, table.createdAt),
    index("application_events_actor_user_id_idx").on(table.actorUserId),
  ],
);

export const offers = pgTable(
  "offers",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "restrict" }),
    status: offerStatusEnum("status").notNull().default("draft"),
    salary: numeric("salary", { precision: 12, scale: 2 }),
    currency: varchar("currency", { length: 3 }),
    employmentType: jobTypeEnum("employment_type").notNull(),
    proposedStartDate: date("proposed_start_date"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    message: text("message"),
    createdByUserId: integer("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    previousApplicationStatus: applicationStatusEnum("previous_application_status"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    candidateResponseMessage: text("candidate_response_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("offers_application_created_idx").on(table.applicationId, table.createdAt),
    index("offers_status_expiry_idx").on(table.status, table.expiresAt),
    uniqueIndex("offers_one_active_per_application_idx")
      .on(table.applicationId)
      .where(sql`${table.status} in ('draft', 'sent')`),
    check("offers_salary_nonnegative", sql`${table.salary} is null or ${table.salary} >= 0`),
    check(
      "offers_currency_format",
      sql`${table.currency} is null or ${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "offers_sent_timestamp_consistent",
      sql`${table.status} = 'draft' or ${table.sentAt} is not null`,
    ),
    check(
      "offers_response_timestamp_consistent",
      sql`${table.status} not in ('accepted', 'declined') or ${table.respondedAt} is not null`,
    ),
  ],
);

export const interviews = pgTable(
  "interviews",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    type: interviewTypeEnum("type").notNull(),
    status: interviewStatusEnum("status").notNull().default("pending"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    deadline: timestamp("deadline", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    invitationNote: text("invitation_note"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("interviews_application_id_idx").on(table.applicationId)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    candidateUserId: integer("candidate_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    recruiterUserId: integer("recruiter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("conversations_application_unique").on(table.applicationId),
    index("conversations_candidate_user_idx").on(table.candidateUserId),
    index("conversations_recruiter_user_idx").on(table.recruiterUserId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderUserId: integer("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("messages_sender_idempotency_unique").on(table.senderUserId, table.idempotencyKey),
    index("messages_conversation_created_idx").on(table.conversationId, table.createdAt),
    check(
      "messages_content_valid",
      sql`length(trim(${table.content})) between 1 and 5000`,
    ),
  ],
);

export const messageReadReceipts = pgTable(
  "message_read_receipts",
  {
    id: serial("id").primaryKey(),
    messageId: integer("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    readerUserId: integer("reader_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("message_read_receipts_message_reader_unique").on(table.messageId, table.readerUserId),
    index("message_read_receipts_reader_read_idx").on(table.readerUserId, table.readAt),
  ],
);

export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: serial("id").primaryKey(),
    recipientUserId: integer("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: notificationTypeEnum("type").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body"),
    actionUrl: text("action_url"),
    messageId: integer("message_id").references(() => messages.id, { onDelete: "cascade" }),
    applicationEventId: integer("application_event_id").references(
      () => applicationEvents.id,
      { onDelete: "cascade" },
    ),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    deliveryStatus: notificationDeliveryStatusEnum("delivery_status").notNull().default("pending"),
    deliveryAttemptCount: integer("delivery_attempt_count").notNull().default(0),
    deliveryLastAttemptAt: timestamp("delivery_last_attempt_at", { withTimezone: true }),
    deliveryDeliveredAt: timestamp("delivery_delivered_at", { withTimezone: true }),
    deliveryLastError: text("delivery_last_error"),
    deliveryNextAttemptAt: timestamp("delivery_next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("notification_outbox_idempotency_key_unique").on(table.idempotencyKey),
    index("notification_outbox_retry_idx").on(table.deliveryStatus, table.deliveryNextAttemptAt),
    check("notification_outbox_attempt_nonnegative", sql`${table.deliveryAttemptCount} >= 0`),
    check(
      "notification_outbox_source_exactly_one",
      sql`(${table.messageId} is not null) <> (${table.applicationEventId} is not null)`,
    ),
    check(
      "notification_outbox_delivery_timestamp_consistent",
      sql`${table.deliveryStatus} = 'delivered' = (${table.deliveryDeliveredAt} is not null)`,
    ),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    recipientUserId: integer("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: notificationTypeEnum("type").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body"),
    actionUrl: text("action_url"),
    messageId: integer("message_id").references(() => messages.id, { onDelete: "cascade" }),
    applicationEventId: integer("application_event_id").references(
      () => applicationEvents.id,
      { onDelete: "cascade" },
    ),
    deliveryOutboxId: integer("delivery_outbox_id")
      .notNull()
      .references(() => notificationOutbox.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("notifications_idempotency_key_unique").on(table.idempotencyKey),
    unique("notifications_delivery_outbox_unique").on(table.deliveryOutboxId),
    uniqueIndex("notifications_recipient_message_unique")
      .on(table.recipientUserId, table.messageId)
      .where(sql`${table.messageId} is not null`),
    uniqueIndex("notifications_recipient_application_event_unique")
      .on(table.recipientUserId, table.applicationEventId)
      .where(sql`${table.applicationEventId} is not null`),
    index("notifications_recipient_created_idx").on(table.recipientUserId, table.createdAt),
    check(
      "notifications_source_exactly_one",
      sql`(${table.messageId} is not null) <> (${table.applicationEventId} is not null)`,
    ),
    check(
      "notifications_read_timestamp_consistent",
      sql`${table.isRead} = (${table.readAt} is not null)`,
    ),
  ],
);

export const insertUserSchema = createInsertSchema(users).omit({ id: true });
export const insertCandidateProfileSchema = createInsertSchema(candidateProfiles).omit({ id: true });
export const insertCompanySchema = createInsertSchema(companies).omit({ id: true });
export const insertCompanyMemberSchema = createInsertSchema(companyMembers).omit({ id: true });
export const insertCompanyInvitationSchema = createInsertSchema(companyInvitations).omit({ id: true });
export const insertJobSchema = createInsertSchema(jobs).omit({ id: true });
export const insertJobScreeningQuestionSchema = createInsertSchema(jobScreeningQuestions).omit({ id: true });
export const insertSavedJobSchema = createInsertSchema(savedJobs).omit({ id: true });
export const insertApplicationSchema = createInsertSchema(applications).omit({ id: true });
export const insertApplicationEventSchema = createInsertSchema(applicationEvents).omit({ id: true });
export const insertOfferSchema = createInsertSchema(offers).omit({ id: true });
export const insertInterviewSchema = createInsertSchema(interviews).omit({ id: true });
export const insertConversationSchema = createInsertSchema(conversations).omit({ id: true });
export const insertMessageSchema = createInsertSchema(messages).omit({ id: true });
export const insertMessageReadReceiptSchema = createInsertSchema(messageReadReceipts).omit({ id: true });
export const insertNotificationOutboxSchema = createInsertSchema(notificationOutbox).omit({ id: true });
export const insertNotificationSchema = createInsertSchema(notifications).omit({ id: true });

export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type CandidateProfile = typeof candidateProfiles.$inferSelect;
export type InsertCandidateProfile = z.infer<typeof insertCandidateProfileSchema>;
export type Company = typeof companies.$inferSelect;
export type InsertCompany = z.infer<typeof insertCompanySchema>;
export type CompanyMember = typeof companyMembers.$inferSelect;
export type InsertCompanyMember = z.infer<typeof insertCompanyMemberSchema>;
export type Job = typeof jobs.$inferSelect;
export type InsertJob = z.infer<typeof insertJobSchema>;
export type JobScreeningQuestion = typeof jobScreeningQuestions.$inferSelect;
export type InsertJobScreeningQuestion = z.infer<typeof insertJobScreeningQuestionSchema>;
export type SavedJob = typeof savedJobs.$inferSelect;
export type InsertSavedJob = z.infer<typeof insertSavedJobSchema>;
export type Application = typeof applications.$inferSelect;
export type InsertApplication = z.infer<typeof insertApplicationSchema>;
export type ApplicationEvent = typeof applicationEvents.$inferSelect;
export type InsertApplicationEvent = z.infer<typeof insertApplicationEventSchema>;
export type Offer = typeof offers.$inferSelect;
export type InsertOffer = z.infer<typeof insertOfferSchema>;
export type Interview = typeof interviews.$inferSelect;
export type InsertInterview = z.infer<typeof insertInterviewSchema>;
export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type MessageReadReceipt = typeof messageReadReceipts.$inferSelect;
export type InsertMessageReadReceipt = z.infer<typeof insertMessageReadReceiptSchema>;
export type NotificationOutboxItem = typeof notificationOutbox.$inferSelect;
export type InsertNotificationOutboxItem = z.infer<typeof insertNotificationOutboxSchema>;
export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = z.infer<typeof insertNotificationSchema>;

export type CoreSchema = {
  users: typeof users;
  candidateProfiles: typeof candidateProfiles;
  companies: typeof companies;
  companyMembers: typeof companyMembers;
  jobs: typeof jobs;
  jobScreeningQuestions: typeof jobScreeningQuestions;
  savedJobs: typeof savedJobs;
  applications: typeof applications;
  applicationEvents: typeof applicationEvents;
  offers: typeof offers;
  interviews: typeof interviews;
  conversations: typeof conversations;
  messages: typeof messages;
  messageReadReceipts: typeof messageReadReceipts;
  notificationOutbox: typeof notificationOutbox;
  notifications: typeof notifications;
};
