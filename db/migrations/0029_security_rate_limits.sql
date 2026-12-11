CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"tokens" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Owner connection only: RLS on, no grant to flowstack_app.
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
