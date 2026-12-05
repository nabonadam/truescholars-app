CREATE TABLE "p2d_projects" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"pages_per_form" integer DEFAULT 1 NOT NULL,
	"form_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"codebook" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"codebook_status" text DEFAULT 'none' NOT NULL,
	"codebook_approved" boolean DEFAULT false NOT NULL,
	"double_check" boolean DEFAULT false NOT NULL,
	"pending_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "p2d_sheets" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"n" integer NOT NULL,
	"page_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "p2d_projects" ADD CONSTRAINT "p2d_projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "p2d_sheets" ADD CONSTRAINT "p2d_sheets_project_id_p2d_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."p2d_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "p2d_projects_owner_idx" ON "p2d_projects" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "p2d_sheets_project_idx" ON "p2d_sheets" USING btree ("project_id","n");