-- ═══════════════════════════════════════════════════════════════════
-- 20261266_policy_entity.sql
--
-- C1 · La entidad POLICY del Index Catalog — una, tipada, adjuntable, heredable.
-- Ver docs/architecture/index-catalog-sota.md §6·C1.
--
-- QUÉ COLAPSA. Hoy hay cinco superficies de "política", cuatro vacías y ninguna
-- aplicable ni heredable: `retention_policies`(0), `egress_policies`(0),
-- `credential_egress_policies`(0), `file_access_grants`(2, declara que no aplica)
-- y `lib/datasets/tier-policy.ts` (constante en un fichero, la lee sólo la UI).
-- La forma de Apache Polaris colapsa las cinco en UNA primitiva: política tipada
-- + adjunto a un securable + resolución que HEREDA hacia abajo.
--
-- ⚠️ ESTA MIGRACIÓN NO RETIRA NADA. Las cinco superficies siguen en pie; la
-- entidad nace VACÍA y sin consumidores. Migrarlas es una decisión posterior,
-- por tipo, y cada una con su propio canario. Crear la primitiva y retirar lo
-- viejo en el mismo paso es cómo se rompe producción.
--
-- ── EL INVARIANTE QUE SE SELLA AQUÍ ────────────────────────────────
--   Un securable tiene COMO MUCHO UNA política de cada tipo.
-- Con eso, "heredar" queda bien definido sin ambigüedad: para un tipo dado hay
-- a lo sumo un candidato por nivel, y la resolución sólo tiene que elegir entre
-- niveles (lo hace `lib/governance/policy.ts`, que es puro y está probado).
-- Sin este UNIQUE, dos políticas del mismo tipo en el mismo nivel harían la
-- resolución dependiente del orden de las filas — es decir, no determinista.
--
-- ── POR QUÉ UN TRIGGER Y NO SÓLO FKs ───────────────────────────────
-- `policy_attachments` es polimórfica (workspace | catalog | schema | dataset),
-- así que no hay FK que pueda comprobar que el securable EXISTE ni que pertenece
-- al mismo workspace que la política. Sin esa comprobación, un adjunto
-- cross-workspace sería una brecha de tenencia silenciosa: la política de un
-- inquilino resolviendo sobre la tabla de otro. Se comprueba en un trigger, que
-- es donde esta plataforma ya sella sus invariantes (D6b, la coordenada única).
--
-- Idempotente (IF NOT EXISTS / DROP … IF EXISTS).
-- Rollback:
--   DROP TABLE IF EXISTS public.policy_attachments CASCADE;
--   DROP TABLE IF EXISTS public.policies           CASCADE;
--   DROP FUNCTION IF EXISTS public.policy_attachment_stamp() CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. policies — la entidad
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.policies (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- El nombre es cómo un humano se refiere a ella en una revisión o en la UI.
  name         text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  description  text        NOT NULL DEFAULT '',

  -- El TIPO decide la forma de `content` y la estrategia de resolución. La
  -- validación de `content` vive en TypeScript (zod, `lib/governance/policy.ts`):
  -- aquí sólo se acota el vocabulario, porque un CHECK con la forma de cada tipo
  -- sería el mismo conocimiento en dos lenguajes — la clase de bug de F3.
  type         text        NOT NULL CHECK (type IN (
                 'retention',        -- ventana de borrado lógico / expiración
                 'snapshot_expiry',  -- retención de snapshots Iceberg
                 'compaction',       -- cadencia de compactación
                 'orphan_cleanup',   -- limpieza de ficheros huérfanos
                 'egress',           -- a dónde puede salir el dato
                 'tier_expectation', -- qué tier espera un consumidor
                 'custom'
               )),
  content      jsonb       NOT NULL DEFAULT '{}',

  -- `enabled=false` NO es papelera: es una declaración vigente de "aquí no rige
  -- ninguna política de este tipo". En los tipos `override` ENMASCARA la herencia
  -- (ver la tabla de verdad en lib/governance/policy.ts). Por eso vive en la
  -- política y no se resuelve borrando la fila.
  enabled      boolean     NOT NULL DEFAULT true,

  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_policies_workspace_type
  ON public.policies (workspace_id, type);

DROP TRIGGER IF EXISTS policies_set_updated_at ON public.policies;
CREATE TRIGGER policies_set_updated_at
  BEFORE UPDATE ON public.policies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "policies_member_read" ON public.policies;
CREATE POLICY "policies_member_read" ON public.policies
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));
-- Sin INSERT/UPDATE/DELETE → deny por defecto. Las escrituras van por
-- service_role, detrás de requirePermission.


-- ──────────────────────────────────────────────────────────────────
-- 2. policy_attachments — dónde rige cada política
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.policy_attachments (
  policy_id      uuid        NOT NULL REFERENCES public.policies(id) ON DELETE CASCADE,

  securable_kind text        NOT NULL CHECK (securable_kind IN ('workspace', 'catalog', 'schema', 'dataset')),
  securable_id   uuid        NOT NULL,

  -- Denormalizados desde la política y ESTAMPADOS POR EL TRIGGER, nunca por el
  -- llamante. `policy_type` está aquí para que el UNIQUE de abajo pueda existir;
  -- `workspace_id` para que RLS no tenga que hacer un join.
  policy_type    text        NOT NULL,
  workspace_id   uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (policy_id, securable_kind, securable_id)
);

-- ⭐ EL INVARIANTE: un tipo, un securable, una política.
CREATE UNIQUE INDEX IF NOT EXISTS policy_attachments_one_per_type
  ON public.policy_attachments (securable_kind, securable_id, policy_type);

-- El índice del camino de lectura: resolver = un IN sobre la cadena de securables.
CREATE INDEX IF NOT EXISTS idx_policy_attachments_securable
  ON public.policy_attachments (securable_id, securable_kind);

CREATE INDEX IF NOT EXISTS idx_policy_attachments_workspace
  ON public.policy_attachments (workspace_id);

ALTER TABLE public.policy_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "policy_attachments_member_read" ON public.policy_attachments;
CREATE POLICY "policy_attachments_member_read" ON public.policy_attachments
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ──────────────────────────────────────────────────────────────────
-- 3. El trigger: estampa lo denormalizado y cierra la tenencia
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.policy_attachment_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pol_ws   uuid;
  pol_type text;
  sec_ws   uuid;
BEGIN
  SELECT p.workspace_id, p.type INTO pol_ws, pol_type
    FROM public.policies p WHERE p.id = NEW.policy_id;
  IF pol_ws IS NULL THEN
    RAISE EXCEPTION 'policy_attachment: la política % no existe', NEW.policy_id;
  END IF;

  -- El workspace del SECURABLE, resuelto por su tipo. Un securable inexistente
  -- deja `sec_ws` NULL y aborta: es la mitad "existe" de la comprobación.
  CASE NEW.securable_kind
    WHEN 'workspace' THEN SELECT w.id           INTO sec_ws FROM public.workspaces w WHERE w.id = NEW.securable_id;
    WHEN 'catalog'   THEN SELECT c.workspace_id INTO sec_ws FROM public.catalogs   c WHERE c.id = NEW.securable_id;
    WHEN 'schema'    THEN SELECT s.workspace_id INTO sec_ws FROM public.schemas    s WHERE s.id = NEW.securable_id;
    WHEN 'dataset'   THEN SELECT d.workspace_id INTO sec_ws FROM public.datasets   d WHERE d.id = NEW.securable_id;
  END CASE;

  IF sec_ws IS NULL THEN
    RAISE EXCEPTION 'policy_attachment: el securable %/% no existe',
      NEW.securable_kind, NEW.securable_id;
  END IF;

  -- La brecha de tenencia que un FK no puede cerrar.
  IF sec_ws <> pol_ws THEN
    RAISE EXCEPTION 'policy_attachment: cross-workspace — política en %, securable %/% en %',
      pol_ws, NEW.securable_kind, NEW.securable_id, sec_ws;
  END IF;

  NEW.workspace_id := pol_ws;
  NEW.policy_type  := pol_type;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS policy_attachments_stamp ON public.policy_attachments;
CREATE TRIGGER policy_attachments_stamp
  BEFORE INSERT OR UPDATE ON public.policy_attachments
  FOR EACH ROW EXECUTE FUNCTION public.policy_attachment_stamp();

-- Una política NO puede cambiar de tipo con adjuntos vivos: el `policy_type`
-- estampado quedaría rancio y el UNIQUE dejaría de significar lo que dice.
CREATE OR REPLACE FUNCTION public.policy_type_is_frozen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.type <> OLD.type
     AND EXISTS (SELECT 1 FROM public.policy_attachments a WHERE a.policy_id = OLD.id) THEN
    RAISE EXCEPTION 'policy %: no se puede cambiar el tipo (% → %) con adjuntos vivos',
      OLD.id, OLD.type, NEW.type;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS policies_type_frozen ON public.policies;
CREATE TRIGGER policies_type_frozen
  BEFORE UPDATE ON public.policies
  FOR EACH ROW EXECUTE FUNCTION public.policy_type_is_frozen();


-- ──────────────────────────────────────────────────────────────────
-- 4. Auto-verificación — una migración que no comprueba su resultado
--    puede "correr sin fallar" y no haber hecho nada (lección 3 de
--    docs/architecture/legacy-plane-removal.md).
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.policies') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.policies';
  END IF;
  IF to_regclass('public.policy_attachments') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.policy_attachments';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes
                  WHERE schemaname = 'public' AND indexname = 'policy_attachments_one_per_type') THEN
    RAISE EXCEPTION 'auto-verificación: falta el UNIQUE policy_attachments_one_per_type';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'policy_attachments_stamp') THEN
    RAISE EXCEPTION 'auto-verificación: falta el trigger policy_attachments_stamp';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'policies_type_frozen') THEN
    RAISE EXCEPTION 'auto-verificación: falta el trigger policies_type_frozen';
  END IF;
  RAISE NOTICE 'C1 · entidad Policy creada y verificada';
END;
$$;

NOTIFY pgrst, 'reload schema';
