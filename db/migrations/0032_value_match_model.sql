CREATE TABLE "match_model_labels" (
	"org_id" uuid NOT NULL,
	"line_key" text NOT NULL,
	"app_id" text NOT NULL,
	"fits" boolean NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_model_labels_org_id_line_key_app_id_pk" PRIMARY KEY("org_id","line_key","app_id")
);
--> statement-breakpoint
CREATE TABLE "match_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"segment" text DEFAULT 'default' NOT NULL,
	"weights" jsonb NOT NULL,
	"sub_weights" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "model_version" text;--> statement-breakpoint
ALTER TABLE "match_model_labels" ADD CONSTRAINT "match_model_labels_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_model_labels" ADD CONSTRAINT "match_model_labels_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_models" ADD CONSTRAINT "match_models_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "match_models_segment_version" ON "match_models" USING btree ("segment","version");--> statement-breakpoint
CREATE UNIQUE INDEX "match_models_one_active" ON "match_models" USING btree ("segment") WHERE status = 'active';--> statement-breakpoint
-- Value engine §0b: the match model is private. Owner connection only: RLS on, no grant to flowstack_app.
ALTER TABLE match_models ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_model_labels ENABLE ROW LEVEL SECURITY;
