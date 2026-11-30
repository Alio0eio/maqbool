CREATE TYPE "public"."screening_question_type" AS ENUM('text', 'single_choice', 'multiple_choice', 'yes_no', 'number');--> statement-breakpoint
CREATE TABLE "job_screening_questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"question" text NOT NULL,
	"type" "screening_question_type" NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"display_order" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_screening_questions_order_nonnegative" CHECK ("job_screening_questions"."display_order" >= 0),
	CONSTRAINT "job_screening_questions_text_nonempty" CHECK (length(trim("job_screening_questions"."question")) > 0),
	CONSTRAINT "job_screening_questions_options_match_type" CHECK (case
        when jsonb_typeof("job_screening_questions"."options") <> 'array' then false
        when "job_screening_questions"."type" in ('single_choice', 'multiple_choice') then jsonb_array_length("job_screening_questions"."options") >= 2
        else jsonb_array_length("job_screening_questions"."options") = 0
      end)
);
--> statement-breakpoint
ALTER TABLE "job_screening_questions" ADD CONSTRAINT "job_screening_questions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_screening_questions_job_order_idx" ON "job_screening_questions" USING btree ("job_id","display_order");