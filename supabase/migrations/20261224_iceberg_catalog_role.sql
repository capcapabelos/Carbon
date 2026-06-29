-- ═══════════════════════════════════════════════════════════════════
-- 20261224_iceberg_catalog_role.sql
--
-- Phase 2 of the lakehouse dual-write — a dedicated, least-privilege
-- Postgres role + schema for the PyIceberg SQL catalog.
--
-- pyiceberg's SqlCatalog persists its metadata (iceberg_tables,
-- iceberg_namespace_properties) in Postgres. We isolate that in its own
-- schema, owned by its own login role, so the catalog:
--   • cannot read the app's data (no grants on `public` → dataset_rows etc.
--     are unreachable), and
--   • is separate from the read-only `ml_runner_reader` role (which can't
--     write, so it can't own the catalog tables).
--
-- ─────────────────────────────────────────────────────────────────────
-- SECURITY — NO PASSWORD IN GIT.
-- This migration is committed, so it creates the role NOLOGIN. An operator
-- enables login + sets a strong secret OUT OF BAND (e.g. Supabase SQL
-- editor), never committed:
--
--   ALTER ROLE iceberg_catalog WITH LOGIN PASSWORD '<strong-secret>';
--
-- Then point ml-runner at it (env, not git):
--   LAKEHOUSE_CATALOG_URI=postgresql://iceberg_catalog.<project-ref>:<secret>@<region>.pooler.supabase.com:5432/postgres
-- (Use the Supabase SESSION pooler — port 5432, user iceberg_catalog.<project-ref>.
--  NOT the transaction pooler on 6543, which breaks SQLAlchemy prepared statements.)
-- ─────────────────────────────────────────────────────────────────────
--
-- Rollback:
--   DROP SCHEMA IF EXISTS iceberg_catalog CASCADE;
--   DROP ROLE   IF EXISTS iceberg_catalog;
-- ═══════════════════════════════════════════════════════════════════


-- 1. The role — created NOLOGIN; the operator grants LOGIN + password later.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'iceberg_catalog') THEN
    CREATE ROLE iceberg_catalog NOLOGIN;
  END IF;
END
$$;

-- 2. A schema the role builds its catalog tables in. We deliberately do NOT
--    use `AUTHORIZATION iceberg_catalog`: that requires the migration runner to
--    be a member of the role (SET ROLE), which Supabase's admin is not
--    (ERROR 42501). The schema is owned by the migration runner; the role gets
--    USAGE + CREATE, and any table it creates here it owns (creator owns) —
--    which is all pyiceberg needs.
CREATE SCHEMA IF NOT EXISTS iceberg_catalog;
GRANT USAGE, CREATE ON SCHEMA iceberg_catalog TO iceberg_catalog;

-- 3. Resolve pyiceberg's unqualified CREATE TABLE to the dedicated schema,
--    so the catalog metadata never lands in `public`.
ALTER ROLE iceberg_catalog SET search_path = iceberg_catalog;

-- Note: the role intentionally receives NO grants on schema `public`, so it
-- cannot touch dataset_rows / datasets / any app table. Least privilege.

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + role  iceberg_catalog (NOLOGIN until operator sets a password)
-- + schema iceberg_catalog (role has USAGE+CREATE; search_path scoped)
-- Operator TODO (out of band):
--   ALTER ROLE iceberg_catalog WITH LOGIN PASSWORD '<secret>';
--   set LAKEHOUSE_CATALOG_URI on ml-runner to that role's DSN.
-- ═══════════════════════════════════════════════════════════════════
