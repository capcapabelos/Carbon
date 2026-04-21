-- ═══════════════════════════════════════════════════════════════════
-- 20260522_action_types_submission_enrichment.sql
--
-- Fase 4.3.1 — Enriquecer el schema de `submission` para pasar de
-- "decorativo" a "enforced + extensible".
--
-- Cambios:
--   1. Extiende el shape JSONB:
--        - `conditions[]`    (expresiones RLS-style, eval diferido a Fase 4.5+)
--        - `requireApproval` (stub para approval flows, Fase post-4)
--   2. Cambia el DEFAULT del column a `mode='roles', roles=[]`
--        → "admin-only" efectivo (admins bypass siempre vía guard).
--        Compliance-first: nadie ejecuta action_types no configurados
--        salvo workspace admins/owners.
--   3. Backfill aditivo NO destructivo: solo añade los campos nuevos
--        a filas existentes; preserva el `mode` original (no flippea
--        intención declarada del usuario).
--   4. CHECK constraints validan el shape en ambas tablas
--        (`action_types` + `action_type_versions`).
--
-- Rompe retrocompat: solo para action_types creados POST-migración
-- sin pasar `submission` explícito (caso raro — wizard siempre lo pasa).
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Nuevo DEFAULT (admin-only efectivo) ────────────────────────
ALTER TABLE public.action_types
  ALTER COLUMN submission SET DEFAULT
  '{"mode":"roles","roles":[],"userIds":[],"conditions":[],"requireApproval":false}'::jsonb;

-- ─── 2. Backfill aditivo (action_types) ────────────────────────────
UPDATE public.action_types
SET submission = submission
  || jsonb_build_object(
       'conditions',      COALESCE(submission->'conditions',      '[]'::jsonb),
       'requireApproval', COALESCE(submission->'requireApproval', 'false'::jsonb)
     )
WHERE NOT (submission ? 'conditions')
   OR NOT (submission ? 'requireApproval');

-- ─── 3. Backfill aditivo (action_type_versions snapshots) ──────────
UPDATE public.action_type_versions
SET submission = submission
  || jsonb_build_object(
       'conditions',      COALESCE(submission->'conditions',      '[]'::jsonb),
       'requireApproval', COALESCE(submission->'requireApproval', 'false'::jsonb)
     )
WHERE NOT (submission ? 'conditions')
   OR NOT (submission ? 'requireApproval');

-- ─── 4. CHECK constraints — shape canónico ─────────────────────────
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_submission_shape_chk;

ALTER TABLE public.action_types
  ADD CONSTRAINT action_types_submission_shape_chk
  CHECK (
    jsonb_typeof(submission) = 'object'
    AND submission ? 'mode'
    AND (submission->>'mode') IN ('organization', 'roles', 'users')
    AND jsonb_typeof(submission->'roles')           = 'array'
    AND jsonb_typeof(submission->'userIds')         = 'array'
    AND jsonb_typeof(submission->'conditions')      = 'array'
    AND jsonb_typeof(submission->'requireApproval') = 'boolean'
  );

ALTER TABLE public.action_type_versions
  DROP CONSTRAINT IF EXISTS action_type_versions_submission_shape_chk;

ALTER TABLE public.action_type_versions
  ADD CONSTRAINT action_type_versions_submission_shape_chk
  CHECK (
    jsonb_typeof(submission) = 'object'
    AND submission ? 'mode'
    AND (submission->>'mode') IN ('organization', 'roles', 'users')
    AND jsonb_typeof(submission->'roles')           = 'array'
    AND jsonb_typeof(submission->'userIds')         = 'array'
    AND jsonb_typeof(submission->'conditions')      = 'array'
    AND jsonb_typeof(submission->'requireApproval') = 'boolean'
  );

COMMENT ON COLUMN public.action_types.submission IS
  'Submission config (Fase 4): {mode: organization|roles|users, roles[], userIds[], conditions[], requireApproval}. Enforced at execution time by lib/auth/action-type-guard.ts.';
