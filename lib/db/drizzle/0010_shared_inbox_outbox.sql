CREATE TYPE "public"."notification_delivery_status" AS ENUM('pending', 'delivered', 'failed');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('application_update', 'interview_invite', 'offer_received', 'message', 'system');--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" serial PRIMARY KEY NOT NULL,
	"application_id" integer NOT NULL,
	"candidate_user_id" integer NOT NULL,
	"recruiter_user_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_read_receipts" (
	"id" serial PRIMARY KEY NOT NULL,
	"message_id" integer NOT NULL,
	"reader_user_id" integer NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_read_receipts_message_reader_unique" UNIQUE("message_id","reader_user_id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversation_id" integer NOT NULL,
	"sender_user_id" integer NOT NULL,
	"idempotency_key" varchar(200) NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_sender_idempotency_unique" UNIQUE("sender_user_id","idempotency_key"),
	CONSTRAINT "messages_content_valid" CHECK (length(trim("messages"."content")) between 1 and 5000)
);
--> statement-breakpoint
CREATE TABLE "notification_outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"recipient_user_id" integer NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text,
	"action_url" text,
	"message_id" integer,
	"application_event_id" integer,
	"idempotency_key" varchar(200) NOT NULL,
	"delivery_status" "notification_delivery_status" DEFAULT 'pending' NOT NULL,
	"delivery_attempt_count" integer DEFAULT 0 NOT NULL,
	"delivery_last_attempt_at" timestamp with time zone,
	"delivery_delivered_at" timestamp with time zone,
	"delivery_last_error" text,
	"delivery_next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_outbox_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "notification_outbox_attempt_nonnegative" CHECK ("notification_outbox"."delivery_attempt_count" >= 0),
	CONSTRAINT "notification_outbox_source_exactly_one" CHECK (("notification_outbox"."message_id" is not null) <> ("notification_outbox"."application_event_id" is not null)),
	CONSTRAINT "notification_outbox_delivery_timestamp_consistent" CHECK ("notification_outbox"."delivery_status" = 'delivered' = ("notification_outbox"."delivery_delivered_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"recipient_user_id" integer NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text,
	"action_url" text,
	"message_id" integer,
	"application_event_id" integer,
	"delivery_outbox_id" integer NOT NULL,
	"idempotency_key" varchar(200) NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "notifications_delivery_outbox_unique" UNIQUE("delivery_outbox_id"),
	CONSTRAINT "notifications_source_exactly_one" CHECK (("notifications"."message_id" is not null) <> ("notifications"."application_event_id" is not null)),
	CONSTRAINT "notifications_read_timestamp_consistent" CHECK ("notifications"."is_read" = ("notifications"."read_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_candidate_user_id_users_id_fk" FOREIGN KEY ("candidate_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_recruiter_user_id_users_id_fk" FOREIGN KEY ("recruiter_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_reader_user_id_users_id_fk" FOREIGN KEY ("reader_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_application_event_id_application_events_id_fk" FOREIGN KEY ("application_event_id") REFERENCES "public"."application_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_application_event_id_application_events_id_fk" FOREIGN KEY ("application_event_id") REFERENCES "public"."application_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_delivery_outbox_id_notification_outbox_id_fk" FOREIGN KEY ("delivery_outbox_id") REFERENCES "public"."notification_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_application_unique" ON "conversations" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "conversations_candidate_user_idx" ON "conversations" USING btree ("candidate_user_id");--> statement-breakpoint
CREATE INDEX "conversations_recruiter_user_idx" ON "conversations" USING btree ("recruiter_user_id");--> statement-breakpoint
CREATE INDEX "message_read_receipts_reader_read_idx" ON "message_read_receipts" USING btree ("reader_user_id","read_at");--> statement-breakpoint
CREATE INDEX "messages_conversation_created_idx" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_outbox_retry_idx" ON "notification_outbox" USING btree ("delivery_status","delivery_next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_recipient_message_unique" ON "notifications" USING btree ("recipient_user_id","message_id") WHERE "notifications"."message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_recipient_application_event_unique" ON "notifications" USING btree ("recipient_user_id","application_event_id") WHERE "notifications"."application_event_id" is not null;--> statement-breakpoint
CREATE INDEX "notifications_recipient_created_idx" ON "notifications" USING btree ("recipient_user_id","created_at");