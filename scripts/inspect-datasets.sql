-- Read-only introspection of the `datasets` table for Phase 5 (UNIQUE coordinate).
-- Run in the Supabase SQL Editor (or psql). Touches nothing.

-- 1) Columns (confirm workspace_id / schema_id / name / status shape).
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'datasets'
order by ordinal_position;

-- 2) Existing indexes (is there ALREADY a UNIQUE on datasets?).
select indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename = 'datasets';

-- 3) Existing constraints (PK / UNIQUE / FK / CHECK) with full definitions.
select conname, contype, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.datasets'::regclass
order by contype;

-- 4) Coordinate collisions that would block a UNIQUE(workspace_id, schema_id, name).
--    Cross-check against the JS script's counts.
select workspace_id, schema_id, name, count(*) as rows
from public.datasets
where schema_id is not null and workspace_id is not null
group by workspace_id, schema_id, name
having count(*) > 1
order by count(*) desc
limit 50;
