CREATE TABLE "account_activity" (
	"org_id" uuid NOT NULL,
	"code" text NOT NULL,
	"data" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_activity_org_id_code_pk" PRIMARY KEY("org_id","code")
);
--> statement-breakpoint
CREATE TABLE "manual_journals_lite" (
	"org_id" uuid NOT NULL,
	"journal_id" text NOT NULL,
	"date" date NOT NULL,
	"status" text NOT NULL,
	"pattern_hash" text,
	"lines" jsonb NOT NULL,
	"updated_utc" timestamp with time zone,
	"creator_kind" text,
	"creator_app" text,
	"creator_checked_for" timestamp with time zone,
	CONSTRAINT "manual_journals_lite_org_id_journal_id_pk" PRIMARY KEY("org_id","journal_id")
);
--> statement-breakpoint
CREATE TABLE "org_activity" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"overdue_contacts" integer DEFAULT 0 NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flags" ADD COLUMN "manual_hours_month" real;--> statement-breakpoint
ALTER TABLE "flags" ADD COLUMN "hours_detail" jsonb;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "plan" text DEFAULT 'trial' NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "trial_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "planning_hire" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "factors" jsonb;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "hours_saved_month" real;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "gross_value_year" real;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "app_cost_year" real;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "net_value_year" real;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "payback_months" real;--> statement-breakpoint
ALTER TABLE "recommendations_v2" ADD COLUMN "price_known" boolean;--> statement-breakpoint
ALTER TABLE "account_activity" ADD CONSTRAINT "account_activity_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_journals_lite" ADD CONSTRAINT "manual_journals_lite_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_activity" ADD CONSTRAINT "org_activity_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Value engine §4: businesses that exist before this migration keep full access (owner action: review).
UPDATE orgs SET plan = 'business';
--> statement-breakpoint
-- Value engine §1/§3: activity counts and manual-journal summaries are the business's own data.
ALTER TABLE account_activity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON account_activity USING (org_id = app_org_id()) WITH CHECK (org_id = app_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON account_activity TO flowstack_app;
--> statement-breakpoint
ALTER TABLE org_activity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON org_activity USING (org_id = app_org_id()) WITH CHECK (org_id = app_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON org_activity TO flowstack_app;
--> statement-breakpoint
ALTER TABLE manual_journals_lite ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON manual_journals_lite USING (org_id = app_org_id()) WITH CHECK (org_id = app_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON manual_journals_lite TO flowstack_app;
