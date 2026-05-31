-- ═══════════════════════════════════════════════════════════════════
-- 20261113_ml_model_created_from.sql
--
-- Records the CREATION SURFACE of a registered model so the notebook ML
-- side-panel (components/workspace/tabs/jupyter/side-panel/MLPanel.tsx)
-- shows ONLY models the user created/imported through its own "Add"
-- menu, and hides models that materialized elsewhere (Training Studio
-- runs, SDK publish, promoted project artifacts). Before this, every
-- workspace model showed in the notebook panel, which made the panel's
-- "Import existing model" action meaningless.
--
-- Binary origin:
--   'notebook' — set explicitly by POST /api/ml/models, which is the
--                notebook panel's create/import entry point (Studio uses
--                /api/projects; the SDK uses /api/sdk/...; neither hits
--                this route).
--   'studio'   — the default for every other creator (training-run
--                registration, createModelIfNotExists on SDK publish,
--                etc.), none of which sets the column.
-- The notebook panel filters created_from='notebook'; Studio's
-- MLClassicTab keeps listing all workspace models unchanged.
--
-- NOT NULL DEFAULT 'studio' is a metadata-only add (PG11+, no table
-- rewrite). Legacy rows become 'studio' — intentional: their true origin
-- is unknowable and the defect being fixed is "Studio models leaking
-- into the notebook panel". No backfill.
--
-- Rollback:
--   ALTER TABLE public.ml_registered_models DROP COLUMN IF EXISTS created_from;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.ml_registered_models
  ADD COLUMN IF NOT EXISTS created_from text NOT NULL DEFAULT 'studio'
    CHECK (created_from IN ('notebook', 'studio'));
