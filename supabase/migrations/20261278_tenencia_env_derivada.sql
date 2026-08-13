-- ═══════════════════════════════════════════════════════════════════
-- 20261278 · D·5·b · EL ENTORNO PASA A SER UNA COLUMNA, Y LAS DERIVADAS SE VAN
--
-- Approach: docs/architecture/tenencia-derivada-approach.md §5·1 (decisión B)
--
-- ── QUÉ HACE, Y POR QUÉ EN ESTE ORDEN ──────────────────────────────
--   ① AÑADE `env` — el entorno del inquilino, que hasta hoy sólo existía
--      INCRUSTADO dentro de `warehouse_name` y `key_prefix`;
--   ② lo RELLENA leyéndolo de `warehouse_name`;
--   ③ comprueba que las dos codificaciones dicen lo mismo (si no, aborta);
--   ④ SUELTA `warehouse_name` y `key_prefix`, que dejan de ser fuente de nada.
--
-- ── ⭐ POR QUÉ `env` SE ALMACENA Y LAS OTRAS DOS NO ─────────────────
-- La convención de nombres de recurso dice dos cosas a la vez: el entorno **sí**
-- va en el nombre, pero **un nombre sólo debe llevar propiedades INMUTABLES**.
-- Para un prefijo con bytes dentro el entorno ES inmutable —no se cambia, se
-- MUDA—, así que es un dato del inquilino y no algo que cada proceso recalcule.
--
-- Las otras dos, en cambio, **no llevan información propia**: son función pura de
-- `(workspace_id, env)`. Guardarlas era lo que permitía que se contradijeran, y
-- pasó: el 2026-08-13 cuatro filas decían `carbon-prod-w-…` y `test/w_…` a la vez.
-- Ahora las compone `lib/storage/tenant-coordinates.ts`, único sitio, con su
-- trinquete (`npm run check:tenencia-derivada`).
--
-- ── ⛔ NO SE APLICA ANTES QUE EL CÓDIGO ────────────────────────────
-- `loadTenantWarehouse` SELECCIONA las dos columnas por nombre. Soltarlas con la
-- versión anterior desplegada rompe la ingesta y el SQL Editor en el acto. Esta
-- migración viaja CON su despliegue, no antes.
--
-- ── ⚠️ SIN DEFAULT EN `env`, A PROPÓSITO ───────────────────────────
-- Un `DEFAULT 'prod'` habría dejado pasar altas que no declaran su entorno — que
-- es exactamente el fallo silencioso que este trabajo cierra. Una fila sin entorno
-- declarado debe fallar RUIDOSA. El código lo pasa explícitamente al crear.
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ① la columna
ALTER TABLE public.tenant_warehouses
  ADD COLUMN IF NOT EXISTS env text;

-- ② el relleno, desde el nombre (que es donde el token vivía)
UPDATE public.tenant_warehouses
   SET env = substring(warehouse_name from '^carbon-([a-z][a-z0-9]*)-w-')
 WHERE env IS NULL
   AND warehouse_name IS NOT NULL;

-- ③ ⭐ LAS COMPROBACIONES, ANTES DE SOLTAR NADA.
--
-- Se verifica que las DOS codificaciones coinciden. Si discreparan, el `env` que
-- acabamos de escribir sería una elección disfrazada de migración — y cuál de las
-- dos tiene razón no lo decide un UPDATE: lo decide mirar dónde están los bytes
-- (eso fue D·3). Por eso aquí se aborta en vez de elegir.
DO $$
DECLARE
  v_sin_env  int;
  v_discrepa int;
  v_mal      int;
BEGIN
  SELECT count(*) INTO v_sin_env
    FROM public.tenant_warehouses
   WHERE env IS NULL AND warehouse_name IS NOT NULL;
  IF v_sin_env > 0 THEN
    RAISE EXCEPTION 'auto-verificación: % filas con warehouse_name y sin env legible', v_sin_env;
  END IF;

  SELECT count(*) INTO v_discrepa
    FROM public.tenant_warehouses
   WHERE key_prefix IS NOT NULL
     AND env IS DISTINCT FROM substring(key_prefix from '^([a-z][a-z0-9]*)/w_');
  IF v_discrepa > 0 THEN
    RAISE EXCEPTION
      'auto-verificación: % filas donde warehouse_name y key_prefix declaran entornos DISTINTOS. '
      'Correr D·3 (scripts/storage/d3-donde-estan-los-bytes.ts) y D·4 antes de esta migración.',
      v_discrepa;
  END IF;

  SELECT count(*) INTO v_mal
    FROM public.tenant_warehouses
   WHERE env IS NOT NULL AND env !~ '^[a-z][a-z0-9]*$';
  IF v_mal > 0 THEN
    RAISE EXCEPTION 'auto-verificación: % filas con un token de entorno inválido', v_mal;
  END IF;
END $$;

ALTER TABLE public.tenant_warehouses
  ADD CONSTRAINT tenant_warehouses_env_forma
  CHECK (env IS NULL OR env ~ '^[a-z][a-z0-9]*$');

COMMENT ON COLUMN public.tenant_warehouses.env IS
  'El entorno del inquilino. INMUTABLE: cambiarlo no es un UPDATE, es mudar los '
  'bytes. Es la ÚNICA parte de la coordenada que se almacena — el nombre del '
  'warehouse, el prefijo del bucket, el prefijo de la cara y el namespace opaco '
  'se DERIVAN de (workspace_id, env) en lib/storage/tenant-coordinates.ts.';

-- ④ y se van las derivadas. El UNIQUE de `key_prefix` cae con ella: su unicidad
--    la garantiza ahora la PK de `workspace_id`, porque el prefijo es función de
--    ella (dos inquilinos distintos no pueden derivar el mismo prefijo).
ALTER TABLE public.tenant_warehouses DROP COLUMN IF EXISTS warehouse_name;
ALTER TABLE public.tenant_warehouses DROP COLUMN IF EXISTS key_prefix;

-- ── auto-verificación final ───────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='tenant_warehouses'
       AND column_name IN ('warehouse_name','key_prefix')
  ) THEN
    RAISE EXCEPTION 'auto-verificación: alguna columna derivada sigue en pie';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='tenant_warehouses' AND column_name='env'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta la columna env';
  END IF;
END $$;

COMMIT;
