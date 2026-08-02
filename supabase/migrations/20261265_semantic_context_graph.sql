-- ═══════════════════════════════════════════════════════════════════
-- 20261265_semantic_context_graph.sql
--
-- Semantic Context Graph · Fase S1 — el grafo semántico en el Index.
-- Ver docs/architecture/semantic-context-graph.md (§4 modelo, §5 fases).
--
-- Espejo 1:1 de las primitivas de OpenMetadata (decisión D1). El Index es la
-- VERDAD (D2); OM es proyección — por eso cada tabla proyectable lleva sus
-- columnas de estado de proyección (om_id / om_fqn / om_version / sync_*),
-- que se LEEN, nunca se infieren.
--
--   semantic_glossaries      = OM Glossary
--   semantic_terms           = OM GlossaryTerm   ← el nodo del grafo
--   semantic_term_relations  = OM relatedTerms   ← arista concepto↔concepto
--   semantic_bindings        = OM glossaryTerms/{id}/assets ← arista concepto→Warehouse
--   semantic_classifications = OM Classification
--   semantic_tags            = OM Tag
--
-- INERTE respecto a OpenMetadata: esta migración no asume que OM exista. S1
-- entero funciona con OM apagado.
--
-- NO TOCA la ontología legacy (object_types / objects / links). Namespace
-- separado a propósito — ver §3 del approach.
--
-- Idempotente (IF NOT EXISTS / DROP TRIGGER IF EXISTS / DROP POLICY IF EXISTS).
-- Rollback:
--   DROP TABLE IF EXISTS public.semantic_bindings        CASCADE;
--   DROP TABLE IF EXISTS public.semantic_term_relations  CASCADE;
--   DROP TABLE IF EXISTS public.semantic_terms           CASCADE;
--   DROP TABLE IF EXISTS public.semantic_glossaries      CASCADE;
--   DROP TABLE IF EXISTS public.semantic_tags            CASCADE;
--   DROP TABLE IF EXISTS public.semantic_classifications CASCADE;
--   DROP FUNCTION IF EXISTS public.semantic_term_set_fqn()      CASCADE;
--   DROP FUNCTION IF EXISTS public.semantic_term_cascade_fqn()  CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. semantic_glossaries — el contenedor (= OM Glossary)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.semantic_glossaries (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- El punto separa niveles del FQN de OM → prohibido dentro de un nombre.
  name               text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128 AND position('.' in name) = 0),
  display_name       text,
  description        text        NOT NULL DEFAULT '',
  mutually_exclusive boolean     NOT NULL DEFAULT false,

  -- Estado de proyección hacia OM (se lee, no se infiere)
  om_id              text,
  om_fqn             text,
  om_version         numeric,
  sync_state         text        NOT NULL DEFAULT 'local'
                       CHECK (sync_state IN ('local', 'pending', 'synced', 'failed')),
  synced_at          timestamptz,
  sync_error         text,

  created_by         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_sem_glossaries_workspace ON public.semantic_glossaries(workspace_id);

DROP TRIGGER IF EXISTS semantic_glossaries_set_updated_at ON public.semantic_glossaries;
CREATE TRIGGER semantic_glossaries_set_updated_at
  BEFORE UPDATE ON public.semantic_glossaries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 2. semantic_terms — EL NODO (= OM GlossaryTerm)
--    workspace_id denormalizado para RLS uniforme (= glossary.workspace_id).
--    fqn materializado: renombrar un padre reescribe el subárbol entero, y eso
--    no puede quedar a cargo del caller → lo mantienen los triggers de §2b.
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.semantic_terms (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  glossary_id   uuid        NOT NULL REFERENCES public.semantic_glossaries(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  parent_id     uuid        REFERENCES public.semantic_terms(id) ON DELETE CASCADE,

  name          text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128 AND position('.' in name) = 0),
  display_name  text,
  description   text        NOT NULL DEFAULT '',
  fqn           text        NOT NULL DEFAULT '',

  -- Lo que hace que «revenue» / «ingresos» / «facturación» resuelvan al mismo
  -- concepto cuando un agente pregunta en lenguaje natural.
  synonyms      text[]      NOT NULL DEFAULT '{}',
  -- TermReference[] de OM: [{ name, endpoint }]. `references` es palabra
  -- reservada en SQL → prefijo, y el mapeo al contrato se hace en la ruta.
  term_references jsonb     NOT NULL DEFAULT '[]'::jsonb,
  status        text        NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'in_review', 'approved', 'deprecated', 'rejected')),
  -- CustomProperties de OM. La puerta de S4 (métricas) sin cambiar el modelo.
  extension     jsonb       NOT NULL DEFAULT '{}'::jsonb,

  om_id         text,
  om_fqn        text,
  om_version    numeric,
  sync_state    text        NOT NULL DEFAULT 'local'
                  CHECK (sync_state IN ('local', 'pending', 'synced', 'failed')),
  synced_at     timestamptz,
  sync_error    text,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  -- Unicidad de hermanos. Dos parciales porque NULL nunca es igual a NULL:
  -- sin la variante "raíz" se podrían crear dos términos de primer nivel
  -- con el mismo nombre en el mismo glosario, y sus FQN colisionarían en OM.
  CONSTRAINT semantic_terms_no_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sem_terms_sibling_named
  ON public.semantic_terms(glossary_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sem_terms_root_named
  ON public.semantic_terms(glossary_id, lower(name)) WHERE parent_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_sem_terms_glossary  ON public.semantic_terms(glossary_id);
CREATE INDEX IF NOT EXISTS idx_sem_terms_workspace ON public.semantic_terms(workspace_id);
CREATE INDEX IF NOT EXISTS idx_sem_terms_parent    ON public.semantic_terms(parent_id);
CREATE INDEX IF NOT EXISTS idx_sem_terms_fqn       ON public.semantic_terms(workspace_id, fqn);
CREATE INDEX IF NOT EXISTS idx_sem_terms_status    ON public.semantic_terms(workspace_id, status);
-- Búsqueda por sinónimo: es el acceso caliente del serving a agentes.
CREATE INDEX IF NOT EXISTS idx_sem_terms_synonyms  ON public.semantic_terms USING gin(synonyms);

DROP TRIGGER IF EXISTS semantic_terms_set_updated_at ON public.semantic_terms;
CREATE TRIGGER semantic_terms_set_updated_at
  BEFORE UPDATE ON public.semantic_terms
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── 2b. FQN materializado ──────────────────────────────────────────
-- BEFORE: deriva el fqn del padre (o del glosario si es raíz), valida que el
-- padre viva en el mismo glosario y que no se cree un ciclo.
CREATE OR REPLACE FUNCTION public.semantic_term_set_fqn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  parent_fqn      text;
  parent_glossary uuid;
  glossary_name   text;
  cycle_hit       boolean;
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    SELECT fqn, glossary_id INTO parent_fqn, parent_glossary
    FROM public.semantic_terms WHERE id = NEW.parent_id;

    IF parent_fqn IS NULL THEN
      RAISE EXCEPTION 'semantic_terms: parent % no existe', NEW.parent_id;
    END IF;
    IF parent_glossary <> NEW.glossary_id THEN
      RAISE EXCEPTION 'semantic_terms: el padre vive en otro glosario (% vs %)',
        parent_glossary, NEW.glossary_id;
    END IF;

    -- Ciclo: el nuevo padre no puede ser descendiente de este término. Sólo
    -- puede pasar en UPDATE (en INSERT el término aún no tiene descendencia).
    IF TG_OP = 'UPDATE' AND NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
      WITH RECURSIVE descendants AS (
        SELECT id FROM public.semantic_terms WHERE parent_id = NEW.id
        UNION ALL
        SELECT t.id FROM public.semantic_terms t JOIN descendants d ON t.parent_id = d.id
      )
      SELECT EXISTS (SELECT 1 FROM descendants WHERE id = NEW.parent_id) INTO cycle_hit;
      IF cycle_hit THEN
        RAISE EXCEPTION 'semantic_terms: mover % bajo % crearía un ciclo', NEW.id, NEW.parent_id;
      END IF;
    END IF;

    NEW.fqn := parent_fqn || '.' || NEW.name;
  ELSE
    SELECT name INTO glossary_name FROM public.semantic_glossaries WHERE id = NEW.glossary_id;
    IF glossary_name IS NULL THEN
      RAISE EXCEPTION 'semantic_terms: glossary % no existe', NEW.glossary_id;
    END IF;
    NEW.fqn := glossary_name || '.' || NEW.name;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS semantic_terms_set_fqn ON public.semantic_terms;
CREATE TRIGGER semantic_terms_set_fqn
  BEFORE INSERT OR UPDATE OF name, parent_id, glossary_id ON public.semantic_terms
  FOR EACH ROW EXECUTE FUNCTION public.semantic_term_set_fqn();

-- AFTER: si el fqn cambió, TOCA a los hijos — su propio BEFORE recalcula el
-- suyo desde el padre ya actualizado, y la cascada baja nivel a nivel sola.
-- Termina porque el árbol es acíclico (garantizado arriba) y finito.
--
-- OJO: el trigger es `AFTER UPDATE` a secas, NO `AFTER UPDATE OF fqn`. La
-- variante `OF fqn` sólo dispara si `fqn` aparece en el SET del UPDATE, y aquí
-- el fqn lo cambia el trigger BEFORE mutando NEW — lo cual no añade la columna
-- a la lista. Con `OF fqn` la cascada no se ejecutaría nunca. El guard del
-- cuerpo (`IS DISTINCT FROM`) hace que el coste sea despreciable.
CREATE OR REPLACE FUNCTION public.semantic_term_cascade_fqn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.fqn IS DISTINCT FROM OLD.fqn THEN
    UPDATE public.semantic_terms SET name = name WHERE parent_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS semantic_terms_cascade_fqn ON public.semantic_terms;
CREATE TRIGGER semantic_terms_cascade_fqn
  AFTER UPDATE ON public.semantic_terms
  FOR EACH ROW EXECUTE FUNCTION public.semantic_term_cascade_fqn();

-- Renombrar un GLOSARIO reescribe el fqn de todos sus términos raíz (y por
-- cascada el subárbol). Mismo truco: tocar el nombre dispara el BEFORE.
CREATE OR REPLACE FUNCTION public.semantic_glossary_cascade_fqn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.semantic_terms SET name = name
    WHERE glossary_id = NEW.id AND parent_id IS NULL;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS semantic_glossaries_cascade_fqn ON public.semantic_glossaries;
CREATE TRIGGER semantic_glossaries_cascade_fqn
  AFTER UPDATE OF name ON public.semantic_glossaries
  FOR EACH ROW EXECUTE FUNCTION public.semantic_glossary_cascade_fqn();

-- ──────────────────────────────────────────────────────────────────
-- 3. semantic_term_relations — arista concepto↔concepto (= OM relatedTerms)
--    Simétrica en OM: guardamos UNA fila y se proyecta en ambos sentidos.
--    El índice único normaliza el par (menor, mayor) para que A→B y B→A no
--    puedan coexistir como dos filas distintas.
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.semantic_term_relations (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  from_term_id  uuid        NOT NULL REFERENCES public.semantic_terms(id) ON DELETE CASCADE,
  to_term_id    uuid        NOT NULL REFERENCES public.semantic_terms(id) ON DELETE CASCADE,

  kind          text        NOT NULL DEFAULT 'related'
                  CHECK (kind IN ('related', 'broader', 'narrower', 'synonym_of')),
  description   text,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT semantic_relations_no_self CHECK (from_term_id <> to_term_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sem_relations_pair
  ON public.semantic_term_relations(
    LEAST(from_term_id, to_term_id), GREATEST(from_term_id, to_term_id)
  );
CREATE INDEX IF NOT EXISTS idx_sem_relations_from ON public.semantic_term_relations(from_term_id);
CREATE INDEX IF NOT EXISTS idx_sem_relations_to   ON public.semantic_term_relations(to_term_id);
CREATE INDEX IF NOT EXISTS idx_sem_relations_ws   ON public.semantic_term_relations(workspace_id);

-- ──────────────────────────────────────────────────────────────────
-- 4. semantic_bindings — LA ARISTA QUE IMPORTA: concepto → asset del Warehouse
--    Sin ella el grafo es un diccionario, no una capa semántica.
--    column_name NULL = el binding es a la tabla entera.
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.semantic_bindings (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  term_id       uuid        NOT NULL REFERENCES public.semantic_terms(id) ON DELETE CASCADE,
  dataset_id    uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  column_name   text        CHECK (column_name IS NULL OR length(column_name) BETWEEN 1 AND 256),

  om_id         text,
  om_fqn        text,
  om_version    numeric,
  sync_state    text        NOT NULL DEFAULT 'local'
                  CHECK (sync_state IN ('local', 'pending', 'synced', 'failed')),
  synced_at     timestamptz,
  sync_error    text,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Un término no se ata dos veces al mismo destino. Dos parciales por el mismo
-- motivo que arriba: NULL <> NULL, así que el binding a la tabla entera
-- necesita su propio índice para ser único.
CREATE UNIQUE INDEX IF NOT EXISTS uq_sem_bindings_column
  ON public.semantic_bindings(term_id, dataset_id, column_name) WHERE column_name IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sem_bindings_table
  ON public.semantic_bindings(term_id, dataset_id) WHERE column_name IS NULL;

CREATE INDEX IF NOT EXISTS idx_sem_bindings_term    ON public.semantic_bindings(term_id);
CREATE INDEX IF NOT EXISTS idx_sem_bindings_dataset ON public.semantic_bindings(dataset_id);
CREATE INDEX IF NOT EXISTS idx_sem_bindings_ws      ON public.semantic_bindings(workspace_id);

-- ──────────────────────────────────────────────────────────────────
-- 5. semantic_classifications / semantic_tags (= OM Classification / Tag)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.semantic_classifications (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name               text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128 AND position('.' in name) = 0),
  description        text        NOT NULL DEFAULT '',
  mutually_exclusive boolean     NOT NULL DEFAULT false,

  om_id              text,
  om_fqn             text,
  om_version         numeric,
  sync_state         text        NOT NULL DEFAULT 'local'
                       CHECK (sync_state IN ('local', 'pending', 'synced', 'failed')),
  synced_at          timestamptz,
  sync_error         text,

  created_by         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_sem_classifications_ws ON public.semantic_classifications(workspace_id);

DROP TRIGGER IF EXISTS semantic_classifications_set_updated_at ON public.semantic_classifications;
CREATE TRIGGER semantic_classifications_set_updated_at
  BEFORE UPDATE ON public.semantic_classifications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS public.semantic_tags (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  classification_id uuid        NOT NULL REFERENCES public.semantic_classifications(id) ON DELETE CASCADE,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name              text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128 AND position('.' in name) = 0),
  description       text        NOT NULL DEFAULT '',
  color             text,

  om_id             text,
  om_fqn            text,
  om_version        numeric,
  sync_state        text        NOT NULL DEFAULT 'local'
                      CHECK (sync_state IN ('local', 'pending', 'synced', 'failed')),
  synced_at         timestamptz,
  sync_error        text,

  created_at        timestamptz NOT NULL DEFAULT now(),

  UNIQUE (classification_id, name)
);

CREATE INDEX IF NOT EXISTS idx_sem_tags_classification ON public.semantic_tags(classification_id);
CREATE INDEX IF NOT EXISTS idx_sem_tags_ws             ON public.semantic_tags(workspace_id);

-- ──────────────────────────────────────────────────────────────────
-- 6. RLS — tenencia por workspace (mismo patrón que catalogs/schemas)
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'semantic_glossaries', 'semantic_terms', 'semantic_term_relations',
    'semantic_bindings', 'semantic_classifications', 'semantic_tags'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (workspace_id IN (SELECT user_workspace_ids()))',
      t || '_select', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))',
      t || '_insert', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE USING (workspace_id IN (SELECT user_workspace_ids())) '
      || 'WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))',
      t || '_update', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE USING (workspace_id IN (SELECT user_workspace_ids()))',
      t || '_delete', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 6 tablas nuevas con prefijo semantic_*, todas con workspace_id + RLS
-- (4 policies cada una) y con columnas de estado de proyección a OM.
-- FQN de OM materializado y mantenido por trigger, con cascada a los
-- descendientes al renombrar o mover un término, y al renombrar el glosario.
-- Ciclos de jerarquía rechazados en el propio trigger.
-- INERTE: ningún read-path existente cambia; nada llama a OpenMetadata.
-- NO toca la ontología legacy. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
