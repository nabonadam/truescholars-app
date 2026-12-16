CREATE TABLE "xrays" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"authors" text,
	"year" integer,
	"doi" text,
	"source" text DEFAULT 'upload' NOT NULL,
	"source_ref" text,
	"pdf_key" text,
	"pages" integer,
	"status" text DEFAULT 'reading' NOT NULL,
	"stage" text,
	"error" text,
	"data" jsonb,
	"running_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "xrays" ADD CONSTRAINT "xrays_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "xrays_owner_idx" ON "xrays" USING btree ("owner_id");