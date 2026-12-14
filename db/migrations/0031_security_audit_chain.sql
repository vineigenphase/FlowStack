ALTER TABLE "audit_log" ADD COLUMN "seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "hash" text;--> statement-breakpoint
CREATE INDEX "audit_log_action_at" ON "audit_log" USING btree ("action","at");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_seq_unique" UNIQUE("seq");--> statement-breakpoint
-- SECURITY-BUILD §5.1: append-only, hash-chained audit log.
-- hash = sha256(prev_hash | seq | actor | action | target::text | at in UTC). lib/audit/verify.ts recomputes it in
-- JS from the same text, so a change to this function would show up as a broken chain, not go unnoticed.
CREATE OR REPLACE FUNCTION audit_log_row_hash(p_prev text, p_seq bigint, p_actor text, p_action text, p_target jsonb, p_at timestamptz)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(
    p_prev || '|' || p_seq::text || '|' || p_actor || '|' || p_action || '|' || p_target::text || '|' ||
    to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'UTF8')), 'hex')
$$;
--> statement-breakpoint
-- Chain the rows that already exist, in id order.
DO $$
DECLARE r record; prev text := 'genesis'; n bigint := 0;
BEGIN
  FOR r IN SELECT id, actor, action, target, at FROM audit_log ORDER BY id LOOP
    n := n + 1;
    UPDATE audit_log SET seq = n, prev_hash = prev, hash = audit_log_row_hash(prev, n, r.actor, r.action, r.target, r.at)
      WHERE id = r.id RETURNING hash INTO prev;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE audit_log ALTER COLUMN seq SET NOT NULL, ALTER COLUMN prev_hash SET NOT NULL, ALTER COLUMN hash SET NOT NULL;
--> statement-breakpoint
-- Every insert links to the newest row. The advisory lock serialises writers until commit, so two transactions can't
-- both chain to the same row (the unique seq would catch it if they did). SECURITY DEFINER: the app role may only
-- INSERT, but the trigger has to read the last row.
CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE last_seq bigint; last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7311001);
  SELECT seq, hash INTO last_seq, last_hash FROM audit_log ORDER BY seq DESC LIMIT 1;
  NEW.seq := coalesce(last_seq, 0) + 1;
  NEW.prev_hash := coalesce(last_hash, 'genesis');
  NEW.at := coalesce(NEW.at, now());
  NEW.hash := audit_log_row_hash(NEW.prev_hash, NEW.seq, NEW.actor, NEW.action, NEW.target, NEW.at);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_chain();
--> statement-breakpoint
-- No edits, ever. Deletes only for rows past the 13-month minimum (S8), oldest first, so the chain stays whole
-- from its first remaining row. No TRUNCATE.
CREATE OR REPLACE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
  ELSIF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'audit_log cannot be truncated' USING ERRCODE = 'insufficient_privilege';
  ELSIF OLD.at > now() - interval '13 months' THEN
    RAISE EXCEPTION 'audit_log rows are kept at least 13 months' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_edit BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_guard();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_log_guard();
--> statement-breakpoint
-- The app role may add rows and nothing else (RLS on; the owner connection reads them for /admin/audit and verify).
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY audit_log_app_insert ON audit_log FOR INSERT TO flowstack_app WITH CHECK (true);
--> statement-breakpoint
GRANT INSERT ON audit_log TO flowstack_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE audit_log_id_seq TO flowstack_app;
