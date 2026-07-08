-- ═══════════════════════════════════════════════════════════════════
-- 20261244_warehouse_favorites.sql
--
-- Warehouse — favoritos oficiales (catalog/schema/dataset), pestaña propia
-- del árbol. Sustituye el paradigma de favoritos client-only en
-- localStorage de Project & Files / Object Explorer (objectFavorites.ts,
-- key 'oe_object_favorites') — esos son ontológicos y ya no aplican al
-- Warehouse; esta tabla es la fuente de verdad server-side.
--
-- Polimórfico por (resource_type, resource_id): un favorito puede apuntar
-- a public.catalogs.id, public.schemas.id o public.datasets.id según
-- resource_type — no hay un solo FK posible con 3 tablas destino distintas,
-- así que resource_id es un uuid "suelto" validado a nivel de aplicación
-- (mismo patrón que otras tablas polimórficas del repo).
--
-- Privacidad: PER-USER-PER-WORKSPACE, igual que user_recents (20260501/02)
-- y twin_view_config (20260422) — cada miembro ve solo SUS propios
-- favoritos; ni siquiera el owner del workspace ve los de otro miembro.
-- Los favoritos son preferencia personal, no contenido compartido.
--
-- Idempotente (IF [NOT] EXISTS / DROP POLICY IF EXISTS). BEGIN/COMMIT.
--
-- Rollback:
--   DROP POLICY IF EXISTS "warehouse_favorites_workspace" ON public.warehouse_favorites;
--   DROP TABLE IF EXISTS public.warehouse_favorites;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.warehouse_favorites (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id        text        NOT NULL,

  resource_type  text        NOT NULL CHECK (resource_type IN ('catalog', 'schema', 'dataset')),
  resource_id    uuid        NOT NULL,

  created_at     timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, user_id, resource_type, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_warehouse_favorites_user
  ON public.warehouse_favorites(workspace_id, user_id, created_at DESC);

-- ──────────────────────────────────────────────────────────────────
-- RLS — composite: workspace membership AND own user_id (mirrors
-- user_recents / 20260502_workspaces_user_recents_rls.sql).
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.warehouse_favorites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "warehouse_favorites_workspace" ON public.warehouse_favorites;
CREATE POLICY "warehouse_favorites_workspace" ON public.warehouse_favorites
  FOR ALL TO authenticated
  USING (
    workspace_id IN (SELECT user_workspace_ids())
    AND user_id   = (SELECT auth.jwt() ->> 'sub')
  )
  WITH CHECK (
    workspace_id IN (SELECT user_workspace_ids())
    AND user_id   = (SELECT auth.jwt() ->> 'sub')
  );

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- warehouse_favorites schema:
--   id             uuid PK
--   workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE
--   user_id        text NOT NULL (Clerk sub)
--   resource_type  text NOT NULL CHECK IN ('catalog','schema','dataset')
--   resource_id    uuid NOT NULL (points at catalogs.id / schemas.id / datasets.id)
--   created_at     timestamptz
--
-- Unique:  (workspace_id, user_id, resource_type, resource_id)
-- Index:   (workspace_id, user_id, created_at DESC)  — feeds the Warehouse
--          "Favorites" tab, most-recently-favorited first.
--
-- Next (code, not in this migration):
--   · POST   /api/dataspace/favorites   { resourceType, resourceId } → toggle/insert
--   · DELETE /api/dataspace/favorites/[id]
--   · GET    /api/dataspace/favorites   → list, joined against catalogs/
--     schemas/datasets per resource_type to resolve display name/path
--     (row may be orphaned if the underlying resource was deleted — filter
--     those out or show a "missing" state, caller's choice)
--   · WarehouseTab: wire the context-menu "Add to favorites" action
--     (currently `disabled, badge: 'Soon'` in WarehouseTab.tsx) once the
--     route exists, and add the "Favorites" section to the tree (same
--     level as "Shares received").
-- ═══════════════════════════════════════════════════════════════════
