-- ═══════════════════════════════════════════════════════════════════
-- scripts/sdk-audit-rpc-shadowing.sql
--
-- Profiláctico para el bug-class de "column reference is ambiguous"
-- que vimos en sdk_commit_dataset_transaction (20260620 → fixed in
-- 20260632).
--
-- Causa-raíz del patrón:
--   CREATE FUNCTION ... RETURNS TABLE (col_x ...) ...
--   AS $$
--   BEGIN
--     ... WHERE col_x = ...   ← shadowing entre OUT param y columna
--   END;
--   $$;
--
-- Postgres 14+ con plpgsql.variable_conflict='error' (default) lo
-- rechaza en runtime. Versiones más antiguas hacían silent-resolve.
--
-- Esta query lista TODAS las funciones plpgsql del schema public que
-- tienen un RETURNS TABLE — son las únicas susceptibles de shadowing.
-- Para cada una, devuelve los nombres de los OUT params y el cuerpo,
-- para que tú (o yo) revisemos manualmente si alguno aparece sin
-- alias en el body.
--
-- Cómo usar:
--   1. Ejecuta la query.
--   2. Para cada fila, busca en `body` referencias a los nombres de
--      `out_columns`. Si aparecen sin un alias delante (ej. `id`,
--      `transaction_id`, no `t.id` ni `dr.transaction_id`) en una
--      cláusula WHERE/SELECT/INSERT/UPDATE → riesgo confirmado.
--   3. Pásame el `proname` y escribo la migración de alias-fix.
--
-- Cuándo re-correrla:
--   · Después de cada nueva migración que añada una RPC.
--   · Antes de upgrade de versión mayor de Postgres / Supabase.
-- ═══════════════════════════════════════════════════════════════════

SELECT
  p.proname                                AS function_name,
  pg_get_function_arguments(p.oid)         AS in_args,
  pg_get_function_result(p.oid)            AS returns,
  -- Extract just the OUT-table column names so you can grep them in body
  regexp_replace(
    pg_get_function_result(p.oid),
    '^TABLE\((.*)\)$', '\1'
  )                                        AS out_columns,
  pg_get_functiondef(p.oid)                AS body
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
  AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
  AND pg_get_function_result(p.oid) LIKE 'TABLE(%'
ORDER BY p.proname;
