-- ═══════════════════════════════════════════════════════════════════
-- ⭐⭐ C·1 · LA CONEXIÓN, un securable — no una cadena dentro de un DDL.
--
-- ── POR QUÉ UNA TABLA Y NO UN CAMPO EN OTRA COSA ────────────────────
-- Una conexión a un sistema externo tiene que poder CONCEDERSE, revocarse y auditarse
-- como cualquier otro objeto del inquilino. `CREATE TABLE … USING JDBC OPTIONS (password
-- '…')` mete el secreto en el texto de una sentencia: no se revoca, no se audita y viaja
-- en el ledger. Databricks lo sustituyó por securables con privilegios propios y aquí se
-- toma esa forma.
--
-- ── ⛔⛔ EL SECRETO NO VIVE AQUÍ ─────────────────────────────────────
-- Esta tabla guarda una REFERENCIA (`credential_id`) al almacén que ya existe, nunca el
-- valor. Es el invariante de C·3: la credencial se emite por petición, con TTL y ámbito,
-- desde la cara. Una contraseña en una fila es una contraseña con la vida de la fila.
--
-- ⇒ Por eso NO hay columna `password`, ni `secret`, ni `options jsonb` de cajón de sastre:
--   un jsonb libre es exactamente dónde acabaría el secreto la primera vez que alguien
--   tenga prisa.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.connections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- El nombre con el que se escribe en SQL: `SHOW SCHEMAS IN pg_ventas`.
  name          text NOT NULL,
  -- El sistema externo. Se queda corto a propósito: cada tipo nuevo es un adaptador que
  -- alguien tiene que escribir y mantener, no una fila.
  type          text NOT NULL CHECK (type IN ('postgresql')),

  -- ⚠️ Lo que hace falta para LOCALIZAR el sistema, y nada más. Sin credenciales.
  host          text NOT NULL,
  port          integer NOT NULL CHECK (port > 0 AND port <= 65535),
  database      text NOT NULL,

  -- ⭐ La REFERENCIA al secreto: `user_credentials` ya guarda el valor CIFRADO
  -- (`encrypted_data`) y ya hay precedente de apuntarle (`credential_egress_policies`). `ON DELETE RESTRICT`: borrar la credencial de debajo de
  -- una conexión viva la dejaría apuntando al vacío, y el fallo aparecería al usarla —
  -- lejos del borrado que lo causó.
  credential_id uuid REFERENCES public.user_credentials(id) ON DELETE RESTRICT,

  description   text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  -- El nombre es la coordenada dentro del inquilino: dos conexiones vivas no pueden
  -- llamarse igual o `SHOW TABLES IN <nombre>` sería ambiguo.
  CONSTRAINT connections_nombre_unico_por_workspace UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS connections_workspace_idx
  ON public.connections (workspace_id) WHERE deleted_at IS NULL;

COMMENT ON TABLE public.connections IS
  'C·1 · Conexiones a sistemas externos como SECURABLE del inquilino. El secreto NO vive aquí: `credential_id` referencia al almacén, y la credencial la emite la cara por petición (C·3).';
COMMENT ON COLUMN public.connections.credential_id IS
  'Referencia al almacén de credenciales. NUNCA un valor de secreto.';

-- ⭐ RLS: la tabla la escribe el control-plane con service-role, igual que `workspaces` y
-- `workspace_members`. Sin política para el rol autenticado, RLS deniega por defecto —
-- que es lo que se quiere: a las conexiones se llega por la PUERTA, no por PostgREST.
ALTER TABLE public.connections ENABLE ROW LEVEL SECURITY;

-- ═══════════════════════════════════════════════════════════════════
-- ⭐⭐ EL CHECK DEL VOCABULARIO — ampliado con `CONNECTION`.
--
-- Sin esto, `CONNECTION_USE` entraría en TypeScript, pasaría `assertGrantable`, la API
-- devolvería 201… y Postgres lo mataría con un `23514`. Es EXACTAMENTE el fallo que
-- `20261281_ownership.sql` documentó al descubrir que el test que prometía
-- `20261269_privilege_chain.sql` no existía.
--
-- ⭐ Esta vez el test SÍ existe (`privilege.test.ts` · «TODO privilegio pasa el CHECK de
-- la base») y **falló solo** al añadir los tres privilegios nuevos, antes de tocar nada.
-- Su espejo en código es `PRIVILEGE_NAME_PATTERN`, y los dos se cambian juntos.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.privilege_grants DROP CONSTRAINT IF EXISTS privilege_grants_privilege_check;
ALTER TABLE public.privilege_grants ADD CONSTRAINT privilege_grants_privilege_check
  CHECK (privilege ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY|CONNECTION)_[A-Z_]+|OWNERSHIP)$');

-- ═══════════════════════════════════════════════════════════════════
-- ⭐⭐⭐ EL TRIGGER DE TENENCIA — la rama que faltaba.
--
-- `privilege_grant_stamp` es **quien aplica el aislamiento entre inquilinos en la BASE**:
-- resuelve de qué workspace es el securable y rechaza el grant si no coincide con el del
-- rol. Su `CASE` tenía cuatro ramas y ninguna `ELSE`, así que un grant sobre una conexión
-- moría con `case not found` — un error que no dice nada y que además dejaba a las
-- conexiones **fuera de la comprobación de cruce**.
--
-- ⭐ Lo cazó el gate `c1-gate-conexion-securable.ts`: `CONNECTION_CREATE` sobre
-- `workspace` pasaba y `CONNECTION_USE` sobre `connection` no. Esa asimetría es la que
-- señaló al trigger y no al CHECK.
--
-- Se añade la rama y **un `ELSE` explícito**: el próximo securable lateral fallará con un
-- motivo legible en vez de con `case not found`.
-- ═══════════════════════════════════════════════════════════════════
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
    WHEN 'workspace'  THEN SELECT w.id           INTO sec_ws FROM public.workspaces  w WHERE w.id = NEW.securable_id;
    WHEN 'catalog'    THEN SELECT c.workspace_id INTO sec_ws FROM public.catalogs    c WHERE c.id = NEW.securable_id;
    WHEN 'schema'     THEN SELECT s.workspace_id INTO sec_ws FROM public.schemas     s WHERE s.id = NEW.securable_id;
    WHEN 'dataset'    THEN SELECT d.workspace_id INTO sec_ws FROM public.datasets    d WHERE d.id = NEW.securable_id;
    -- ⭐ C·1 · el securable LATERAL: cuelga del workspace igual que un catálogo.
    WHEN 'connection' THEN SELECT n.workspace_id INTO sec_ws FROM public.connections n WHERE n.id = NEW.securable_id;
    ELSE
      RAISE EXCEPTION 'privilege_grant: securable_kind desconocido «%». Si es nuevo, añade su rama aquí: este trigger es quien impide el cruce entre inquilinos.', NEW.securable_kind;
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

-- ═══════════════════════════════════════════════════════════════════
-- ⭐ EL TERCER ESLABÓN: el CHECK de `securable_kind`.
--
-- Añadir un securable toca TRES sitios en la base, y ninguno avisa del otro:
--   ① el CHECK del nombre del privilegio   (arriba)
--   ② el CASE del trigger de tenencia      (arriba)
--   ③ el CHECK del `securable_kind`        (aquí)
--
-- Los tres los encontró el gate `c1`, uno por corrida. Un modelo polimórfico se valida a
-- mano en tantos sitios como capas tenga, y por eso el gate vale más que la migración.
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.privilege_grants DROP CONSTRAINT IF EXISTS privilege_grants_securable_kind_check;
ALTER TABLE public.privilege_grants ADD CONSTRAINT privilege_grants_securable_kind_check
  CHECK (securable_kind = ANY (ARRAY['workspace','catalog','schema','dataset','connection']));

-- ═══════════════════════════════════════════════════════════════════
-- ⭐⭐ EL CUARTO ESLABÓN: el CHECK de `access_events` — y sus PARTICIONES.
--
-- Lo destapó el gate `c3`, y sólo **con la auditoría encendida**
-- (`ENABLE_ACCESS_EVENTS=true`): con el interruptor apagado el evento ni se intentaba,
-- así que el gate contaba 0 y no distinguía «apagado» de «roto».
--
-- ⚠️ La tabla está PARTICIONADA por mes: el CHECK vive en la padre **y en cada
-- partición**, incluida `access_events_default`. Arreglar sólo la padre deja el fallo
-- vivo en las particiones que ya existen — y el síntoma sería «la auditoría se pierde
-- para las conexiones», que es justo lo que no se puede permitir en un registro de
-- seguridad.
--
-- ⇒ Con esto son CUATRO los sitios que hay que tocar al añadir un securable. El
-- inventario completo está en el approach (C·1) y ahora en este fichero.
-- ═══════════════════════════════════════════════════════════════════
-- ⚠️ Y las constraints de las particiones son HEREDADAS: intentar tocarlas una a una da
-- «cannot drop inherited constraint». Se opera SÓLO sobre la tabla padre y Postgres las
-- propaga — medido al intentarlo al revés.
ALTER TABLE public.access_events DROP CONSTRAINT IF EXISTS access_events_securable_kind_check;
ALTER TABLE public.access_events ADD CONSTRAINT access_events_securable_kind_check
  CHECK (securable_kind = ANY (ARRAY['workspace','catalog','schema','dataset','connection']));
