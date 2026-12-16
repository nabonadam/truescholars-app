CREATE TABLE "research_maps" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"query" text,
	"seeds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"project_id" text,
	"size" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'building' NOT NULL,
	"stage" text,
	"error" text,
	"graph" jsonb,
	"insights" jsonb,
	"running_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "research_maps" ADD CONSTRAINT "research_maps_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_maps" ADD CONSTRAINT "research_maps_project_id_find_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."find_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_maps_owner_idx" ON "research_maps" USING btree ("owner_id");