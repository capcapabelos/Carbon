-- ═══════════════════════════════════════════════════════════════════
-- 20261271_tenant_provisioning_state.sql
--
-- El onboarding de un inquilino, como estado — no como script.
-- Approach: docs/architecture/storage-tenancy-approach.md · AWS SaaS Lens
--
-- ⭐ **`active` pasa a significar COMPLETO.** Hasta ahora quería decir «tiene
-- warehouse», y eso dejaba fuera el otro artefacto que un inquilino necesita
-- para funcionar: su cadena de permisos. El síntoma se midió el 2026-08-05 —
-- el escritor recibió `no-privilege: TABLE_WRITE_DATA` al escribir en la
-- organización piloto, que tenía espacio propio y ningún grant.
--
-- AWS lo dice como principio: *un inquilino no está listo hasta que el
-- onboarding termina*. Si el estado no lo refleja, «listo» es una opinión.
--
-- ── POR QUÉ ENTRA `requested` ──────────────────────────────────────
-- Porque la UI **pide** el alta y el control plane la **ejecuta**. Esa
-- separación es literal en la guía de AWS: la lógica de provisión corre con
-- permisos potentes y no debe ser alcanzable desde código de cara al inquilino.
-- `requested` es la fila que el botón escribe; el barrido es quien la atiende.
--
-- Idempotente. Rollback:
--   ALTER TABLE public.tenant_warehouses DROP COLUMN IF EXISTS grants_seeded_at;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.tenant_warehouses
  ADD COLUMN IF NOT EXISTS grants_seeded_at timestamptz;

COMMENT ON COLUMN public.tenant_warehouses.grants_seeded_at IS
  'Cuándo se sembró la plantilla de roles y permisos (lib/governance/tenant-template.ts). '
  'NULL = el inquilino tiene espacio pero NADIE puede escribir en él.';

-- El estado admite ahora la petición, que es lo que escribe la UI.
ALTER TABLE public.tenant_warehouses DROP CONSTRAINT IF EXISTS tenant_warehouses_state_check;
ALTER TABLE public.tenant_warehouses
  ADD CONSTRAINT tenant_warehouses_state_check
  CHECK (state IN ('requested', 'provisioning', 'active', 'failed'));

-- ──────────────────────────────────────────────────────────────────
-- La pregunta operativa: ¿qué inquilinos están a medias?
--
-- Es una VISTA y no una consulta en TypeScript a propósito: la contestan igual
-- el barrido, un script y un psql, y no hay dos definiciones de «incompleto»
-- compitiendo. Misma disciplina que las tres preguntas de C2.
-- ──────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.tenant_provisioning_gaps;
CREATE VIEW public.tenant_provisioning_gaps
WITH (security_invoker = true) AS
SELECT
  w.id            AS workspace_id,
  w.name          AS workspace_name,
  tw.state,
  (tw.workspace_id IS NULL)        AS falta_espacio,
  (tw.grants_seeded_at IS NULL)    AS faltan_grants,
  tw.last_error
FROM public.workspaces w
LEFT JOIN public.tenant_warehouses tw ON tw.workspace_id = w.id
WHERE w.deleted_at IS NULL
  AND (tw.workspace_id IS NULL OR tw.grants_seeded_at IS NULL OR tw.state <> 'active');

COMMENT ON VIEW public.tenant_provisioning_gaps IS
  'Inquilinos cuyo onboarding no está completo: sin espacio, sin permisos, o en un '
  'estado que no es `active`. Es lo que recorre el barrido de provisión.';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'tenant_warehouses' AND column_name = 'grants_seeded_at'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta grants_seeded_at';
  END IF;
  IF to_regclass('public.tenant_provisioning_gaps') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta la vista tenant_provisioning_gaps';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.tenant_provisioning_gaps'::regclass
                   AND 'security_invoker=true' = ANY (c.reloptions)) THEN
    RAISE EXCEPTION 'auto-verificación: la vista SIN security_invoker — sería un agujero de tenencia';
  END IF;
  RAISE NOTICE 'onboarding: estado y hueco de provisión verificados';
END;
$$;

NOTIFY pgrst, 'reload schema';
