-- ═══════════════════════════════════════════════════════════════════
-- 20260608_handshakes.sql
--
-- Fase 1 — Handshake Paradigm v1 (foundation tables).
--
-- Reemplaza el legacy `mapping.rows[]` con un modelo declarativo
-- normalizado: cada handshake materializa el bridge OT↔servicio bajo
-- un contract específico (reciprocal | inbound | outbound) y captura:
--
--   · identity     → cómo el servicio identifica una instancia OT
--   · bindings     → outbound (OT→service) + inbound (service→OT)
--   · policies     → conflict resolution, missing/mismatch handling
--   · schema snap. → schema dinámico del servicio congelado at sign-time
--
-- Decisiones de diseño aprobadas
-- ──────────────────────────────
-- 1) 1:1 con action_type_versions. Cambiar el handshake = bumpear la
--    versión del action_type. Idempotency keys siguen siendo simples
--    (versionId encapsula el handshake completo).
-- 2) Inmutables una vez firmados. Sin UPDATE policies. Drafts viven en
--    canvas state (memoria), no en estas tablas.
-- 3) Tablas hijas normalizadas (no JSONB monolítico) para integridad
--    referencial con object_types y queries semánticas. BindingSource
--    sigue siendo JSONB recursivo (validado en app vía Zod) porque su
--    forma es polimórfica y composable.
-- 4) handshake_hash computado en app sobre serialización canónica;
--    DB valida formato (64 chars hex).
-- 5) Workspace-scoped RLS idéntico al patrón de action_types.
-- 6) handshake_identity_keys: hard FK a outbound binding garantiza
--    coherencia que el legacy validaba solo en UI ("merge fields must
--    also be in outbound").
--
-- Out of scope v1 (declarado, no implementado):
--   · contract='stepped'
--   · cross-OT lookups en runtime (BindingSource.kind='lookup')
--   · SHACL validations runtime (slot validations en outbound bindings)
--   · schema drift detection
--
-- Rollback
-- ────────
-- BEGIN;
--   DROP TABLE IF EXISTS public.handshake_identity_keys      CASCADE;
--   DROP TABLE IF EXISTS public.handshake_inbound_bindings   CASCADE;
--   DROP TABLE IF EXISTS public.handshake_outbound_bindings  CASCADE;
--   DROP TABLE IF EXISTS public.handshake_identity           CASCADE;
--   DROP TABLE IF EXISTS public.handshakes                   CASCADE;
-- COMMIT;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1. handshakes (snapshot inmutable, 1:1 con action_type_versions)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.handshakes (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Lineage (4 hard FKs — handshake huérfano = imposible)
  action_type_id           uuid NOT NULL REFERENCES public.action_types(id)         ON DELETE CASCADE,
  action_type_version_id   uuid NOT NULL REFERENCES public.action_type_versions(id) ON DELETE CASCADE,
  workspace_id             uuid NOT NULL REFERENCES public.workspaces(id)           ON DELETE CASCADE,
  object_type_id           uuid NOT NULL REFERENCES public.object_types(id)         ON DELETE CASCADE,

  -- Contract envelope
  contract                 text NOT NULL,
  service                  text NOT NULL,
  resource                 text NOT NULL,
  operation                text NOT NULL,

  -- Identity discriminator (denormalizado desde handshake_identity para queries)
  identity_kind            text NOT NULL,

  -- Service schema descubierto y congelado at sign-time (shape varía por servicio)
  service_schema_snapshot  jsonb NOT NULL,

  -- Policies: conflictResolution, onMissingRequired, onTypeMismatch
  policies                 jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Hash canónico SHA-256 hex sobre identity+bindings+policies+schema
  handshake_hash           char(64) NOT NULL,

  -- Audit
  signed_at                timestamptz NOT NULL DEFAULT now(),
  signed_by                text NOT NULL,

  -- Integrity
  CONSTRAINT handshakes_version_unique
    UNIQUE (action_type_version_id),
  CONSTRAINT handshakes_contract_chk
    CHECK (contract IN ('reciprocal', 'inbound', 'outbound')),
  CONSTRAINT handshakes_identity_kind_chk
    CHECK (identity_kind IN ('none', 'externalId', 'fieldMatch', 'compound', 'insertOnly')),
  CONSTRAINT handshakes_hash_format_chk
    CHECK (handshake_hash ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE public.handshakes IS
  'Fase 1 — snapshot inmutable del bridge OT↔service. 1:1 con action_type_versions. Reemplaza mapping.rows legacy.';
COMMENT ON COLUMN public.handshakes.identity_kind IS
  'Denormalizado desde handshake_identity.kind. ''none'' significa: ausencia de fila en handshake_identity.';
COMMENT ON COLUMN public.handshakes.service_schema_snapshot IS
  'Schema descubierto del servicio congelado al firmar. Shape varía por servicio (ej. Airtable: base+table+fields).';
COMMENT ON COLUMN public.handshakes.handshake_hash IS
  'SHA-256 hex (64 chars) computado en app sobre serialización canónica del handshake completo. Determina cuándo bumpear versión.';

CREATE INDEX IF NOT EXISTS handshakes_action_type_idx
  ON public.handshakes (action_type_id, signed_at DESC);
CREATE INDEX IF NOT EXISTS handshakes_workspace_signed_idx
  ON public.handshakes (workspace_id, signed_at DESC);
CREATE INDEX IF NOT EXISTS handshakes_object_type_idx
  ON public.handshakes (object_type_id);
CREATE INDEX IF NOT EXISTS handshakes_service_resource_idx
  ON public.handshakes (service, resource, operation);
CREATE INDEX IF NOT EXISTS handshakes_hash_idx
  ON public.handshakes (action_type_id, handshake_hash);


-- ──────────────────────────────────────────────────────────────────
-- 2. handshake_identity (0..1 por handshake)
-- ──────────────────────────────────────────────────────────────────
-- Ausente cuando handshakes.identity_kind = 'none' (ej. create-only).
CREATE TABLE IF NOT EXISTS public.handshake_identity (
  handshake_id  uuid PRIMARY KEY REFERENCES public.handshakes(id) ON DELETE CASCADE,
  workspace_id  uuid NOT NULL    REFERENCES public.workspaces(id) ON DELETE CASCADE,

  kind          text NOT NULL,
  -- externalId: 1 OT property que actúa como ID opaco del servicio
  ot_property   text,
  -- compound: JSONata que computa el ID a partir de N propiedades
  expression    text,
  -- futuro: deduplicationStrategy para insertOnly, etc.
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,

  CONSTRAINT handshake_identity_kind_chk
    CHECK (kind IN ('externalId', 'fieldMatch', 'compound', 'insertOnly')),
  CONSTRAINT handshake_identity_external_requires_property
    CHECK (kind <> 'externalId' OR ot_property IS NOT NULL),
  CONSTRAINT handshake_identity_compound_requires_expression
    CHECK (kind <> 'compound' OR expression IS NOT NULL)
);

COMMENT ON TABLE public.handshake_identity IS
  'Identity strategy del handshake. Ausente si handshakes.identity_kind=none.';

CREATE INDEX IF NOT EXISTS handshake_identity_workspace_idx
  ON public.handshake_identity (workspace_id);


-- ──────────────────────────────────────────────────────────────────
-- 3. handshake_outbound_bindings (OT → service request fields)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.handshake_outbound_bindings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handshake_id          uuid NOT NULL REFERENCES public.handshakes(id)  ON DELETE CASCADE,
  workspace_id          uuid NOT NULL REFERENCES public.workspaces(id)  ON DELETE CASCADE,

  service_field         text NOT NULL,
  service_native_type   text NOT NULL,
  required              boolean NOT NULL DEFAULT false,

  -- BindingSource recursivo (kind: property|static|contextual|transform|computed|lookup).
  -- Validación de shape en app (Zod). DB solo garantiza que es jsonb no-nulo.
  source                jsonb NOT NULL,

  -- SHACL overrides per-field (consume slot validations forward-compat).
  validations           jsonb,
  sort_order            integer NOT NULL DEFAULT 0,

  CONSTRAINT handshake_outbound_bindings_unique_field
    UNIQUE (handshake_id, service_field)
);

COMMENT ON TABLE public.handshake_outbound_bindings IS
  'OT → service request bindings. source es BindingSource recursivo validado en app.';
COMMENT ON COLUMN public.handshake_outbound_bindings.source IS
  'BindingSource discriminated union: property|static|contextual|transform|computed|lookup. Reemplaza las 7 estrategias legacy.';

CREATE INDEX IF NOT EXISTS handshake_outbound_bindings_handshake_idx
  ON public.handshake_outbound_bindings (handshake_id, sort_order);
CREATE INDEX IF NOT EXISTS handshake_outbound_bindings_workspace_idx
  ON public.handshake_outbound_bindings (workspace_id);


-- ──────────────────────────────────────────────────────────────────
-- 4. handshake_inbound_bindings (service response → OT property)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.handshake_inbound_bindings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handshake_id          uuid NOT NULL REFERENCES public.handshakes(id)  ON DELETE CASCADE,
  workspace_id          uuid NOT NULL REFERENCES public.workspaces(id)  ON DELETE CASCADE,

  -- Destino en el OT. FK lógico a object_type_properties.column_name
  -- (no FK física porque object_type_properties tiene PK compuesta y
  -- queremos historial estable aunque la property se renombre).
  ot_property           text NOT NULL,

  -- Tipo canónico OT esperado (uno de los 27). Permite type-checking
  -- al binding-time aunque el property mute después.
  ot_data_type          text NOT NULL,

  service_field         text NOT NULL,
  service_native_type   text NOT NULL,

  -- Consume slot inboundNormalization forward-compat.
  normalization         jsonb,
  -- BindingSource a usar si el campo no viene en la response.
  fallback              jsonb,
  sort_order            integer NOT NULL DEFAULT 0,

  CONSTRAINT handshake_inbound_bindings_unique_property
    UNIQUE (handshake_id, ot_property)
);

COMMENT ON TABLE public.handshake_inbound_bindings IS
  'Service response → OT property bindings. ot_data_type es uno de los 27 tipos canónicos.';

CREATE INDEX IF NOT EXISTS handshake_inbound_bindings_handshake_idx
  ON public.handshake_inbound_bindings (handshake_id, sort_order);
CREATE INDEX IF NOT EXISTS handshake_inbound_bindings_workspace_idx
  ON public.handshake_inbound_bindings (workspace_id);


-- ──────────────────────────────────────────────────────────────────
-- 5. handshake_identity_keys (solo cuando identity.kind = 'fieldMatch')
-- ──────────────────────────────────────────────────────────────────
-- Cada merge key DEBE existir como outbound binding del mismo handshake.
-- Hard FK a outbound binding garantiza coherencia que el legacy
-- validaba solo en UI ("merge fields must also be in outbound").
CREATE TABLE IF NOT EXISTS public.handshake_identity_keys (
  handshake_id          uuid NOT NULL REFERENCES public.handshakes(id)                  ON DELETE CASCADE,
  outbound_binding_id   uuid NOT NULL REFERENCES public.handshake_outbound_bindings(id) ON DELETE CASCADE,
  workspace_id          uuid NOT NULL REFERENCES public.workspaces(id)                  ON DELETE CASCADE,
  priority              integer NOT NULL DEFAULT 0,

  PRIMARY KEY (handshake_id, outbound_binding_id)
);

COMMENT ON TABLE public.handshake_identity_keys IS
  'Merge keys (fieldMatch identity). FK hard a outbound binding garantiza que la merge key se envía en el request.';

CREATE INDEX IF NOT EXISTS handshake_identity_keys_handshake_idx
  ON public.handshake_identity_keys (handshake_id, priority);
CREATE INDEX IF NOT EXISTS handshake_identity_keys_workspace_idx
  ON public.handshake_identity_keys (workspace_id);


-- ──────────────────────────────────────────────────────────────────
-- 6. RLS — workspace-scoped, paradigma idéntico a action_types.
-- ──────────────────────────────────────────────────────────────────
-- Solo SELECT + INSERT. Sin UPDATE ni DELETE policies (snapshots
-- inmutables por diseño). Limpieza solo por CASCADE desde
-- action_types / workspaces / action_type_versions.

ALTER TABLE public.handshakes                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handshake_identity          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handshake_outbound_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handshake_inbound_bindings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handshake_identity_keys     ENABLE ROW LEVEL SECURITY;

-- handshakes
DROP POLICY IF EXISTS handshakes_select ON public.handshakes;
CREATE POLICY handshakes_select ON public.handshakes
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS handshakes_insert ON public.handshakes;
CREATE POLICY handshakes_insert ON public.handshakes
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- handshake_identity
DROP POLICY IF EXISTS handshake_identity_select ON public.handshake_identity;
CREATE POLICY handshake_identity_select ON public.handshake_identity
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS handshake_identity_insert ON public.handshake_identity;
CREATE POLICY handshake_identity_insert ON public.handshake_identity
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- handshake_outbound_bindings
DROP POLICY IF EXISTS handshake_outbound_bindings_select ON public.handshake_outbound_bindings;
CREATE POLICY handshake_outbound_bindings_select ON public.handshake_outbound_bindings
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS handshake_outbound_bindings_insert ON public.handshake_outbound_bindings;
CREATE POLICY handshake_outbound_bindings_insert ON public.handshake_outbound_bindings
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- handshake_inbound_bindings
DROP POLICY IF EXISTS handshake_inbound_bindings_select ON public.handshake_inbound_bindings;
CREATE POLICY handshake_inbound_bindings_select ON public.handshake_inbound_bindings
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS handshake_inbound_bindings_insert ON public.handshake_inbound_bindings;
CREATE POLICY handshake_inbound_bindings_insert ON public.handshake_inbound_bindings
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- handshake_identity_keys
DROP POLICY IF EXISTS handshake_identity_keys_select ON public.handshake_identity_keys;
CREATE POLICY handshake_identity_keys_select ON public.handshake_identity_keys
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS handshake_identity_keys_insert ON public.handshake_identity_keys;
CREATE POLICY handshake_identity_keys_insert ON public.handshake_identity_keys
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

COMMIT;
