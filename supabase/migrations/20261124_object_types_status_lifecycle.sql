-- Widen object_types.status to the Foundry-style lifecycle states.
--
-- The status control in ObjectTypeOverview now offers:
--   active · experimental · example · deprecated
-- The original check constraint only allowed ('active','draft','archived'),
-- so selecting experimental/example/deprecated raised
--   23514 object_types_status_check
-- on PUT /api/model.
--
-- The new set is a strict superset of the previous one (active/draft/archived
-- retained), and the only value present in existing rows is 'active', so the
-- recreate validates cleanly against current data.

ALTER TABLE object_types DROP CONSTRAINT IF EXISTS object_types_status_check;

ALTER TABLE object_types
  ADD CONSTRAINT object_types_status_check
  CHECK (status IN ('active', 'draft', 'experimental', 'example', 'deprecated', 'archived'));
