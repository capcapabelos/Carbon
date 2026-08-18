-- ═══════════════════════════════════════════════════════════════════
-- ⭐⭐⭐ FD·1 · LA BASE FORÁNEA — el objeto que faltaba.
--
-- Approach: docs/architecture/fd-foreign-database-approach.md
--
-- ── QUÉ PROBLEMA CIERRA, EN UNA FRASE ───────────────────────────────
--
-- Hoy `SELECT * FROM <conexión>.<esq>.<tabla>` se autoriza con `CONNECTION_USE`, o sea
-- **contra la conexión**, porque no hay ninguna tabla foránea a la que agarrar el
-- `SELECT`. Consecuencia medida (`o1-inventario-operaciones.ts`, 2026-08-17): sólo el
-- `owner` alcanza una conexión, y en un inquilino un *admin* no puede usar las que él
-- mismo creó. No faltaba un privilegio: faltaba **un objeto**.
--
-- ── LA FORMA, Y POR QUÉ ÉSTA ────────────────────────────────────────
--
-- `FOREIGN DATABASE`, namespacing `database.schema.object` — el corte de **Snowflake**.
-- No `FOREIGN CATALOG` (Databricks): en Carbon *catálogo* ya nombra el plano de gobierno
-- entero (Index, la cara, el régimen N·4), y reutilizar la palabra la haría significar
-- dos cosas en la misma frase.
--
-- En SQL/MED (ISO/IEC 9075-9) esto separa lo que hoy está fundido:
--   `connections` = el **SERVER**  ·  `foreign_databases` = la base que ese server sirve.
--
-- ── ⛔⛔ LO QUE ESTA TABLA **NO** ES ─────────────────────────────────
--
-- **No es un catálogo que el motor monte.** El espejo de metadata vive en Index —el
-- punto de aplicación— y los datos se siguen resolviendo por la vista JDBC temporal de
-- `lib/governance/jdbc-vista.ts`. Un catálogo que el motor viera directamente lo dejaría
-- fuera de la cara, y la federación no se debilitaría: desaparecería.
--
-- ── ⭐ Y EL INVENTARIO QUE DEJÓ C·1, APLICADO ───────────────────────
--
-- Añadir un securable toca CUATRO sitios en la base y ninguno avisa del otro:
--   ① el CHECK del nombre del privilegio
--   ② el CASE del trigger de tenencia
--   ③ el CHECK de `securable_kind` en `privilege_grants`
--   ④ el CHECK de `securable_kind` en `access_events` (particionada)
-- C·1 los encontró de uno en uno, a gate por corrida. Aquí van los cuatro de entrada.
-- ═══════════════════════════════════════════════════════════════════

-- ⭐ Precondición de la FK compuesta de abajo: para poder exigir que una base foránea y
-- su conexión sean del MISMO inquilino, la conexión necesita una clave que incluya el
-- workspace. Es redundante con la PK a propósito — es lo que hace comprobable en la BASE
-- una invariante que si no habría que confiar al código.
--
-- ⚠️ Y se añade CONDICIONALMENTE, no con el `DROP IF EXISTS` + `ADD` de costumbre: en
-- cuanto la FK compuesta de `foreign_databases` apunta aquí, el `DROP` falla con
-- *«cannot drop constraint … because other objects depend on it»* y la migración deja de
-- poder reaplicarse. Lo destapó reaplicarla — que es exactamente para lo que se reaplica.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'connections_id_workspace_key'
  ) THEN
    ALTER TABLE public.connections
      ADD CONSTRAINT connections_id_workspace_key UNIQUE (id, workspace_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.foreign_databases (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- ⭐ De QUÉ servidor sale.
  --
  -- ⚠️ **Sin `REFERENCES` en la columna**, y no es un olvido: la FK COMPUESTA de abajo
  -- ya referencia `connections` e incluye esta columna, así que una FK simple aquí sería
  -- un SEGUNDO camino al mismo destino. Lo cazó el gate FD·1: PostgREST vio dos
  -- relaciones y `SHOW FOREIGN DATABASES` murió con *«more than one relationship was
  -- found»* al pedir el nombre de la conexión. Una restricción redundante no es gratis
  -- cuando algo deriva el esquema.
  connection_id uuid NOT NULL,

  -- El nombre con el que se ESCRIBE en SQL: `SELECT … FROM ventas.public.pedidos`.
  --
  -- ⛔⛔ Y **lo da el usuario, no se deriva del origen**. Medido en FD·0 (2026-08-17):
  -- en `node-development` la base `neondb` existe en DOS servidores distintos, así que
  -- derivar el nombre del `database` remoto produciría dos objetos con el mismo nombre
  -- y el primer segmento de `db.esquema.tabla` dejaría de identificar — justo la
  -- ambigüedad que FD viene a eliminar.
  name          text NOT NULL,

  -- La base **en el sistema del cliente**. Puede diferir de `name`, y por eso son dos
  -- columnas: el nombre es del inquilino, la coordenada es del origen.
  remote_database text NOT NULL,

  description   text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,

  -- ⭐ La FK COMPUESTA: una base foránea y su conexión son del mismo inquilino, y lo
  -- garantiza la base. Sin esto, una conexión ajena se enlazaría con un `update` y la
  -- fuga sería silenciosa.
  CONSTRAINT foreign_databases_conexion_mismo_ws
    FOREIGN KEY (connection_id, workspace_id)
    REFERENCES public.connections (id, workspace_id) ON DELETE RESTRICT,

  -- El nombre es la coordenada dentro del inquilino: dos bases foráneas vivas no pueden
  -- llamarse igual o `FROM <nombre>.esq.tabla` sería ambiguo.
  CONSTRAINT foreign_databases_nombre_unico_por_workspace UNIQUE (workspace_id, name),

  -- ⛔ Y no puede llamarse como el catálogo del Warehouse. `main.default.ventas` es una
  -- coordenada del inquilino; una base foránea llamada `main` haría que la MISMA
  -- sentencia significara dos cosas. Se prohíbe en la base porque es donde no se puede
  -- olvidar.
  CONSTRAINT foreign_databases_nombre_no_reservado
    CHECK (lower(name) NOT IN ('main', 'system', 'information_schema'))
);

-- ⚠️ Reaplicación: si la tabla se creó con la FK simple de columna (la primera versión de
-- esta migración), se retira. Dejar las dos vuelve ambiguo el embed — ver el comentario
-- de `connection_id`.
ALTER TABLE public.foreign_databases
  DROP CONSTRAINT IF EXISTS foreign_databases_connection_id_fkey;

CREATE INDEX IF NOT EXISTS foreign_databases_workspace_idx
  ON public.foreign_databases (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS foreign_databases_connection_idx
  ON public.foreign_databases (connection_id) WHERE deleted_at IS NULL;

COMMENT ON TABLE public.foreign_databases IS
  'FD·1 · La base de un sistema externo, como securable del inquilino. Cadena [workspace, connection, foreign_database]. NO es un catálogo que el motor monte: el espejo vive en Index y los datos se resuelven por la vista JDBC de la puerta.';
COMMENT ON COLUMN public.foreign_databases.name IS
  'El nombre en SQL. Lo da el usuario: derivarlo del `database` remoto colisiona (FD·0 midió `neondb` en dos servidores del mismo inquilino).';

-- Igual que `connections`: se llega por la PUERTA, no por PostgREST.
ALTER TABLE public.foreign_databases ENABLE ROW LEVEL SECURITY;

-- ═══════════════════════════════════════════════════════════════════
-- ① EL CHECK DEL NOMBRE DEL PRIVILEGIO
-- Su espejo en código es `PRIVILEGE_NAME_PATTERN`, y los dos se cambian juntos —
-- `privilege.test.ts` («TODO privilegio pasa el CHECK de la base») rompe si no.
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.privilege_grants DROP CONSTRAINT IF EXISTS privilege_grants_privilege_check;
ALTER TABLE public.privilege_grants ADD CONSTRAINT privilege_grants_privilege_check
  CHECK (privilege ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY|CONNECTION|FOREIGN_DATABASE)_[A-Z_]+|OWNERSHIP)$');

-- ═══════════════════════════════════════════════════════════════════
-- ② EL CASE DEL TRIGGER DE TENENCIA — quien impide el cruce entre inquilinos.
--
-- ⚠️ La rama nueva resuelve el workspace de la base foránea por su propia columna, no
-- por la de su conexión: la FK compuesta de arriba ya garantiza que sean la misma, y
-- pasar por el join haría depender el aislamiento de una coherencia en vez de exigirla.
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
    WHEN 'connection' THEN SELECT n.workspace_id INTO sec_ws FROM public.connections n WHERE n.id = NEW.securable_id;
    -- ⭐ FD·1 · la base foránea: cuelga de la CONEXIÓN, no del workspace directamente,
    -- pero su tenencia es propia y verificable sin join.
    WHEN 'foreign_database' THEN SELECT f.workspace_id INTO sec_ws FROM public.foreign_databases f WHERE f.id = NEW.securable_id;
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
-- ③ EL CHECK DE `securable_kind` EN `privilege_grants`
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.privilege_grants DROP CONSTRAINT IF EXISTS privilege_grants_securable_kind_check;
ALTER TABLE public.privilege_grants ADD CONSTRAINT privilege_grants_securable_kind_check
  CHECK (securable_kind = ANY (ARRAY['workspace','catalog','schema','dataset','connection','foreign_database']));

-- ═══════════════════════════════════════════════════════════════════
-- ④ EL CHECK DE `securable_kind` EN `access_events`
--
-- ⚠️ Particionada por mes, y las constraints de las particiones son HEREDADAS: se opera
-- SÓLO sobre la padre y Postgres las propaga. Tocarlas una a una da «cannot drop
-- inherited constraint» — medido al intentarlo al revés en C·1.
-- ⭐ Y si esto se olvida, el síntoma sería «la auditoría se pierde para las bases
-- foráneas», que es justo lo que un registro de seguridad no puede permitirse.
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.access_events DROP CONSTRAINT IF EXISTS access_events_securable_kind_check;
ALTER TABLE public.access_events ADD CONSTRAINT access_events_securable_kind_check
  CHECK (securable_kind = ANY (ARRAY['workspace','catalog','schema','dataset','connection','foreign_database']));
