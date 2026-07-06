-- ═══════════════════════════════════════════════════════════════════
-- 20260706_user_credentials_multi_instance.sql
--
-- Data Gateway · permite múltiples credenciales del mismo service_type
-- por usuario (p. ej. 2 fuentes Postgres con credenciales distintas).
--
-- `user_credentials` tenía DOS constraints únicas simultáneas:
--   user_credentials_user_service_unique               UNIQUE (created_by, service_type)
--   user_credentials_user_id_service_type_credential_type_key
--                                                        UNIQUE (created_by, service_type, credential_type)
--
-- La primera bloqueaba directamente `connect/route.ts` (upsert con
-- onConflict 'created_by,service_type'): crear un 2º source del mismo tipo
-- pisaba la credencial existente en vez de insertar una fila nueva.
--
-- CORRECCIÓN sobre el intento anterior: se pensó que la segunda (3
-- columnas) podía dejarse intacta porque solo la usaba
-- `app/api/credentials/route.ts` (CRUD del canvas legacy). Eso resultó
-- falso — `credential_type` es un valor FIJO por service_type (p. ej.
-- postgresql siempre es 'postgresApi', ver CREDENTIAL_SERVICES en
-- connect/route.ts), así que dos sources Postgres cualesquiera comparten
-- el mismo `credential_type` y colisionan también contra la constraint de
-- 3 columnas (visto en producción: "duplicate key value violates unique
-- constraint user_credentials_user_id_service_type_credential_type_key").
-- Ambas constraints deben desaparecer.
--
-- Para no perder el invariante "1 credencial por (usuario, tipo,
-- credential_type)" que el canvas legacy sigue asumiendo,
-- `app/api/credentials/route.ts` dejó de depender del upsert de la DB y
-- ahora hace un find-then-write explícito (SELECT por esas 3 columnas →
-- UPDATE por id si existe, INSERT si no) — el invariante pasa a ser
-- responsabilidad de la aplicación, no de la constraint.
--
-- Idempotente (IF EXISTS).
--
-- Rollback (NOT recomendado — reintroduce el bug de sobrescritura):
--   ALTER TABLE public.user_credentials
--     ADD CONSTRAINT user_credentials_user_service_unique
--     UNIQUE (created_by, service_type);
--   ALTER TABLE public.user_credentials
--     ADD CONSTRAINT user_credentials_user_id_service_type_credential_type_key
--     UNIQUE (created_by, service_type, credential_type);
--   -- (ambas fallan si para entonces ya existen filas duplicadas)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.user_credentials
  DROP CONSTRAINT IF EXISTS user_credentials_user_service_unique;

ALTER TABLE public.user_credentials
  DROP CONSTRAINT IF EXISTS user_credentials_user_id_service_type_credential_type_key;
