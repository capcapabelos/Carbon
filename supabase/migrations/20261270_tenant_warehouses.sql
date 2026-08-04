-- ═══════════════════════════════════════════════════════════════════
-- 20261270_tenant_warehouses.sql
--
-- P1 · EL ESPACIO DE UNA ORGANIZACIÓN, COMO FILA.
-- Approach: docs/architecture/storage-tenancy-approach.md §6·P1
--
-- Hasta hoy, «¿tiene esta organización su espacio?» se contestaba **llamando a
-- Cloudflare**. Eso tiene tres problemas y los tres se notan enseguida: cuesta
-- una petición de un presupuesto de 1.200 cada 5 minutos, no se puede unir con
-- nada, y no hay forma de saber quién lo creó ni cuándo.
--
-- ⭐ **La frontera del inquilino pasa a ser un objeto del catálogo.** Es el
-- mismo primitivo que las *external locations* de Databricks: un warehouse con
-- su prefijo, registrado donde vive el resto de la gobernanza.
--
-- ── POR QUÉ `key_prefix` ES ÚNICO Y NO SÓLO LA PK ──────────────────
-- Porque el aislamiento ES el prefijo. Dos organizaciones compartiéndolo no dan
-- un error en ningún sitio: dan dos inquilinos leyendo los bytes del otro con
-- credenciales que el sistema considera correctas. Es exactamente la clase de
-- fallo que no se ve hasta que alguien lo busca, así que lo impide la BD.
--
-- ── POR QUÉ NO HAY `deleted_at` ────────────────────────────────────
-- Un espacio no se «borra»: se retira con su dato, y eso pasa por retención
-- (P3 de infraestructura), no por marcar una fila. Dejar aquí un borrado blando
-- invitaría a desregistrar un warehouse cuyo bucket sigue lleno — y entonces el
-- dato existe y nadie sabe de quién es.
--
-- Idempotente. Rollback:
--   DROP TABLE IF EXISTS public.tenant_warehouses CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.tenant_warehouses (
  -- Una organización, un espacio. La PK es el workspace a propósito: si algún
  -- día hicieran falta dos, será una decisión, no un accidente de esquema.
  workspace_id    uuid        PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- El id que Lakekeeper le da. Es lo que la cara necesita para direccionar
  -- (`/v1/{prefix}/…` upstream), y por eso se guarda en vez de re-preguntarlo.
  warehouse_id    uuid        NOT NULL UNIQUE,
  warehouse_name  text        NOT NULL,

  -- Dónde viven los bytes. `bucket` se repite en todas las filas mientras haya
  -- uno solo — y deja de repetirse el día que un cliente exija el suyo (§5 del
  -- approach), sin migración: la columna ya está.
  bucket          text        NOT NULL,
  key_prefix      text        NOT NULL UNIQUE,

  -- Región: PREFERENCIA (R2: «a best effort and not a guarantee»).
  -- Jurisdicción: COMPROMISO, y no se puede cambiar nunca. No pesan igual y por
  -- eso son dos columnas y no un enum.
  region          text,
  jurisdiction    text        NOT NULL DEFAULT 'default'
                    CHECK (jurisdiction IN ('default', 'eu', 'fedramp')),

  -- `provisioning` existe porque el alta toca DOS sistemas (Lakekeeper y, en la
  -- excepción, Cloudflare) y puede quedarse a medias. Sin este estado, un alta
  -- interrumpida es indistinguible de una organización sin espacio.
  state           text        NOT NULL DEFAULT 'provisioning'
                    CHECK (state IN ('provisioning', 'active', 'failed')),
  last_error      text,

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS tenant_warehouses_set_updated_at ON public.tenant_warehouses;
CREATE TRIGGER tenant_warehouses_set_updated_at
  BEFORE UPDATE ON public.tenant_warehouses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- RLS — lectura para miembros del workspace; escritura sólo service_role.
-- El alta la hace la plataforma, nunca el navegador.
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.tenant_warehouses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_warehouses_member_read ON public.tenant_warehouses;
CREATE POLICY tenant_warehouses_member_read ON public.tenant_warehouses
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

COMMENT ON TABLE public.tenant_warehouses IS
  'P1 · El espacio de almacenamiento de una organización: su warehouse en Lakekeeper '
  'y el prefijo que lo aísla dentro del bucket. El aislamiento ES el key_prefix — de ahí '
  'su UNIQUE. Approach: docs/architecture/storage-tenancy-approach.md';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación — una migración que no comprueba su resultado no es una
-- migración, es un comando que no falló (lección del borrado del plano PG).
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.tenant_warehouses') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.tenant_warehouses';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE tablename = 'tenant_warehouses' AND indexdef ILIKE '%UNIQUE%key_prefix%'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: key_prefix SIN unicidad — el aislamiento es el prefijo';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'tenant_warehouses_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta el trigger de updated_at';
  END IF;
  RAISE NOTICE 'P1 · tenant_warehouses creada y verificada';
END;
$$;

NOTIFY pgrst, 'reload schema';
