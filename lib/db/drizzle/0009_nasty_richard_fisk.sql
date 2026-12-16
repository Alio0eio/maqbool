CREATE TYPE "public"."offer_status" AS ENUM('draft', 'sent', 'accepted', 'declined', 'withdrawn', 'expired');--> statement-breakpoint
ALTER TYPE "public"."application_event_type" ADD VALUE 'offer_sent';--> statement-breakpoint
ALTER TYPE "public"."application_event_type" ADD VALUE 'offer_accepted';--> statement-breakpoint
ALTER TYPE "public"."application_event_type" ADD VALUE 'offer_declined';--> statement-breakpoint
ALTER TYPE "public"."application_event_type" ADD VALUE 'offer_withdrawn';--> statement-breakpoint
ALTER TYPE "public"."application_event_type" ADD VALUE 'offer_expired';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'hired' BEFORE 'rejected';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'offer_declined' BEFORE 'rejected';--> statement-breakpoint
CREATE TABLE "offers" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"status" "offer_status" DEFAULT 'draft' NOT NULL,
	"salary" numeric(12, 2),
	"currency" varchar(3),
	"employment_type" "job_type" NOT NULL,
	"proposed_start_date" date,
	"expires_at" timestamp with time zone,
	"message" text,
	"created_by_user_id" integer NOT NULL,
	"previous_application_status" "application_status",
	"sent_at" timestamp with time zone,
	"responded_at" timestamp with time zone,
	"candidate_response_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_salary_nonnegative" CHECK ("offers"."salary" is null or "offers"."salary" >= 0),
	CONSTRAINT "offers_currency_format" CHECK ("offers"."currency" is null or "offers"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "offers_sent_timestamp_consistent" CHECK ("offers"."status" = 'draft' or "offers"."sent_at" is not null),
	CONSTRAINT "offers_response_timestamp_consistent" CHECK ("offers"."status" not in ('accepted', 'declined') or "offers"."responded_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "offers_application_created_idx" ON "offers" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE INDEX "offers_status_expiry_idx" ON "offers" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_one_active_per_application_idx" ON "offers" USING btree ("application_id") WHERE "offers"."status" in ('draft', 'sent');