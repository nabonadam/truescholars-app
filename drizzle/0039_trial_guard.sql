CREATE TABLE "abuse_marks" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"device_id" text,
	"ip_hash" text,
	"email_key" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_key" text GENERATED ALWAYS AS (case when split_part(lower(email), '@', 2) in ('gmail.com', 'googlemail.com') then replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') || '@gmail.com' else split_part(split_part(lower(email), '@', 1), '+', 1) || '@' || split_part(lower(email), '@', 2) end) STORED;--> statement-breakpoint
ALTER TABLE "abuse_marks" ADD CONSTRAINT "abuse_marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "abuse_marks_device_idx" ON "abuse_marks" USING btree ("kind","device_id");--> statement-breakpoint
CREATE INDEX "abuse_marks_email_idx" ON "abuse_marks" USING btree ("kind","email_key");--> statement-breakpoint
CREATE INDEX "abuse_marks_ip_idx" ON "abuse_marks" USING btree ("kind","ip_hash");--> statement-breakpoint
CREATE INDEX "users_email_key_idx" ON "users" USING btree ("email_key");