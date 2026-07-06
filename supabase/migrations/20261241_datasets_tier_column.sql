-- 20261241_datasets_tier_column.sql
-- ═══════════════════════════════════════════════════════════════════
-- Medallion — TIER de calidad/madurez del dataset (bronze/silver/gold).
--
-- Segundo eje de clasificación, ORTOGONAL a WarehouseKind (forma). El
-- tier es ESTADO MUTABLE: la promoción bronze→silver→gold ES el cambio
-- de esta columna. A diferencia de `kind` (que se deriva de content_type
-- en lib/datasets/warehouse-kind.ts), el tier se persiste aquí.
--
--   bronze — crudo del origen; todo lo ingerido nace aquí (el DEFAULT).
--   silver — limpio, validado, conformado.
--   gold   — curado, listo para consumo (apps, ML, BI).
--
-- SSOT del tipo en TS: lib/datasets/tier.ts (DatasetTier + TIER_META).
-- Doc: docs/architecture/medallion-tiers.md.
--
-- NOT NULL con DEFAULT 'bronze' → backfill implícito: todas las filas
-- existentes quedan bronze (que es la verdad — nada se ha promocionado
-- todavía). Índice por (workspace_id, tier) para el filtrado por capa
-- que harán los pickers de cada servicio (F3). Idempotente.
-- Rollback: ALTER TABLE public.datasets DROP COLUMN IF EXISTS tier;
--           DROP INDEX IF EXISTS public.idx_datasets_tier;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS tier text NOT NULL DEFAULT 'bronze'
  CHECK (tier IN ('bronze', 'silver', 'gold'));

CREATE INDEX IF NOT EXISTS idx_datasets_tier
  ON public.datasets (workspace_id, tier);

NOTIFY pgrst, 'reload schema';
