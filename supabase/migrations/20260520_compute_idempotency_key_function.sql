-- ═══════════════════════════════════════════════════════════════════
-- 20260520_compute_idempotency_key_function.sql
--
-- Fase 2 — Función canónica para componer el idempotency_key.
--
-- Patrón idéntico a `compute_action_type_config_hash` (Fase 1):
-- single source of truth en SQL, IMMUTABLE, extensions.digest vía
-- pgcrypto, search_path defensivo.
--
-- Composición
-- ───────────
-- Un único SHA-256 sobre un jsonb canónico con keys fijas:
--
--   {
--     "v": <action_type_version_id>,            -- uuid → text (o vacío)
--     "p": <raw_params canonicalizado>,         -- jsonb
--     "u": <upstream_item canonicalizado>,      -- jsonb (o null jsonb)
--     "k": <user_key crudo del header>          -- text (o vacío)
--   }
--
-- Why jsonb:
--   Postgres almacena jsonb con keys ordenadas shortlex internamente,
--   y `::text` emite salida determinista. Mismo input → mismo hash.
--
-- Why excluimos contextuales (current_user, current_date):
--   Son auditoría, no intent. Los aplica applyInputMapping DESPUÉS
--   del hash; incluirlos rompería el determinismo (current_date
--   cambia cada segundo).
--
-- Why un payload_hash separado:
--   El caller también puede querer calcular sólo el payload para
--   diagnóstico. `compute_canonical_payload_hash` es una segunda
--   función auxiliar (mismo shape menos version_id).
--
-- Rollback
--   DROP FUNCTION IF EXISTS public.compute_idempotency_key(uuid, jsonb, jsonb, text);
--   DROP FUNCTION IF EXISTS public.compute_canonical_payload_hash(jsonb, jsonb);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Hash sólo del payload (rawParams + upstreamItem)
-- ──────────────────────────────────────────────────────────────────
-- Aislable del key completo → permite auditar "dos ejecuciones con
-- el mismo intent pero diferentes versions".
CREATE OR REPLACE FUNCTION public.compute_canonical_payload_hash(
  raw_params jsonb,
  upstream   jsonb
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, extensions, pg_catalog
AS $$
  SELECT encode(
    extensions.digest(
      jsonb_build_object(
        'p', COALESCE(raw_params, '{}'::jsonb),
        'u', COALESCE(upstream,   'null'::jsonb)
      )::text,
      'sha256'
    ),
    'hex'
  );
$$;

COMMENT ON FUNCTION public.compute_canonical_payload_hash(jsonb, jsonb) IS
  'Hash canónico SHA-256 (64 hex) del par (rawParams, upstreamItem). Determinístico e IMMUTABLE. Base del idempotency_key. Fase 2.';

-- ──────────────────────────────────────────────────────────────────
-- Idempotency key compuesto (version + payload + user_key)
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.compute_idempotency_key(
  version_id uuid,
  raw_params jsonb,
  upstream   jsonb,
  user_key   text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, extensions, pg_catalog
AS $$
  SELECT encode(
    extensions.digest(
      jsonb_build_object(
        'v', COALESCE(version_id::text, ''),
        'p', COALESCE(raw_params, '{}'::jsonb),
        'u', COALESCE(upstream,   'null'::jsonb),
        'k', COALESCE(user_key, '')
      )::text,
      'sha256'
    ),
    'hex'
  );
$$;

COMMENT ON FUNCTION public.compute_idempotency_key(uuid, jsonb, jsonb, text) IS
  'Idempotency key SHA-256 (64 hex) canónico: version_id + rawParams + upstreamItem + opcional user_key. Determinístico e IMMUTABLE. Single source of truth de dedupe. Fase 2.';

COMMIT;
