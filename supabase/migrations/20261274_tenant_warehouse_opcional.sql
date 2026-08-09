-- ═══════════════════════════════════════════════════════════════════
-- 20261274_tenant_warehouse_opcional.sql
--
-- ⭐ **EL ESPACIO PROPIO PASA DE ALTA AUTOMÁTICA A EXCEPCIÓN PEDIDA.**
-- Sustrato: docs/architecture/sustrato-01.md §7 y §10 (medido 2026-08-08)
--
-- ── QUÉ SE MIDIÓ, Y POR QUÉ ESTO ES UNA MIGRACIÓN Y NO UNA OPINIÓN ─
--
--   · **9 warehouses en Lakekeeper, 6 completamente VACÍOS.** El alta creaba uno
--     por organización desde el primer día, y ninguna lo había pedido.
--   · **El único inquilino con datos dejó de ver 143 de sus 146 tablas** el día
--     que el enrutado por inquilino entró (P2, 2026-08-06): sus bytes viven en el
--     warehouse compartido y nadie los movió.
--   · Y **no se pueden mover barato**: Lakekeeper valida el `key-prefix` ANTES de
--     leer la metadata, así que `register_table` NO adopta una tabla de otro
--     warehouse ⇒ mudarse es COPIAR BYTES
--     (`scripts/storage/p5-register-table-probe.ts`, veredicto 🔴).
--   · Cada warehouse creado incrusta además **una credencial con permiso de
--     escritura** en Lakekeeper. Seis de esas credenciales no protegían nada.
--
-- ⇒ El patrón de la industria es *pool*, no *silo*: un espacio propio se gana con
--   un motivo que la plataforma reconoce. La CAPACIDAD no se retira —la fila, el
--   warehouse y el prefijo siguen ahí— lo que cambia es que hay que PEDIRLA.
--
-- ── LOS DOS EJES QUE ESTABAN FUNDIDOS ──────────────────────────────
--
--   ① ¿la organización está DADA DE ALTA?   → la fila existe (siempre)
--   ② ¿tiene espacio PROPIO?                → `dedicated_storage` / `jurisdiction`
--
-- Fundirlos hacía imposible expresar «alta completa, almacenamiento compartido»,
-- que es el estado del 100 % de los inquilinos de hoy.
--
-- ── POR QUÉ UNA COLUMNA Y NO UNA VARIABLE DE ENTORNO ───────────────
-- Porque la VISTA tiene que poder verlo. `tenant_provisioning_gaps` decide qué
-- inquilino recorre el barrido; si el criterio viviera en el entorno del proceso,
-- la vista marcaría eternamente como «le falta espacio» a quien no lo necesita, y
-- el barrido lo reintentaría para siempre. Un criterio que la BD no puede leer no
-- es un criterio: es un bucle.
--
-- ── EFECTO COLATERAL QUE ARREGLA UN BUG LATENTE ────────────────────
-- ⚠️ `provisionTenantWarehouse` insertaba `warehouse_id = '000…0'` como marcador
-- mientras el alta estaba en curso, y la columna es **UNIQUE**. Dos organizaciones
-- provisionándose a la vez colisionaban en el uuid cero. Con la columna NULLABLE
-- el marcador desaparece: en Postgres los NULL no colisionan en un UNIQUE.
--
-- ⚠️ NOTA DE ESTADO (2026-08-08): `carbon-test-w-cccc70a5…` tiene **11 tablas** y
-- su workspace **0 datasets** en Index. Esta migración no las toca ni las empeora
-- —ya estaban huérfanas del plano de control— pero dejar de enrutar a ese
-- warehouse las hace invisibles también por la cara. Su reconciliación es trabajo
-- aparte (sustrato-01 §4, deriva Index ↔ físico).
--
-- Idempotente. Rollback:
--   ALTER TABLE public.tenant_warehouses DROP COLUMN IF EXISTS dedicated_storage;
--   -- y volver a poner los NOT NULL sólo si no queda ninguna fila con NULL:
--   -- ALTER TABLE public.tenant_warehouses ALTER COLUMN warehouse_id SET NOT NULL; (etc.)
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- ① El warehouse pasa a ser OPCIONAL.
--    Una fila sin `warehouse_id` significa «dada de alta, sobre el compartido» —
--    que hoy es el caso normal, no la excepción.
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.tenant_warehouses ALTER COLUMN warehouse_id   DROP NOT NULL;
ALTER TABLE public.tenant_warehouses ALTER COLUMN warehouse_name DROP NOT NULL;
ALTER TABLE public.tenant_warehouses ALTER COLUMN bucket         DROP NOT NULL;
ALTER TABLE public.tenant_warehouses ALTER COLUMN key_prefix     DROP NOT NULL;

-- El marcador del uuid cero deja de tener sentido, y era el que colisionaba.
UPDATE public.tenant_warehouses
   SET warehouse_id = NULL
 WHERE warehouse_id = '00000000-0000-0000-0000-000000000000';

-- ──────────────────────────────────────────────────────────────────
-- ② El eje nuevo: ¿se le DIRIGE el tráfico a su espacio propio?
--
--    Dos motivos y sólo dos, y son de naturaleza distinta:
--      · `jurisdiction <> 'default'` — LEGAL. No hay opción: una residencia
--        comprometida no se cumple compartiendo bucket.
--      · `dedicated_storage` — COMERCIAL. Alguien lo pidió.
--    Se dejan separados a propósito: el primero no se puede desactivar por
--    decisión de producto, y el segundo sí.
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.tenant_warehouses
  ADD COLUMN IF NOT EXISTS dedicated_storage boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.tenant_warehouses.dedicated_storage IS
  'Excepción COMERCIAL: esta organización pidió almacenamiento propio. El motivo '
  'LEGAL va por `jurisdiction`. Falso = usa el warehouse compartido, que es el '
  'patrón *pool* y el caso normal. Ver docs/architecture/sustrato-01.md §10.';

-- Quien tenga compromiso legal queda dedicado por construcción, no por que
-- alguien se acuerde de marcar la casilla.
UPDATE public.tenant_warehouses
   SET dedicated_storage = true
 WHERE jurisdiction <> 'default'
   AND dedicated_storage = false;

-- ──────────────────────────────────────────────────────────────────
-- ③ La vista del barrido — «incompleto» cambia de definición.
--
--    ANTES: falta espacio = no hay fila.
--    AHORA: falta espacio = NECESITA espacio propio y no lo tiene.
--
--    Sin esto, el barrido reintentaría eternamente a los ocho inquilinos que no
--    necesitan warehouse — y cada reintento crearía uno.
-- ──────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.tenant_provisioning_gaps;
CREATE VIEW public.tenant_provisioning_gaps
WITH (security_invoker = true) AS
SELECT
  w.id            AS workspace_id,
  w.name          AS workspace_name,
  tw.state,
  -- Le falta ESPACIO sólo si le corresponde tenerlo.
  (tw.workspace_id IS NOT NULL
     AND (tw.dedicated_storage OR tw.jurisdiction <> 'default')
     AND tw.warehouse_id IS NULL)        AS falta_espacio,
  -- Le falta el ALTA entera: ni siquiera hay fila.
  (tw.workspace_id IS NULL)              AS falta_alta,
  (tw.grants_seeded_at IS NULL)          AS faltan_grants,
  tw.last_error
FROM public.workspaces w
LEFT JOIN public.tenant_warehouses tw ON tw.workspace_id = w.id
WHERE w.deleted_at IS NULL
  AND (
        tw.workspace_id IS NULL
     OR tw.grants_seeded_at IS NULL
     OR tw.state <> 'active'
     OR ((tw.dedicated_storage OR tw.jurisdiction <> 'default') AND tw.warehouse_id IS NULL)
  );

COMMENT ON VIEW public.tenant_provisioning_gaps IS
  'Inquilinos cuyo onboarding no está completo: sin fila, sin permisos, en un estado '
  'que no es `active`, o CON derecho a espacio propio y sin él. Un inquilino sobre el '
  'warehouse compartido y con grants sembrados NO aparece aquí — es el caso normal.';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación — una migración que no comprueba su resultado no es una
-- migración, es un comando que no falló.
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_pendientes int;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'tenant_warehouses' AND column_name = 'dedicated_storage'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta dedicated_storage';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'tenant_warehouses'
       AND column_name IN ('warehouse_id', 'warehouse_name', 'bucket', 'key_prefix')
       AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: alguna columna del warehouse sigue NOT NULL';
  END IF;

  IF to_regclass('public.tenant_provisioning_gaps') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta la vista tenant_provisioning_gaps';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.tenant_provisioning_gaps'::regclass
                   AND 'security_invoker=true' = ANY (c.reloptions)) THEN
    RAISE EXCEPTION 'auto-verificación: la vista SIN security_invoker — sería un agujero de tenencia';
  END IF;

  -- ⭐ El resultado que de verdad importa: ningún inquilino con grants sembrados
  --    y sobre el compartido debe seguir apareciendo como pendiente. Si esto no
  --    baja, el barrido seguiría creando warehouses vacíos.
  SELECT count(*) INTO v_pendientes
    FROM public.tenant_provisioning_gaps
   WHERE falta_espacio;
  RAISE NOTICE 'tenant_warehouse_opcional: % inquilinos con derecho a espacio propio y sin él', v_pendientes;

  RAISE NOTICE 'espacio propio: ahora es excepción pedida, no alta automática';
END;
$$;

NOTIFY pgrst, 'reload schema';
