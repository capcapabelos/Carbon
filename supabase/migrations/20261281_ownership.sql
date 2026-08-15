-- ═══════════════════════════════════════════════════════════════════
-- 20261281_ownership.sql
--
-- ⭐⭐⭐ G·5 · LA PROPIEDAD — la respuesta a «¿quién tiene derecho a este GRANT?»
-- Vocabulario y decisión: lib/governance/privilege.ts (`OWNERSHIP`, `decideGrantAuthority`)
--
-- No crea tabla ni columna: `OWNERSHIP` es un privilegio como los demás, y por eso
-- viaja por la maquinaria que ya existe —la vista `principal_grants`, la resolución
-- de TypeScript, la API de gestión y el evento de acceso— sin plano paralelo.
-- La alternativa (`datasets.owner_role`) habría dejado DOS fuentes de verdad sobre
-- quién manda, y la vista no vería una de ellas.
--
-- ── ⛔⛔ LO QUE ESTA MIGRACIÓN ARREGLA, Y QUE NO SE VEÍA ─────────────
-- `20261269_privilege_chain.sql` puso este CHECK:
--
--     CHECK (privilege ~ '^(WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+$')
--
-- **`OWNERSHIP` no casa con él.** Sin tocarlo, el privilegio existiría en
-- TypeScript, pasaría `assertGrantable`, la API devolvería 201… y la base lo
-- rechazaría con un `23514`. Es exactamente el fallo que aquella misma migración
-- describe en su cabecera —«el mismo conocimiento en dos lenguajes»— cometido por
-- ella. Y no había test que lo vigilara, aunque el comentario afirmaba que sí:
-- ⇒ se añade aquí el guardián de verdad (`privilege.test.ts`, PRIVILEGE_NAME_PATTERN).
-- 🪤 **Un comentario que promete un test NO es un test.**
--
-- ── EXCLUSIVIDAD ───────────────────────────────────────────────────
-- Un securable tiene como mucho UN dueño. Dos dueños no es un permiso más ancho:
-- es una pregunta sin respuesta —«¿a quién le pido permiso?»—. Lo garantiza un
-- índice único PARCIAL, que sólo restringe las filas de `OWNERSHIP` y deja el
-- resto del plano aditivo como estaba.
--
-- ⚠️ La clave del índice NO incluye `catalog_role_id`: si lo incluyera, dos roles
--    podrían ser dueños del mismo objeto y el índice no impediría nada. La
--    unicidad es por SECURABLE, que es justo lo que hace exclusivo al privilegio.
--
-- Idempotente. Rollback:
--   DROP INDEX IF EXISTS public.uq_privilege_grants_ownership;
--   ALTER TABLE public.privilege_grants DROP CONSTRAINT IF EXISTS privilege_grants_privilege_check;
--   ALTER TABLE public.privilege_grants ADD CONSTRAINT privilege_grants_privilege_check
--     CHECK (privilege ~ '^(WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+$');
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. El CHECK, ampliado para admitir el privilegio sin prefijo de securable
--
--    `OWNERSHIP` se nombra en singular y sin prefijo A PROPÓSITO: es el mismo
--    privilegio en los cuatro niveles (`grantableOn: ANY`), y un
--    `TABLE_OWNERSHIP` / `SCHEMA_OWNERSHIP` obligaría a traducir el nivel al
--    nombre — la clase de duplicación que ya cuesta una fase cada vez.
--    Sigue siendo un PATRÓN, no una lista: los ~42 nombres viven en TypeScript.
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  ALTER TABLE public.privilege_grants
    DROP CONSTRAINT IF EXISTS privilege_grants_privilege_check;
  ALTER TABLE public.privilege_grants
    ADD CONSTRAINT privilege_grants_privilege_check
    CHECK (privilege ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+|OWNERSHIP)$');
END;
$$;

-- ──────────────────────────────────────────────────────────────────
-- 2. La exclusividad: un securable, un dueño
-- ──────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS uq_privilege_grants_ownership
  ON public.privilege_grants (workspace_id, securable_kind, securable_id)
  WHERE privilege = 'OWNERSHIP';

COMMENT ON INDEX public.uq_privilege_grants_ownership IS
  'G·5 · OWNERSHIP es EXCLUSIVO: un securable tiene como mucho un catalog role dueño. '
  'Declarado también en lib/governance/privilege.ts (EXCLUSIVE_PRIVILEGES) para que la '
  'puerta pueda rechazar antes con un motivo legible en vez de traducir un 23505.';

-- ──────────────────────────────────────────────────────────────────
-- 3. Auto-verificación — se PRUEBA lo que se acaba de declarar, contra la base,
--    en vez de confiar en que el DDL hizo lo que dice.
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
    FROM pg_constraint
   WHERE conrelid = 'public.privilege_grants'::regclass
     AND conname  = 'privilege_grants_privilege_check';

  IF def IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: el CHECK de privilege desapareció';
  END IF;
  IF def NOT LIKE '%OWNERSHIP%' THEN
    RAISE EXCEPTION 'auto-verificación: el CHECK sigue sin admitir OWNERSHIP — %', def;
  END IF;

  -- Y que el patrón de verdad acepta lo que tiene que aceptar y rechaza lo demás.
  IF NOT ('OWNERSHIP'      ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+|OWNERSHIP)$')
  OR NOT ('TABLE_READ_DATA' ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+|OWNERSHIP)$')
  OR     ('OWNERSHIP_X'     ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+|OWNERSHIP)$')
  OR     ('ownership'       ~ '^((WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+|OWNERSHIP)$') THEN
    RAISE EXCEPTION 'auto-verificación: el patrón de privilegio no discrimina bien';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = 'uq_privilege_grants_ownership'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta el índice de exclusividad de OWNERSHIP';
  END IF;

  RAISE NOTICE 'G·5 · OWNERSHIP admitido por el CHECK y declarado EXCLUSIVO por índice';
END;
$$;

NOTIFY pgrst, 'reload schema';
