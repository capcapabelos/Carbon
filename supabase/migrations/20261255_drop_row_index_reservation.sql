-- 20261255 · P·3 — soltar la RESERVA DE RANGOS del manifiesto de fan-out.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §P·3.
--
-- `lakehouse_sync_partitions.row_index_base` / `row_index_end` (migración 20260643)
-- existen para UNA sola cosa: el protocolo distribuido que reservaba a cada partición
-- un rango disjunto de 2**40 valores de `__row_index`, para que el contador quedara
-- monótono entre escritores concurrentes. Eso no es una propiedad de Iceberg — es una
-- propiedad de Postgres (una secuencia) reimplementada a mano sobre un object store.
--
-- Lo que compraba era el PRUNING keyset por min/max de fichero. P·1 retiró el keyset
-- (la paginación es del RESULTADO: offset/orderBy anclado a snapshot), así que el
-- protocolo dejó de comprar nada.
--
-- Seguro por medición (2026-07-30): la tabla tiene **0 filas** — el fan-out no ha
-- corrido nunca (exige ≥1.000.000 de filas estimadas; el mayor dataset de la
-- plataforma tiene 112.650). No hay estado que preservar ni backfill que hacer.
--
-- El RESTO del manifiesto se queda: sync_run_id, partition_index, rangos del cursor,
-- paths, status y el bookkeeping de reintentos son la resumibilidad/observabilidad del
-- fan-out, que no tiene nada que ver con la identidad de fila.
--
-- NB `row_index_base` era NOT NULL: dejar de escribirla sin soltarla rompería el
-- insert del plan. Por eso este DDL acompaña al cambio de código, no espera a P·6.

ALTER TABLE public.lakehouse_sync_partitions
  DROP COLUMN IF EXISTS row_index_base,
  DROP COLUMN IF EXISTS row_index_end;

COMMENT ON TABLE public.lakehouse_sync_partitions IS
  'Manifiesto de staging del fan-out: una fila por partición de un full_sync '
  '(pending → staged → committed/failed). Best-effort — no es del plano de datos. '
  'P·3 le quitó row_index_base/row_index_end junto con la reserva de rangos.';
