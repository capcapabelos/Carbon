-- ═══════════════════════════════════════════════════════════════════
-- 20260521_objects_source_idempotency_key.sql
--
-- Fase 2 — Atar cada row sincronizado a la ontología con el
-- idempotency_key de la ejecución que lo escribió.
--
-- Propósitos
-- ──────────
-- 1. Diagnóstico: "qué ejecución escribió este row?" — query O(1).
-- 2. Futura optimización: skip re-upsert si el existing row tiene el
--    mismo source_idempotency_key que el batch entrante (eliminación
--    silenciosa de trabajo duplicado a nivel OT).
-- 3. Auditoría inmutable: el key viaja con los datos, no sólo con
--    los metadatos de la ejecución.
--
-- Nota Fase 2
-- ───────────
-- Sólo ESCRIBIMOS el campo en esta fase (ot-sync.ts lo rellenará en
-- Sub-fase 2.5). La lectura-para-decidir-skip queda para una fase
-- posterior — primero validamos volumen y patrones antes de añadir
-- lógica de corto-circuito.
--
-- Rollback
--   ALTER TABLE public.objects
--     DROP COLUMN IF EXISTS source_idempotency_key;
--   DROP INDEX IF EXISTS objects_source_idempotency_key_idx;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.objects
  ADD COLUMN IF NOT EXISTS source_idempotency_key text;

-- Integridad de shape: hex de 64 chars o NULL. Blinda inserts
-- directos que salten la SQL function server-side.
ALTER TABLE public.objects
  DROP CONSTRAINT IF EXISTS objects_source_idempotency_key_len;
ALTER TABLE public.objects
  ADD  CONSTRAINT objects_source_idempotency_key_len
       CHECK (source_idempotency_key IS NULL OR char_length(source_idempotency_key) = 64);

-- Índice parcial — la mayoría de rows existentes tendrán NULL (pre-Fase 2)
-- y no queremos inflar el índice por ellos. Sólo los rows escritos bajo
-- régimen idempotente participan.
CREATE INDEX IF NOT EXISTS objects_source_idempotency_key_idx
  ON public.objects (source_idempotency_key)
  WHERE source_idempotency_key IS NOT NULL;

COMMENT ON COLUMN public.objects.source_idempotency_key IS
  'Idempotency key SHA-256 (64 hex) de la ejecución que escribió este row. Null = pre-Fase 2 o escrito fuera del régimen idempotente. Fase 2.';

COMMIT;