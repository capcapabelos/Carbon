-- Add 'promoted' to the object_types lifecycle states.
--
-- 'Promoted' sits above Active: a stable object type whose adoption the org
-- actively encourages (Foundry parity). Like Active, a Promoted object type
-- must be deprecated before it can be permanently deleted (enforced in the UI).
--
-- Superset of the previous constraint, so no existing row is invalidated.

ALTER TABLE object_types DROP CONSTRAINT IF EXISTS object_types_status_check;

ALTER TABLE object_types
  ADD CONSTRAINT object_types_status_check
  CHECK (status IN ('promoted', 'active', 'draft', 'experimental', 'example', 'deprecated', 'archived'));
