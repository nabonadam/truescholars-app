CREATE TABLE "stat_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"text" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stat_sessions" ADD COLUMN "intake" jsonb;--> statement-breakpoint
ALTER TABLE "stat_documents" ADD CONSTRAINT "stat_documents_session_id_stat_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."stat_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stat_documents_session_idx" ON "stat_documents" USING btree ("session_id","created_at");