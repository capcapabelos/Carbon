-- 20261264_view_output_schema.sql
--
-- M5 · N4 · EL ESQUEMA DE SALIDA DE UNA VISTA — el campo que M4 dejó pendiente.
--
-- M4 adoptó la forma del Iceberg View Spec y se dejó fuera un campo con su motivo
-- escrito: *«`schema-id` de la vista (el spec lo pide en la versión): exige calcular el
-- esquema de salida del cuerpo, que es preguntarle al motor. Va a M5»*.
--
-- Y aquí M5 le pone la frontera que faltaba, que es lo que lo desbloquea sin romper su
-- propio gate («ninguna llamada al motor por metadata»):
--
--   ⭐ Al motor se le pregunta al ESCRIBIR, una vez, y lo que dice se PERSISTE.
--      Nunca al LEER.
--
-- No es una excepción de conveniencia: es literalmente lo que hace el spec, donde el
-- `schema-id` de una versión lo calcula el motor que la creó y viaja DENTRO de la
-- versión inmutable. Un hecho derivado y sellado no es una pregunta recurrente.
--
-- Medido antes de escribir esto (`scripts/dataspaces/m5-n4-huecos.ts`):
--   92 tablas legibles · 0 sin columnas
--   13 tablas sin materializar · 13 sin columnas  ← correcto, no hay tabla detrás (N3)
--    1 vista · 1 SIN esquema de salida            ← el hueco entero es esta fila
--
-- Sólo AÑADE columnas nullable. No reescribe ni borra nada.

-- ── Las columnas del spec ───────────────────────────────────────────────────
ALTER TABLE dataset_view_versions
  ADD COLUMN IF NOT EXISTS schema    jsonb,
  ADD COLUMN IF NOT EXISTS schema_id integer;

COMMENT ON COLUMN dataset_view_versions.schema IS
  'Iceberg View Spec · esquema de SALIDA del cuerpo, calculado por el motor AL CREAR la version y sellado con ella. [{name,type,nullable}], la misma forma que datasets.schema.';
COMMENT ON COLUMN dataset_view_versions.schema_id IS
  'Iceberg View Spec · identifica el esquema de esta version. Dos versiones cuyo cuerpo cambia SIN cambiar la salida comparten schema_id: es el version_id de la primera que lo introdujo.';

-- `datasets.view_schema_id` = el schema-id de la version VIGENTE, para no tener que
-- ir a buscarlo al historial en cada lectura. El esquema en si vive en
-- `datasets.schema`, que es de donde ya lo leen `information_schema` y `DESCRIBE` —
-- no se duplica la forma, solo el puntero.
ALTER TABLE datasets
  ADD COLUMN IF NOT EXISTS view_schema_id integer;

COMMENT ON COLUMN datasets.view_schema_id IS
  'M5 N4 · schema-id de la version vigente de la vista. NULL en una tabla. El esquema en si esta en datasets.schema.';

-- ── Auto-verificacion ───────────────────────────────────────────────────────
-- La leccion de la demolicion del plano PG: no basta con que el comando no falle, hay
-- que mirar el RESULTADO. Un `ADD COLUMN IF NOT EXISTS` sobre una tabla que no existe
-- no da error: no hace nada.
DO $$
DECLARE
  n_ver integer;
  n_ds  integer;
BEGIN
  SELECT count(*) INTO n_ver
    FROM information_schema.columns
   WHERE table_name = 'dataset_view_versions'
     AND column_name IN ('schema', 'schema_id');

  SELECT count(*) INTO n_ds
    FROM information_schema.columns
   WHERE table_name = 'datasets'
     AND column_name = 'view_schema_id';

  IF n_ver <> 2 OR n_ds <> 1 THEN
    RAISE EXCEPTION
      'migracion 20261264 NO aplico: dataset_view_versions tiene %/2 columnas nuevas y datasets %/1',
      n_ver, n_ds;
  END IF;

  RAISE NOTICE '20261264 OK · dataset_view_versions +2 columnas · datasets +1';
END $$;
