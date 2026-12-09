CREATE TABLE "tester_signups" (
	"id" text PRIMARY KEY NOT NULL,
	"tool" text DEFAULT 'lit' NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"institution" text,
	"level" text,
	"topic" text NOT NULL,
	"stage" text,
	"heard_from" text,
	"status" text DEFAULT 'new' NOT NULL,
	"days" integer,
	"user_id" text,
	"approved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tester_signups" ADD CONSTRAINT "tester_signups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tester_signups_tool_email_idx" ON "tester_signups" USING btree ("tool","email");