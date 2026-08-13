-- ═══════════════════════════════════════════════════════════════════
-- 20261279 · D·5·b·bis · LAS DOS COLUMNAS VUELVEN — PERO GENERADAS
--
-- ── QUÉ PASÓ ───────────────────────────────────────────────────────
-- `20261278` soltó `warehouse_name` y `key_prefix`. La versión DESPLEGADA las
-- selecciona por nombre (`loadTenantWarehouse`), así que la cara empezó a
-- devolver 502 en toda operación gobernada:
--
--   "la cara no puede hablar con el catálogo: tenant_warehouses:
--    column tenant_warehouses.warehouse_name does not exist"
--
-- ⇒ Se contrajo el esquema ANTES de desplegar su código. El orden correcto es
-- expand → migrar el código → contract, y aquí se saltó el paso de en medio.
--
-- ── ⭐⭐ POR QUÉ VUELVEN GENERADAS, Y NO COMO ESTABAN ───────────────
-- Devolverlas como columnas normales restauraría el servicio **y el problema**:
-- dos copias de un hecho que se escriben por separado y acaban contradiciéndose
-- (el 2026-08-13, cuatro filas decían `carbon-prod-w-…` y `test/w_…` a la vez).
--
-- `GENERATED ALWAYS ... STORED` las hace **derivadas POR LA BASE DE DATOS**:
--   · el código viejo las lee y funciona, sin cambiar una línea;
--   · **nadie puede escribirlas** — Postgres rechaza el INSERT/UPDATE que lo
--     intente, así que la deriva deja de ser posible por construcción;
--   · y `env` sigue siendo la única fuente, que es lo que buscaba D·5·b.
--
-- ⇒ No es un rollback: es el mismo destino, alcanzado sin romper a quien todavía
-- no se ha enterado. Se sueltan de verdad cuando el despliegue lleve el código
-- que ya no las mira (`20261280`, con el release).
--
-- ⚠️ El UNIQUE de `key_prefix` NO vuelve: es innecesario. El prefijo es función
-- de `workspace_id`, que ya es la PK, así que dos inquilinos no pueden colisionar.
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.tenant_warehouses
  ADD COLUMN IF NOT EXISTS warehouse_name text
  GENERATED ALWAYS AS (
    CASE WHEN env IS NULL THEN NULL
         ELSE 'carbon-' || env || '-w-' || replace(workspace_id::text, '-', '')
    END
  ) STORED;

ALTER TABLE public.tenant_warehouses
  ADD COLUMN IF NOT EXISTS key_prefix text
  GENERATED ALWAYS AS (
    CASE WHEN env IS NULL THEN NULL
         ELSE env || '/w_' || replace(workspace_id::text, '-', '')
    END
  ) STORED;

COMMENT ON COLUMN public.tenant_warehouses.warehouse_name IS
  'DERIVADA de (workspace_id, env). GENERATED: no se puede escribir, así que no '
  'puede contradecir a env. Compatibilidad para el código anterior a D·5·b; se '
  'suelta con el despliegue que deje de leerla.';
COMMENT ON COLUMN public.tenant_warehouses.key_prefix IS
  'DERIVADA de (workspace_id, env). GENERATED: ver warehouse_name.';

-- ── auto-verificación ─────────────────────────────────────────────
DO $$
DECLARE v_mal int;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='tenant_warehouses'
       AND column_name='warehouse_name' AND is_generated='ALWAYS'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: warehouse_name no quedó GENERATED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='tenant_warehouses'
       AND column_name='key_prefix' AND is_generated='ALWAYS'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: key_prefix no quedó GENERATED';
  END IF;

  -- Y que lo generado coincida con lo que el derivador de TypeScript compone.
  SELECT count(*) INTO v_mal
    FROM public.tenant_warehouses
   WHERE env IS NOT NULL
     AND (warehouse_name <> 'carbon-' || env || '-w-' || replace(workspace_id::text,'-','')
       OR key_prefix     <> env || '/w_' || replace(workspace_id::text,'-',''));
  IF v_mal > 0 THEN
    RAISE EXCEPTION 'auto-verificación: % filas con la derivada mal generada', v_mal;
  END IF;
END $$;

COMMIT;
