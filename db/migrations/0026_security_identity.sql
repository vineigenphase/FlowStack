-- SECURITY-BUILD §1.2 (owner decision 10 Dec 2026): xero_user_id is the identity key. Nullable; existing users fill it
-- in at their next sign-in (no backfill). BEFORE MERGING TO MAIN, check prod has no duplicate non-null ids (read-only):
--   select xero_user_id, count(*) from users where xero_user_id is not null group by 1 having count(*) > 1;
-- Preview checked 10 Dec 2026: 0 duplicates.
ALTER TABLE "users" ADD CONSTRAINT "users_xero_user_id_unique" UNIQUE("xero_user_id");