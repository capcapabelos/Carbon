-- ═══════════════════════════════════════════════════════════════════
-- 20260515_action_type_versions.sql
--
-- Fase 1 — Versionado inmutable de action_types.
--
-- Cada vez que la "execution-affecting config" de un action_type
-- cambia, se inserta una nueva fila aquí con un snapshot completo y
-- monotónico (version_number += 1). Las ejecuciones se atan a una
-- versión concreta (FK en action_type_executions), garantizando que:
--
--   · Ediciones en la UI nunca corrompen ejecuciones en vuelo.
--   · Tier-3 jobs que esperan en cola usan la versión que existía al
--     enqueueearlos, no la mutada durante la espera.
--   · Idempotency keys de Fase 2 son deterministas porque incluyen
--     action_type_version_id.
--   · Re-ejecutar una run histórica reproduce EXACTAMENTE la config
--     que corrió esa run.
--
-- Decisiones de diseño aprobadas
-- ──────────────────────────────
-- 1) Granularidad: sólo bump si el HASH canónico de la subconfiguración
--    "execution-affecting" cambia. Ediciones cosméticas (name, icon,
--    color, description) NO bumpean versión. Implementado como hash
--    SHA-256 determinístico sobre un jsonb canónico.
--
-- 2) Storage: tabla separada con snapshot completo de `config` y
--    `submission`. PK inmutable (action_type_id, version_number).
--
-- 3) Delete semantics: CASCADE desde action_types. Una action_type
--    borrada arrastra su histórico de versiones; las ejecuciones
--    históricas quedan con version_id = NULL (SET NULL en FK entrante)
--    pero conservan todo lo demás + traza en action_type_events.
--
-- 4) Submission incluido en el snapshot: permisos de ejecución son
--    parte del contrato; cambiarlos = nueva versión (requisito Fase 4).
--
-- 5) Workspace-scoped RLS idéntico al patrón de action_types.
--
-- Rollback
--   DROP TABLE IF EXISTS public.action_type_versions CASCADE;
--   DROP FUNCTION IF EXISTS public.compute_action_type_config_hash(jsonb, jsonb);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Extensión pgcrypto (digest). Supabase la expone en el schema
-- `extensions` (no en `public`), así que la función de hash debajo
-- lo incluye en su search_path explícito. Idempotente.
-- ──────────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ──────────────────────────────────────────────────────────────────
-- Función canónica de hash
-- ──────────────────────────────────────────────────────────────────
-- Entrada: (config jsonb, submission jsonb)
-- Salida:  hash SHA-256 hex (64 chars) sobre un jsonb CANÓNICO con
--          ÚNICAMENTE los campos execution-affecting.
--
-- Por qué estos campos:
--   · service / resource / operation  → qué servicio ejecuta qué
--   · sourceNodeName                  → lookup de credenciales
--   · templateVersion                 → comportamiento del template
--   · persistToOntology               → side effect principal
--   · executionMode                   → override de tier
--   · mapping                         → contrato de inputs/outputs
--   · submission                      → quién puede ejecutar
--
-- Campos EXCLUIDOS (cosméticos, no afectan ejecución):
--   name, description, icon, color, status, metadata, project_id
--
-- IMMUTABLE porque el output depende sólo de los inputs.
-- jsonb_build_object construye un objeto con keys ordenadas
-- alfabéticamente en la representación binaria jsonb, así que el
-- ::text serialization es determinista.
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.compute_action_type_config_hash(
  cfg jsonb,
  sub jsonb
)
RETURNS text
LANGUAGE sql
IMMUTABLE
-- `extensions` en el search_path resuelve `digest()` (pgcrypto vive ahí
-- en Supabase). `public` + `pg_catalog` cubren el resto. Orden importa.
SET search_path = public, extensions, pg_catalog
AS $$
  SELECT encode(
    extensions.digest(
      jsonb_build_object(
        'service',           COALESCE(cfg->>'service', ''),
        'resource',          COALESCE(cfg->>'resource', ''),
        'operation',         COALESCE(cfg->>'operation', ''),
        'sourceNodeName',    COALESCE(cfg->>'sourceNodeName', ''),
        'templateVersion',   cfg->'templateVersion',
        'persistToOntology', cfg->'persistToOntology',
        'executionMode',     COALESCE(cfg->>'executionMode', ''),
        'mapping',           COALESCE(cfg->'mapping', '{}'::jsonb),
        'submission',        COALESCE(sub, '{}'::jsonb)
      )::text,
      'sha256'
    ),
    'hex'
  );
$$;

COMMENT ON FUNCTION public.compute_action_type_config_hash(jsonb, jsonb) IS
  'Hash canónico SHA-256 (hex, 64 chars) del subconjunto execution-affecting de config+submission. Determinístico e IMMUTABLE. Fase 1.';

-- ──────────────────────────────────────────────────────────────────
-- Tabla action_type_versions
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.action_type_versions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Lineage
  action_type_id        uuid NOT NULL REFERENCES public.action_types(id) ON DELETE CASCADE,
  workspace_id          uuid NOT NULL REFERENCES public.workspaces(id)   ON DELETE CASCADE,

  -- Identidad monotónica dentro del action_type
  version_number        integer NOT NULL,
  config_hash           text    NOT NULL,  -- output de compute_action_type_config_hash

  -- Snapshot inmutable (jsonb clonado al momento de la creación)
  config                jsonb NOT NULL,
  submission            jsonb NOT NULL,

  -- Denormalización de metadata clave del record al momento del snapshot
  -- (permite queries históricas sin reconstruir el record mutante)
  kind                  text NOT NULL,
  operation             text NOT NULL,
  target_object_type_id uuid,
  target_link_type_id   uuid,

  -- Actor
  created_by            text,
  created_at            timestamptz NOT NULL DEFAULT now(),

  -- Integridad
  CONSTRAINT action_type_versions_unique UNIQUE (action_type_id, version_number),
  CONSTRAINT action_type_versions_version_positive CHECK (version_number > 0),
  CONSTRAINT action_type_versions_hash_len CHECK (char_length(config_hash) = 64)
);

COMMENT ON TABLE public.action_type_versions IS
  'Snapshots inmutables de action_types. Una row por cada cambio de la config execution-affecting. Fase 1.';

-- ──────────────────────────────────────────────────────────────────
-- Índices
-- ──────────────────────────────────────────────────────────────────
-- Lookup dominante: "dame la versión N del action_type X"
-- → cubierto por el UNIQUE (action_type_id, version_number).

-- "Dame todas las versiones de este action_type en orden"
CREATE INDEX IF NOT EXISTS action_type_versions_parent_desc_idx
  ON public.action_type_versions (action_type_id, version_number DESC);

-- Búsqueda por hash (útil para detectar ediciones idénticas + dedup)
CREATE INDEX IF NOT EXISTS action_type_versions_hash_idx
  ON public.action_type_versions (action_type_id, config_hash);

-- Listados workspace-scoped por fecha
CREATE INDEX IF NOT EXISTS action_type_versions_workspace_created_idx
  ON public.action_type_versions (workspace_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────────
-- RLS (paradigma workspace-scoped, idéntico a action_types)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.action_type_versions ENABLE ROW LEVEL SECURITY;

-- SELECT: cualquier miembro del workspace
DROP POLICY IF EXISTS action_type_versions_select ON public.action_type_versions;
CREATE POLICY action_type_versions_select
  ON public.action_type_versions FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- INSERT: miembros escriben sólo en sus workspaces
DROP POLICY IF EXISTS action_type_versions_insert ON public.action_type_versions;
CREATE POLICY action_type_versions_insert
  ON public.action_type_versions FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- Sin UPDATE ni DELETE policy: snapshots son INMUTABLES por diseño.
-- Limpieza sólo por CASCADE desde action_types / workspaces.

COMMIT;
