CREATE TABLE "xray_compares" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"xray_ids" jsonb NOT NULL,
	"status" text DEFAULT 'reading' NOT NULL,
	"error" text,
	"result" jsonb,
	"running_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "xrays" ADD COLUMN "extras" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "xray_compares" ADD CONSTRAINT "xray_compares_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "xray_compares_owner_idx" ON "xray_compares" USING btree ("owner_id");