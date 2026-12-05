ALTER TABLE "p2d_projects" ADD COLUMN "capture_token" text;--> statement-breakpoint
ALTER TABLE "p2d_projects" ADD COLUMN "audit" jsonb;--> statement-breakpoint
ALTER TABLE "p2d_sheets" ADD COLUMN "reading_at" timestamp;--> statement-breakpoint
ALTER TABLE "p2d_projects" ADD CONSTRAINT "p2d_projects_capture_token_unique" UNIQUE("capture_token");