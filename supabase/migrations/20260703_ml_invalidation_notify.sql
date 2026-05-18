-- ═══════════════════════════════════════════════════════════════════
-- 20260703_ml_invalidation_notify.sql
--
-- M4 Serving Wire-up — two concerns in one migration:
--
-- (A) Permission grants for ml_runner_reader
--     The runner now needs to read registry tables directly so the
--     Python AliasResolver can execute its JOIN query without going
--     through the Node bridge. ml_runner_reader already holds BYPASSRLS
--     and SELECT on the data plane; this adds the same minimal privilege
--     for the registry read path.
--
-- (B) Real-time cache invalidation via pg_notify
--     Two triggers emit lightweight notifications on mutation events
--     the Python CacheInvalidator is LISTEN-ing on:
--
--       ml_alias_changed     — emitted on INSERT/UPDATE in ml_model_aliases
--                              payload: "<workspace_id>:<model_id>:<alias>"
--
--       ml_version_archived  — emitted on UPDATE in ml_model_versions
--                              when stage transitions TO 'archived'
--                              payload: "<workspace_id>:<version_id>"
--
--     Each payload is prefixed with the workspace_id of the affected
--     model so consumers can filter or log per-tenant. The runner
--     reacts by evicting the relevant LRU cache entries, guaranteeing
--     that the next request resolves the latest state from the database
--     rather than serving a stale in-memory alias mapping.
--
-- Prerequisites:
--   - 20260607_ml_model_registry.sql  (ml_registered_models, ml_model_aliases,
--                                       ml_model_versions)
--   - 20260610_ml_snapshot_lifecycle.sql (ml_runner_reader role)
--
-- Rollback:
--   DROP TRIGGER IF EXISTS ml_alias_notify_trg      ON public.ml_model_aliases;
--   DROP TRIGGER IF EXISTS ml_version_archived_notify_trg ON public.ml_model_versions;
--   DROP FUNCTION IF EXISTS public.ml_alias_notify_fn();
--   DROP FUNCTION IF EXISTS public.ml_version_archived_notify_fn();
--   REVOKE SELECT ON public.ml_registered_models FROM ml_runner_reader;
--   REVOKE SELECT ON public.ml_model_versions    FROM ml_runner_reader;
--   REVOKE SELECT ON public.ml_model_aliases     FROM ml_runner_reader;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- A. Grant ml_runner_reader SELECT on registry tables
-- ──────────────────────────────────────────────────────────────────
-- The Python AliasResolver executes this JOIN at cache-miss time:
--
--   SELECT v.id, v.version, v.artifact_uri, v.artifact_hash,
--          v.signature, r.config->>'algorithm'
--   FROM   ml_registered_models m
--   JOIN   ml_model_aliases     a ON a.model_id = m.id
--   JOIN   ml_model_versions    v ON v.id        = a.version_id
--   LEFT JOIN ml_training_runs  r ON r.id        = v.run_id
--   WHERE  m.workspace_id = $1 AND m.name = $2 AND a.alias = $3
--
-- ml_training_runs was already GRANTed in 20260610.  We only need
-- the three registry tables here.

GRANT SELECT ON public.ml_registered_models TO ml_runner_reader;
GRANT SELECT ON public.ml_model_versions    TO ml_runner_reader;
GRANT SELECT ON public.ml_model_aliases     TO ml_runner_reader;


-- ──────────────────────────────────────────────────────────────────
-- B1. Trigger function: alias change notification
-- ──────────────────────────────────────────────────────────────────
-- Fires AFTER INSERT OR UPDATE on ml_model_aliases.
--
-- Payload format: "<workspace_id>:<model_id>:<alias>"
-- Example:        "wks_abc:3fa85f64-5717-…:production"
--
-- Workspace prefix lets the Python invalidator filter or log
-- per-tenant. The model_id alone is structurally unique, but
-- emitting the workspace makes the channel safe-by-default for any
-- future consumer that gets sharded per-tenant.
--
-- The Python invalidator splits on ':' with maxsplit=2 to extract
-- all three fields.
--
-- SECURITY DEFINER is intentionally avoided: the trigger runs as the
-- session user (authenticated / service_role) who already has rights
-- on the table, and we don't need elevated permissions to call
-- pg_notify.

CREATE OR REPLACE FUNCTION public.ml_alias_notify_fn()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ws_id uuid;
BEGIN
  -- Resolve the model's workspace so listeners can scope by tenant.
  SELECT workspace_id INTO ws_id
  FROM   public.ml_registered_models
  WHERE  id = NEW.model_id;

  -- Defensive: if the model row vanished in the same transaction
  -- (deletion cascade), drop the notify rather than emit a malformed
  -- payload.
  IF ws_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- NEW is always the post-mutation row for AFTER INSERT/UPDATE.
  PERFORM pg_notify(
    'ml_alias_changed',
    ws_id::text || ':' || NEW.model_id::text || ':' || NEW.alias
  );
  RETURN NULL;  -- return value ignored for AFTER triggers
END;
$$;

-- Drop-and-recreate pattern (idempotent):
DROP TRIGGER IF EXISTS ml_alias_notify_trg ON public.ml_model_aliases;

CREATE TRIGGER ml_alias_notify_trg
AFTER INSERT OR UPDATE ON public.ml_model_aliases
FOR EACH ROW
EXECUTE FUNCTION public.ml_alias_notify_fn();


-- ──────────────────────────────────────────────────────────────────
-- B2. Trigger function: version archived notification
-- ──────────────────────────────────────────────────────────────────
-- Fires AFTER UPDATE on ml_model_versions, but ONLY when the stage
-- column transitions into 'archived'.  Re-archiving an already-archived
-- version does NOT re-emit (OLD.stage IS DISTINCT FROM NEW.stage guard).
--
-- Payload: "<workspace_id>:<version_id>" — workspace prefix mirrors
-- the alias channel so listeners can filter by tenant without a
-- second round-trip.
--
-- The Python invalidator uses this to evict the ModelCache entry so
-- an archived model is never served again, even if its binary is still
-- warm on disk.  The on-disk file is unlinked at eviction time by the
-- existing ModelCache._safe_unlink() path.

CREATE OR REPLACE FUNCTION public.ml_version_archived_notify_fn()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  ws_id uuid;
BEGIN
  IF NEW.stage = 'archived'
     AND OLD.stage IS DISTINCT FROM 'archived' THEN
    SELECT workspace_id INTO ws_id
    FROM   public.ml_registered_models
    WHERE  id = NEW.model_id;

    IF ws_id IS NULL THEN
      RETURN NULL;
    END IF;

    PERFORM pg_notify(
      'ml_version_archived',
      ws_id::text || ':' || NEW.id::text
    );
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ml_version_archived_notify_trg ON public.ml_model_versions;

CREATE TRIGGER ml_version_archived_notify_trg
AFTER UPDATE ON public.ml_model_versions
FOR EACH ROW
EXECUTE FUNCTION public.ml_version_archived_notify_fn();


-- ──────────────────────────────────────────────────────────────────
-- C. PostgREST schema cache nudge
-- ──────────────────────────────────────────────────────────────────
-- Not strictly required for triggers, but ensures any schema-level
-- changes picked up by PostgREST are reflected immediately.
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + GRANT SELECT on ml_registered_models, ml_model_versions,
--   ml_model_aliases to ml_runner_reader.
-- + ml_alias_notify_fn() / ml_alias_notify_trg:
--   AFTER INSERT OR UPDATE on ml_model_aliases → pg_notify('ml_alias_changed').
-- + ml_version_archived_notify_fn() / ml_version_archived_notify_trg:
--   AFTER UPDATE on ml_model_versions, stage→'archived' only
--   → pg_notify('ml_version_archived').
-- Idempotent: CREATE OR REPLACE + DROP TRIGGER IF EXISTS.
-- Rollback: see header comment.
-- ═══════════════════════════════════════════════════════════════════
