ALTER TABLE "lit_reviews" ADD COLUMN "exports" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lit_reviews" ADD COLUMN "last_export_at" timestamp;