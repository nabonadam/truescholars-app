CREATE TABLE "find_papers" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"doi" text,
	"openalex_id" text,
	"pmid" text,
	"pmcid" text,
	"title" text NOT NULL,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"year" integer,
	"venue" text,
	"abstract" text,
	"cited_by" integer,
	"pdf_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"screen" text DEFAULT 'pending' NOT NULL,
	"screen_score" integer,
	"screen_reason" text,
	"file" text DEFAULT 'none' NOT NULL,
	"pdf_key" text,
	"pages" integer,
	"verdict" text,
	"breakdown" jsonb,
	"manual" text,
	"manual_note" text,
	"requested_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "find_projects" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"question" text NOT NULL,
	"plan" jsonb,
	"plan_approved" boolean DEFAULT false NOT NULL,
	"target" integer DEFAULT 20 NOT NULL,
	"stage" text DEFAULT 'plan' NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"running_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "find_papers" ADD CONSTRAINT "find_papers_project_id_find_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."find_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "find_projects" ADD CONSTRAINT "find_projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "find_papers_project_idx" ON "find_papers" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "find_papers_manual_idx" ON "find_papers" USING btree ("manual");--> statement-breakpoint
CREATE INDEX "find_projects_owner_idx" ON "find_projects" USING btree ("owner_id");