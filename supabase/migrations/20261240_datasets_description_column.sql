-- 20261240_datasets_description_column.sql
-- ═══════════════════════════════════════════════════════════════════
-- Warehouse — descripción editable por el usuario para cualquier item
-- (dataset / volume / unstructured dataset; todos viven en `datasets`).
--
-- catalogs.comment y schemas.comment ya existen (20261231); a `datasets`
-- le faltaba el equivalente a nivel item. El árbol del Warehouse
-- (WarehouseTab.tsx) reemplaza el placeholder hardcodeado "Sin
-- descripción." por un input editable en los 3 niveles (Catalog/Schema/
-- Item) — este `description` es el que persiste el nivel Item.
--
-- Nullable, sin backfill. Idempotente.
-- Rollback: ALTER TABLE public.datasets DROP COLUMN IF EXISTS description;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS description text;

NOTIFY pgrst, 'reload schema';
