-- ═══════════════════════════════════════════════════════════════════
-- 20261269_privilege_chain.sql
--
-- C3 · La CADENA DE ROLES del Index Catalog, calcada de Apache Polaris.
-- Vocabulario y resolución: lib/governance/privilege.ts
-- Doc: docs/architecture/index-catalog-sota.md §6·C3
--
--   principal ──▶ principal role ──▶ catalog role ──▶ grant(privilegio, securable)
--
-- Las DOS relaciones son N:M, y el nivel de en medio es lo que resuelve lo que
-- nuestra matriz 3×6 no sabía decir: «este equipo lee el schema entero salvo dos
-- tablas». Con un solo nivel habría que repetir el paquete de permisos por equipo.
--
-- ⚠️ **NACE INERTE, Y ESO NO ES PROVISIONAL: ES LA MITAD DEL TRABAJO.**
--    «C3 sin C5 es decoración» — ampliar el modelo sin mover el punto de
--    aplicación produce 40 declaraciones que no impiden nada. Quien aplique será
--    la cara Iceberg REST (N·3a) + Cedar. Esto RESUELVE; no niega nada todavía.
--
-- ── POR QUÉ NO HAY TABLA `principals` ──────────────────────────────
-- Un principal es un par `(kind, id)` — el MISMO vocabulario que `actor_kind`/
-- `actor_id` en `access_events` (C2). Crear un registro propio obligaría a
-- sincronizarlo con Clerk, con las cuentas de servicio y con los agentes, y a
-- decidir qué pasa cuando divergen. No tener tabla no es dejarlo a medias: es que
-- la identidad es de otro sistema y aquí sólo se referencia.
--
-- ── POR QUÉ EL CHECK DE `privilege` ES UN PATRÓN Y NO UNA LISTA ────
-- Los ~40 nombres viven en TypeScript, que es donde además se sabe DÓNDE puede
-- concederse cada uno (`grantableOn`) y qué implica. Repetir la lista aquí sería
-- el mismo conocimiento en dos lenguajes — la clase de bug que ya nos costó una
-- fase (F3). El CHECK ataja la basura evidente; el vocabulario exacto lo valida
-- la puerta de escritura, y un test comprueba que ambos siguen de acuerdo.
--
-- Idempotente. Rollback:
--   DROP TABLE IF EXISTS public.privilege_grants, public.catalog_role_bindings,
--                        public.principal_role_members, public.catalog_roles,
--                        public.principal_roles CASCADE;
--   DROP FUNCTION IF EXISTS public.privilege_grant_stamp() CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. principal_roles — el equipo / la función
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.principal_roles (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  description  text        NOT NULL DEFAULT '',
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);

DROP TRIGGER IF EXISTS principal_roles_set_updated_at ON public.principal_roles;
CREATE TRIGGER principal_roles_set_updated_at
  BEFORE UPDATE ON public.principal_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 2. principal_role_members — quién está en el equipo
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.principal_role_members (
  principal_role_id uuid        NOT NULL REFERENCES public.principal_roles(id) ON DELETE CASCADE,
  -- Mismo vocabulario que `access_events.actor_kind`: lo que AUTORIZA y lo que se
  -- REGISTRA tienen que poder cruzarse sin traducción.
  principal_kind    text        NOT NULL CHECK (principal_kind IN ('user', 'service', 'agent', 'job')),
  principal_id      text        NOT NULL,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (principal_role_id, principal_kind, principal_id)
);

-- El camino de lectura: «dame los roles de este principal».
CREATE INDEX IF NOT EXISTS idx_prm_principal
  ON public.principal_role_members (workspace_id, principal_kind, principal_id);

-- ──────────────────────────────────────────────────────────────────
-- 3. catalog_roles — el paquete de permisos
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.catalog_roles (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  description  text        NOT NULL DEFAULT '',
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);

DROP TRIGGER IF EXISTS catalog_roles_set_updated_at ON public.catalog_roles;
CREATE TRIGGER catalog_roles_set_updated_at
  BEFORE UPDATE ON public.catalog_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 4. catalog_role_bindings — el eslabón N:M que da flexibilidad
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.catalog_role_bindings (
  principal_role_id uuid        NOT NULL REFERENCES public.principal_roles(id) ON DELETE CASCADE,
  catalog_role_id   uuid        NOT NULL REFERENCES public.catalog_roles(id) ON DELETE CASCADE,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (principal_role_id, catalog_role_id)
);

CREATE INDEX IF NOT EXISTS idx_crb_catalog_role
  ON public.catalog_role_bindings (catalog_role_id);

-- ──────────────────────────────────────────────────────────────────
-- 5. privilege_grants — el permiso, sobre un securable
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.privilege_grants (
  catalog_role_id uuid        NOT NULL REFERENCES public.catalog_roles(id) ON DELETE CASCADE,
  privilege       text        NOT NULL
                    CHECK (privilege ~ '^(WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+$'),
  -- El MISMO eje de securables que C1 (políticas) y C2 (uso). Que los tres
  -- pilares compartan jerarquía es lo que permite cruzar «qué se usó», «bajo qué
  -- política» y «con qué permiso» con un JOIN y no con una tabla de traducción.
  securable_kind  text        NOT NULL CHECK (securable_kind IN ('workspace', 'catalog', 'schema', 'dataset')),
  securable_id    uuid        NOT NULL,
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (catalog_role_id, privilege, securable_kind, securable_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_securable
  ON public.privilege_grants (securable_kind, securable_id);
CREATE INDEX IF NOT EXISTS idx_pg_workspace
  ON public.privilege_grants (workspace_id);

-- ──────────────────────────────────────────────────────────────────
-- 6. El trigger: estampa la tenencia y cierra el cruce
--    (mismo patrón que `policy_attachment_stamp` de C1 — `privilege_grants` es
--    polimórfica igual que `policy_attachments`, así que ningún FK puede
--    comprobar que el securable existe ni de quién es.)
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.privilege_grant_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  role_ws uuid;
  sec_ws  uuid;
BEGIN
  SELECT r.workspace_id INTO role_ws
    FROM public.catalog_roles r WHERE r.id = NEW.catalog_role_id;
  IF role_ws IS NULL THEN
    RAISE EXCEPTION 'privilege_grant: el catalog role % no existe', NEW.catalog_role_id;
  END IF;

  CASE NEW.securable_kind
    WHEN 'workspace' THEN SELECT w.id           INTO sec_ws FROM public.workspaces w WHERE w.id = NEW.securable_id;
    WHEN 'catalog'   THEN SELECT c.workspace_id INTO sec_ws FROM public.catalogs   c WHERE c.id = NEW.securable_id;
    WHEN 'schema'    THEN SELECT s.workspace_id INTO sec_ws FROM public.schemas    s WHERE s.id = NEW.securable_id;
    WHEN 'dataset'   THEN SELECT d.workspace_id INTO sec_ws FROM public.datasets   d WHERE d.id = NEW.securable_id;
  END CASE;

  IF sec_ws IS NULL THEN
    RAISE EXCEPTION 'privilege_grant: el securable %/% no existe',
      NEW.securable_kind, NEW.securable_id;
  END IF;
  IF sec_ws <> role_ws THEN
    RAISE EXCEPTION 'privilege_grant: cross-workspace — rol en %, securable %/% en %',
      role_ws, NEW.securable_kind, NEW.securable_id, sec_ws;
  END IF;

  NEW.workspace_id := role_ws;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS privilege_grants_stamp ON public.privilege_grants;
CREATE TRIGGER privilege_grants_stamp
  BEFORE INSERT OR UPDATE ON public.privilege_grants
  FOR EACH ROW EXECUTE FUNCTION public.privilege_grant_stamp();

-- El binding también cruza inquilinos si nadie mira: un principal role de un
-- workspace no puede recibir un catalog role de otro.
CREATE OR REPLACE FUNCTION public.catalog_role_binding_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE pr_ws uuid; cr_ws uuid;
BEGIN
  SELECT workspace_id INTO pr_ws FROM public.principal_roles WHERE id = NEW.principal_role_id;
  SELECT workspace_id INTO cr_ws FROM public.catalog_roles   WHERE id = NEW.catalog_role_id;
  IF pr_ws IS NULL OR cr_ws IS NULL THEN
    RAISE EXCEPTION 'catalog_role_binding: rol inexistente';
  END IF;
  IF pr_ws <> cr_ws THEN
    RAISE EXCEPTION 'catalog_role_binding: cross-workspace — principal role en %, catalog role en %', pr_ws, cr_ws;
  END IF;
  NEW.workspace_id := pr_ws;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS catalog_role_bindings_stamp ON public.catalog_role_bindings;
CREATE TRIGGER catalog_role_bindings_stamp
  BEFORE INSERT OR UPDATE ON public.catalog_role_bindings
  FOR EACH ROW EXECUTE FUNCTION public.catalog_role_binding_stamp();

-- Y el miembro: su workspace lo dicta el rol, no el llamante.
CREATE OR REPLACE FUNCTION public.principal_role_member_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE pr_ws uuid;
BEGIN
  SELECT workspace_id INTO pr_ws FROM public.principal_roles WHERE id = NEW.principal_role_id;
  IF pr_ws IS NULL THEN
    RAISE EXCEPTION 'principal_role_member: el principal role % no existe', NEW.principal_role_id;
  END IF;
  NEW.workspace_id := pr_ws;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS principal_role_members_stamp ON public.principal_role_members;
CREATE TRIGGER principal_role_members_stamp
  BEFORE INSERT OR UPDATE ON public.principal_role_members
  FOR EACH ROW EXECUTE FUNCTION public.principal_role_member_stamp();

-- ──────────────────────────────────────────────────────────────────
-- 7. RLS — lectura para miembros del workspace; escritura por service_role
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['principal_roles','principal_role_members','catalog_roles',
                           'catalog_role_bindings','privilege_grants'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_member_read', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (workspace_id IN (SELECT user_workspace_ids()))',
      t || '_member_read', t);
  END LOOP;
END;
$$;

-- ──────────────────────────────────────────────────────────────────
-- 8. La vista que responde «¿qué puede hacer quién, y por qué?»
--    Aplana la cadena entera; la HERENCIA y las IMPLICACIONES las resuelve
--    TypeScript, que es donde vive el vocabulario.
-- ──────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.principal_grants;
CREATE VIEW public.principal_grants
WITH (security_invoker = true) AS
SELECT
  m.workspace_id,
  m.principal_kind,
  m.principal_id,
  pr.name  AS principal_role,
  cr.name  AS catalog_role,
  pg.privilege,
  pg.securable_kind,
  pg.securable_id
FROM public.principal_role_members m
JOIN public.principal_roles     pr ON pr.id = m.principal_role_id
JOIN public.catalog_role_bindings b ON b.principal_role_id = pr.id
JOIN public.catalog_roles       cr ON cr.id = b.catalog_role_id
JOIN public.privilege_grants    pg ON pg.catalog_role_id = cr.id;

COMMENT ON VIEW public.principal_grants IS
  'C3 · La cadena aplanada: principal → principal role → catalog role → grant. '
  'La HERENCIA por la jerarquía de securables y las IMPLICACIONES entre privilegios '
  'las resuelve lib/governance/privilege.ts — aquí no se decide nada.';

-- ──────────────────────────────────────────────────────────────────
-- 9. Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE t text; n int := 0;
BEGIN
  FOREACH t IN ARRAY ARRAY['principal_roles','principal_role_members','catalog_roles',
                           'catalog_role_bindings','privilege_grants'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION 'auto-verificación: falta public.%', t;
    END IF;
    n := n + 1;
  END LOOP;
  IF to_regclass('public.principal_grants') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta la vista principal_grants';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.principal_grants'::regclass
                   AND 'security_invoker=true' = ANY (c.reloptions)) THEN
    RAISE EXCEPTION 'auto-verificación: principal_grants SIN security_invoker';
  END IF;
  IF (SELECT count(*) FROM pg_trigger
       WHERE tgname IN ('privilege_grants_stamp','catalog_role_bindings_stamp','principal_role_members_stamp')) <> 3 THEN
    RAISE EXCEPTION 'auto-verificación: faltan triggers de tenencia';
  END IF;
  RAISE NOTICE 'C3 · cadena de roles (% tablas) + principal_grants creadas y verificadas', n;
END;
$$;

NOTIFY pgrst, 'reload schema';
