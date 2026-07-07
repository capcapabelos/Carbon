-- 20261242_datasets_tier_nullable.sql
-- ═══════════════════════════════════════════════════════════════════
-- Medallion — reconciliación: el dataset INGERIDO es NORMAL (untiered),
-- no bronze. El tier solo aparece cuando el usuario opta la tabla al
-- medallion (renombrándola bronze_/silver_/gold_ vía SQL).
--
-- 20261241 puso `tier NOT NULL DEFAULT 'bronze'` (todo ingerido = bronze).
-- Corrige el modelo:
--   · tier pasa a NULLABLE (NULL = normal/untiered).
--   · se quita el DEFAULT (nuevas filas nacen NULL = normal).
--   · el backfill 'bronze' vuelve a NULL — nada se ha tier-ado a propósito
--     todavía, así que todas esas filas son ruido del backfill anterior.
--
-- El CHECK `tier IN ('bronze','silver','gold')` de 20261241 se mantiene:
-- NULL pasa el CHECK (NULL IN (...) es unknown, no viola). El índice
-- (workspace_id, tier) también sigue válido.
--
-- SSOT del tipo: lib/datasets/tier.ts (tierOrNull, tierFromName).
-- Doc: docs/architecture/medallion-tiers.md.
-- Idempotente. Rollback: re-aplicar el DEFAULT 'bronze' + NOT NULL de 20261241.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets ALTER COLUMN tier DROP DEFAULT;
ALTER TABLE public.datasets ALTER COLUMN tier DROP NOT NULL;

-- Revertir el backfill: lo ingerido vuelve a normal (untiered).
UPDATE public.datasets SET tier = NULL WHERE tier = 'bronze';

NOTIFY pgrst, 'reload schema';
