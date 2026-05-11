-- 20260700_sdk_ontology_indexes.sql
--
-- Foundation index layer for the SDK ↔ ontology paradigm. The SDK
-- Python (companion a node.transforms) necesita poder hacer upsert de
-- objects y create de links a través de endpoints tipados con
-- semántica idempotente. Esta migración añade los indices únicos +
-- ajustes de schema mínimos sobre los que descansan los RPCs en
-- 20260701 y los handlers TS en /api/sdk/v1/{objects,links}/.
--
-- Cambios:
--   1. object_links gana `source_idempotency_key` (mirror de objects)
--   2. UNIQUE indexes que habilitan:
--        · Upsert atómico por (workspace, OT, primary_key) en active
--        · Replay idempotente por source_idempotency_key
--        · Anti-duplicación de edges (link_type, source, target)
--   3. Composite indexes para los access patterns típicos del SDK:
--        list-by-OT, traversal incoming/outgoing por objeto
--
-- Compatibilidad con online migration: cada CREATE INDEX es IF NOT
-- EXISTS, no hay table rewrites. Si datos pre-existentes violan la
-- unique, la migración falla con violation clara — el dev triagea
-- antes de re-correr.
--
-- Rollback:
--   DROP INDEX IF EXISTS public.objects_workspace_otype_pk_uniq;
--   DROP INDEX IF EXISTS public.objects_workspace_idempotency_uniq;
--   DROP INDEX IF EXISTS public.object_links_workspace_idempotency_uniq;
--   DROP INDEX IF EXISTS public.object_links_unique_triple;
--   DROP INDEX IF EXISTS public.objects_otype_status_name_idx;
--   DROP INDEX IF EXISTS public.object_links_source_object_idx;
--   DROP INDEX IF EXISTS public.object_links_target_object_idx;
--   ALTER TABLE public.object_links DROP COLUMN IF EXISTS source_idempotency_key;


-- ═══════════════════════════════════════════════════════════════════
-- 1. Schema addition: idempotency token en object_links
-- ═══════════════════════════════════════════════════════════════════
-- objects ya tiene source_idempotency_key. object_links no — y al ser
-- el SDK quien va a crear edges desde un kernel (donde reintentos por
-- timeout son la norma), necesitamos el token aquí también para que
-- replays de un mismo Create-Link no produzcan duplicados.

ALTER TABLE public.object_links
  ADD COLUMN IF NOT EXISTS source_idempotency_key text;

COMMENT ON COLUMN public.object_links.source_idempotency_key IS
  'SDK-supplied idempotency token. UNIQUE per workspace via partial '
  'index — replays return the existing link instead of duplicating.';


-- ═══════════════════════════════════════════════════════════════════
-- 2. Unique constraints (enforced as partial indexes)
-- ═══════════════════════════════════════════════════════════════════

-- 2.a · One active object per (workspace, object_type, primary_key)
--       El partial WHERE status='active' permite que un archive
--       (status='archived') no bloquee re-crear el mismo PK más
--       adelante — paridad con cómo el sync trata las DELETE rows
--       del dataset fuente.
CREATE UNIQUE INDEX IF NOT EXISTS objects_workspace_otype_pk_uniq
  ON public.objects (workspace_id, object_type_id, primary_key)
  WHERE status = 'active';

-- 2.b · Replay idempotente: si el SDK reintenta con el mismo key,
--       el RPC encuentra la escritura previa y la devuelve en vez
--       de crear un nuevo objeto.
CREATE UNIQUE INDEX IF NOT EXISTS objects_workspace_idempotency_uniq
  ON public.objects (workspace_id, source_idempotency_key)
  WHERE source_idempotency_key IS NOT NULL;

-- 2.c · Una sola edge por (link_type, source, target). Sin esto el
--       SDK puede producir duplicados bajo race (dos kernels racing
--       sobre el mismo link). El índice cubre también las queries de
--       "does this link already exist?" que el RPC hace pre-insert.
CREATE UNIQUE INDEX IF NOT EXISTS object_links_unique_triple
  ON public.object_links (link_type_id, source_object_id, target_object_id);

-- 2.d · Replay idempotente para object_links.
CREATE UNIQUE INDEX IF NOT EXISTS object_links_workspace_idempotency_uniq
  ON public.object_links (workspace_id, source_idempotency_key)
  WHERE source_idempotency_key IS NOT NULL;


-- ═══════════════════════════════════════════════════════════════════
-- 3. Composite indexes para access patterns del SDK
-- ═══════════════════════════════════════════════════════════════════

-- 3.a · List active objects por OT, ordered by name. El access
--       pattern típico de "GET /sdk/v1/objects?type=X" con cursor
--       (name, id). El partial en status='active' mantiene el
--       índice pequeño aunque la tabla acumule archivados.
CREATE INDEX IF NOT EXISTS objects_otype_status_name_idx
  ON public.objects (object_type_id, name, id)
  WHERE status = 'active';

-- 3.b · Outgoing traversal por objeto (qué links salen de aquí).
CREATE INDEX IF NOT EXISTS object_links_source_object_idx
  ON public.object_links (source_object_id, link_type_id);

-- 3.c · Incoming traversal por objeto (qué links entran aquí).
CREATE INDEX IF NOT EXISTS object_links_target_object_idx
  ON public.object_links (target_object_id, link_type_id);


NOTIFY pgrst, 'reload schema';
