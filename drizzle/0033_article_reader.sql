CREATE TABLE "listen_audio" (
	"id" text PRIMARY KEY NOT NULL,
	"chunk_id" text NOT NULL,
	"voice" text NOT NULL,
	"key" text NOT NULL,
	"ms" integer NOT NULL,
	"marks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listen_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"track" text DEFAULT 'paper' NOT NULL,
	"n" integer NOT NULL,
	"section" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"page" integer
);
--> statement-breakpoint
CREATE TABLE "listen_docs" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"authors" text,
	"year" integer,
	"source" text DEFAULT 'upload' NOT NULL,
	"source_ref" text,
	"pdf_key" text,
	"pages" integer,
	"status" text DEFAULT 'processing' NOT NULL,
	"error" text,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pron" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" text DEFAULT 'none' NOT NULL,
	"full" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"running_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listen_feeds" (
	"user_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "listen_feeds_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "listen_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"track" text DEFAULT 'paper' NOT NULL,
	"n" integer NOT NULL,
	"quote" text,
	"text" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listen_audio" ADD CONSTRAINT "listen_audio_chunk_id_listen_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."listen_chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_chunks" ADD CONSTRAINT "listen_chunks_doc_id_listen_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."listen_docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_docs" ADD CONSTRAINT "listen_docs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_feeds" ADD CONSTRAINT "listen_feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listen_notes" ADD CONSTRAINT "listen_notes_doc_id_listen_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."listen_docs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listen_audio_chunk_voice_idx" ON "listen_audio" USING btree ("chunk_id","voice");--> statement-breakpoint
CREATE UNIQUE INDEX "listen_chunks_doc_track_n_idx" ON "listen_chunks" USING btree ("doc_id","track","n");--> statement-breakpoint
CREATE INDEX "listen_docs_owner_idx" ON "listen_docs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "listen_notes_doc_idx" ON "listen_notes" USING btree ("doc_id");