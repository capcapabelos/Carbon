// lib/warehouse/query/plan-corpus.ts
// ============================================================================
// ⭐⭐ P·1 · EL CORPUS DE SENTENCIAS del lector de planes.
// ============================================================================
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §6 (P·1/P·2).
// Lo captura `scripts/bridge/p1-capturar-fixtures.ts` → `plan-fixtures.json`.
//
// ── ⭐ POR QUÉ NINGÚN OBJETO DE ESTE CORPUS NECESITA EXISTIR ─────────────────
//
// Porque se lee el plan **PARSED**, que NO resuelve nombres (§3 del approach). Medido
// en P·0·b: `EXPLAIN EXTENDED SELECT * FROM main.default.no_existe_jamas` devuelve su
// sección parsed igual, con `'UnresolvedRelation [main, default, no_existe_jamas]`.
//
// ⇒ El corpus es **portátil y barato**: no hay que sembrar tablas, ni permisos, ni
// limpiar nada. Y lo que mide es exactamente lo que la puerta necesita saber ANTES de
// que Index diga si eso existe y de quién es.
//
// ── LO QUE ESTE CORPUS TIENE QUE DEMOSTRAR ───────────────────────────────────
//
// No es cobertura de sintaxis —para eso están C2 y C3—. Es la lista de casos donde
// **mirar el texto se equivocó**, y por tanto donde el plan tiene que ganar:
//
//   · un literal que contiene la palabra `FROM`      (M2c: reescribía dentro de cadenas)
//   · un comentario que contiene `FROM`              (`stripSqlComments` mutilaba queries)
//   · una CTE homónima del destino de un DELETE      (capturaba el destino, en silencio)
//   · un prólogo `WITH` antes de un DML              (el ancla `^` no lo veía)
//   · un destino ya cualificado                      (se cualificaba dos veces)
//   · una función de tabla en posición de tabla      (H5: leía el object store)
//   · un nombre que no existe                        (debe NOMBRARSE, no fallar)
//
// ── `confianza`, otra vez ────────────────────────────────────────────────────
//
// Mismo mecanismo que en C2/C3, y por el mismo motivo medido: allí **siete esperados
// autorizados a mano estaban mal**. Un desacuerdo con un `provisional` no acusa al
// lector: pide autorizar el esperado.

import type { HechosDelPlan } from './plan-facts';

export interface CasoDelPlan {
  id: string;
  sql: string;
  /** `null` = el motor debe RECHAZARLA (sintaxis inválida). */
  espera: HechosDelPlan | null;
  confianza: 'estandar' | 'provisional';
  porque: string;
}

/** Azúcar para no repetir los campos vacíos en cada lectura. */
const lee = (referencias: string[][], extra: Partial<HechosDelPlan> = {}): HechosDelPlan => ({
  verbo: 'SELECT', destino: null, privilegiosRequeridos: null, argumentos: null,
  referencias, funcionesDeTabla: [], ...extra,
});

// ⭐ Los 9 esperados que nacieron `provisional` se PROMOVIERON a `estandar` el
// 2026-08-11 tras medirlos contra las fixtures: los nueve casaron. La promoción es por
// medición, nunca por conveniencia — y el test es estricto también con ellos, porque un
// test blando con los provisionales sería no tenerlos.
export const PLAN_CORPUS: CasoDelPlan[] = [
  // ── lecturas básicas ──────────────────────────────────────────────────────
  {
    id: 'select-pelado', sql: 'SELECT * FROM diets',
    espera: lee([['diets']]), confianza: 'estandar',
    porque: 'El nombre pelado es lo que el usuario teclea. Debe salir tal cual: quien lo cualifica es la puerta, no el lector.',
  },
  {
    id: 'select-cualificado', sql: 'SELECT * FROM main.default.diets',
    espera: lee([['main', 'default', 'diets']]), confianza: 'estandar',
    porque: 'La FQN sale PARTIDA. Hoy `rewriteDottedFromRefs` la colapsa al último segmento con una regex y pierde la coordenada.',
  },
  {
    id: 'select-backtick', sql: 'SELECT * FROM main.default.`mi tabla`',
    espera: lee([['main', 'default', 'mi tabla']]), confianza: 'estandar',
    porque: 'El backtick es el identificador de Carbon SQL (§4·2 del contrato). El espacio dentro del nombre es lo que rompe cualquier escáner por palabras.',
  },
  {
    id: 'select-join', sql: 'SELECT * FROM ventas v JOIN clientes c ON v.id = c.id',
    espera: lee([['ventas'], ['clientes']]), confianza: 'estandar',
    porque: 'Dos referencias, y los ALIAS (`v`, `c`) no son tablas.',
  },
  {
    id: 'select-coma', sql: 'SELECT * FROM ventas, clientes',
    espera: lee([['ventas'], ['clientes']]), confianza: 'estandar',
    porque: 'La lista con coma es el caso que `extractTableNames` no veía (sólo miraba tras FROM/JOIN) y que motivó `scanTableRefs`.',
  },
  {
    id: 'select-union', sql: 'SELECT a FROM t1 UNION ALL SELECT a FROM t2',
    espera: lee([['t1'], ['t2']]), confianza: 'estandar',
    porque: 'Las dos ramas cuentan.',
  },
  {
    id: 'select-subconsulta', sql: 'SELECT * FROM (SELECT id FROM interna) x',
    espera: lee([['interna']]), confianza: 'estandar',
    porque: 'La tabla está anidada; el alias exterior no es una tabla.',
  },

  // ── ⭐ donde MIRAR EL TEXTO se equivocó ───────────────────────────────────
  {
    id: 'literal-que-parece-tabla', sql: "SELECT 'FROM ventas' AS s FROM diets",
    espera: lee([['diets']]), confianza: 'estandar',
    porque: '⭐⭐ El fallo de M2c, verificado en producción: la sustitución por texto reescribía DENTRO del literal. No fallaba: MENTÍA. Un plan no puede confundir un literal con una relación.',
  },
  {
    id: 'comentario-con-from', sql: 'SELECT 1 AS n -- FROM ventas\nFROM diets',
    espera: lee([['diets']]), confianza: 'estandar',
    porque: '⭐ `stripSqlComments` truncaba TODA query interna cuyo literal llevara `--`. El motor no tiene ese problema.',
  },
  {
    id: 'comentario-bloque', sql: 'SELECT 1 /* FROM ventas */ FROM diets',
    espera: lee([['diets']]), confianza: 'estandar',
    porque: 'La variante en bloque del anterior.',
  },
  {
    id: 'cte-simple', sql: 'WITH x AS (SELECT * FROM base) SELECT * FROM x',
    espera: lee([['base']]), confianza: 'estandar',
    porque: '⭐ `x` es una CTE, NO una tabla del Warehouse: no debe aparecer en referencias. Es lo que hace hoy `extractCteNames` con una regex que no reconoce nombres citados.',
  },
  {
    id: 'cte-citada', sql: 'WITH `mi cte` AS (SELECT * FROM base) SELECT * FROM `mi cte`',
    espera: lee([['base']]), confianza: 'estandar',
    porque: 'La CTE citada con backtick: hasta C1, `extractCteNames` no la reconocía y su '
      + 'nombre se tomaba por una tabla. ✅ MEDIDO: el plan la declara SIN comillas en su '
      + 'propio nodo (`CTE [mi cte]`), así que el problema del citado desaparece — no hay '
      + 'nada que des-citar.',
  },
  {
    id: 'cte-multiple', sql: 'WITH a AS (SELECT * FROM t1), b AS (SELECT * FROM a) SELECT * FROM b',
    espera: lee([['t1']]), confianza: 'estandar',
    porque: '`b` referencia a `a`, que es otra CTE. Sólo `t1` es del Warehouse. ✅ MEDIDO: '
      + 'el plan declara **las dos** en un solo nodo (`CTE [a, b]`), así que el encadenado '
      + '—donde un lector ingenuo se equivoca— no requiere seguir la cadena.',
  },

  // ── funciones de tabla · el vector H5 ─────────────────────────────────────
  {
    id: 'tvf-prohibida', sql: "SELECT * FROM read_parquet('s3://ajeno/x.parquet')",
    espera: lee([], { funcionesDeTabla: ['read_parquet'] }), confianza: 'estandar',
    porque: '⭐⭐ H5: leería el object store con la llave compartida por una query que la puerta daba por buena. El plan la separa NATIVAMENTE (`UnresolvedTableValuedFunction`) — 95 líneas escritas a mano dejan de hacer falta.',
  },
  {
    id: 'tvf-permitida', sql: 'SELECT * FROM generate_series(1, 3)',
    espera: lee([], { funcionesDeTabla: ['generate_series'] }), confianza: 'estandar',
    porque: 'Un generador puro. El lector NO decide si está permitida: sólo la nombra. La lista blanca es política de la puerta.',
  },
  {
    id: 'tvf-mezclada', sql: "SELECT * FROM ventas, read_parquet('s3://x/y')",
    espera: lee([['ventas']], { funcionesDeTabla: ['read_parquet'] }), confianza: 'estandar',
    porque: 'El caso REAL de H5: la función escondida tras una coma, en una query que además toca una tabla legítima.',
  },

  // ── escrituras ────────────────────────────────────────────────────────────
  {
    id: 'update-pelado', sql: 'UPDATE diets SET kcal = 1 WHERE id = 2',
    espera: lee([['diets']], { argumentos: "[assignment('kcal, 1)], ('id = 2)", verbo: 'UPDATE', destino: ['diets'], privilegiosRequeridos: ['UPDATE'] }),
    confianza: 'estandar',
    porque: 'El destino y el privilegio, los dos del plan. Hoy el destino lo saca `extractDmlTarget` y el privilegio no lo sabe nadie.',
  },
  {
    id: 'update-cualificado', sql: 'UPDATE main.default.diets SET kcal = 1 WHERE id = 2',
    espera: lee([['main', 'default', 'diets']], { argumentos: "[assignment('kcal, 1)], ('id = 2)", verbo: 'UPDATE', destino: ['main', 'default', 'diets'], privilegiosRequeridos: ['UPDATE'] }),
    confianza: 'estandar',
    porque: '⭐ El destino YA cualificado. Es la regresión que llegó a producción: `qualifyWriteTarget` lo cualificaba otra vez → `main.default.main.default.diets`.',
  },
  {
    id: 'delete-simple', sql: 'DELETE FROM diets WHERE id = 2',
    espera: lee([['diets']], { argumentos: "('id = 2)", verbo: 'DELETE', destino: ['diets'], privilegiosRequeridos: ['DELETE'] }),
    confianza: 'estandar',
    porque: 'El caso base del borrado.',
  },
  {
    id: 'delete-igualdad-negada', sql: "DELETE FROM diets WHERE nombre <> 'x'",
    espera: lee([['diets']], { argumentos: "NOT ('nombre = x)", verbo: 'DELETE', destino: ['diets'], privilegiosRequeridos: ['DELETE'] }),
    confianza: 'estandar',
    porque: '⭐⭐ **La sentencia de P·6.** Es la que borra las filas NULL sin decirlo (C3). Aquí sólo se capturan sus hechos; que el PREDICADO sea legible en el plan es lo que decidirá si P·6 puede mitigar.',
  },
  {
    id: 'cte-antes-de-dml', sql: 'WITH x AS (SELECT 1 AS n) UPDATE diets SET kcal = 1 WHERE id = 2',
    espera: lee([['diets']], { argumentos: "[assignment('kcal, 1)], ('id = 2)", verbo: 'UPDATE', destino: ['diets'], privilegiosRequeridos: ['UPDATE'] }),
    confianza: 'estandar',
    porque: '⭐ El prólogo que el ancla `^` de `qualifyWriteTarget` no veía, y que la dejaba '
      + 'devolver el SQL intacto EN SILENCIO. ✅ MEDIDO: el `UpdateTable` cuelga del nodo '
      + '`CTE [x]` como su CUERPO, a primer nivel. ⇒ **el prólogo deja de ser un problema '
      + 'de posición en una cadena y pasa a ser un nodo más del árbol** — que es, en una '
      + 'línea, por qué este approach existe.',
  },
  {
    id: 'cte-homonima-del-destino', sql: 'WITH diets AS (SELECT 1 AS id) DELETE FROM diets WHERE id = 1',
    espera: null,
    confianza: 'estandar',
    porque: '⭐⭐ El bug SILENCIOSO de la semana: la CTE homónima capturaba el destino del '
      + 'DELETE. ✅ MEDIDO 2026-08-11 y **ya no es silencioso**: Spark 4.1.2 lo rechaza con '
      + '`[INTERNAL_ERROR] Unexpected table relation`. ⭐⭐ Pero destapó algo más grande: '
      + '`EXPLAIN` **tiene éxito y devuelve el error como TEXTO** — ni ParseException ni '
      + 'plan. Es el tercer desenlace, y el peligroso: un lector que ahí devolviera «sin '
      + 'hechos» dejaría pasar una query que aparenta no tocar nada. **Fixture negativa a '
      + 'propósito: el lector TIENE que rechazarla.**',
  },
  {
    id: 'merge', sql: 'MERGE INTO destino d USING origen o ON d.id = o.id WHEN MATCHED THEN UPDATE SET d.v = o.v',
    espera: lee([['destino'], ['origen']], { argumentos: "('d.id = 'o.id), [updateaction(None, assignment('d.v, 'o.v), false)], false", verbo: 'MERGE', destino: ['destino'], privilegiosRequeridos: ['UPDATE'] }),
    confianza: 'estandar',
    porque: '⚠️ El MERGE tiene destino Y origen. Cuál sea el privilegio declarado con sólo un WHEN MATCHED es justo lo que hay que medir.',
  },
  // ── ⭐⭐⭐ P·5 · EL DDL DE ESQUEMA — el verbo que el editor rechazaba ──────
  //
  // `ALTER TABLE … ADD COLUMN` daba 403 con «tu sentencia no declara un destino
  // reconocible», y la sentencia lo declaraba perfectamente: la lista de cinco verbos
  // no sabía leerlo. El plan sí, pero con DOS diferencias que hay que fijar aquí:
  //
  //   · nombra su tabla con `UnresolvedTable`, no con `UnresolvedRelation`;
  //   · y **NO lleva anotación de privilegio** — el motor sólo la emite en escrituras
  //     de datos. Que no diga nada NO es que diga «lectura».
  {
    id: 'alter-add-column', sql: 'ALTER TABLE main.default.diets ADD COLUMN test STRING',
    espera: lee([['main', 'default', 'diets']], {
      argumentos: '[qualifiedcoltype(None, test, StringType, true, None, None, None)]',
      verbo: 'ALTER_SCHEMA', destino: ['main', 'default', 'diets'],
    }),
    confianza: 'estandar',
    porque: '⭐⭐ El verbo que el owner pidió. La tabla tiene que salir en `referencias` (o la puerta autorizaría a ciegas) Y en `destino` (o no habría qué autorizar).',
  },
  {
    id: 'alter-drop-column', sql: 'ALTER TABLE diets DROP COLUMN test',
    espera: lee([['diets']], {
      argumentos: '[unresolvedfieldname(test)], false',
      verbo: 'ALTER_SCHEMA', destino: ['diets'],
    }),
    confianza: 'estandar',
    porque: 'El simétrico destructivo: quitar una columna es el caso donde una copia rancia en Index duele más, porque la UI seguiría ofreciéndola.',
  },
  {
    id: 'alter-rename-column', sql: 'ALTER TABLE diets RENAME COLUMN a TO b',
    espera: lee([['diets']], {
      argumentos: 'unresolvedfieldname(a), b',
      verbo: 'ALTER_SCHEMA', destino: ['diets'],
    }),
    confianza: 'estandar',
    porque: 'Comparte verbo con los otros dos a propósito: para la puerta plantean la MISMA pregunta y exigen la MISMA reconciliación.',
  },

  // ── ⭐⭐⭐ P·3 · EL PRIVILEGIO COMPUESTO ──────────────────────────────────
  //
  // Los dos casos que P·1 destapó midiendo el motor real: hay escrituras que declaran
  // MÁS DE UN privilegio, separados por coma. Mientras el lector los cortaba en la
  // primera coma, un `INSERT OVERWRITE` se reportaba como un `INSERT` a secas y **el
  // borrado desaparecía del parte**. Con el lector auditando eso era un dato incompleto;
  // en cuanto MANDE, es conceder lo que nadie miró.
  {
    id: 'insert-overwrite', sql: 'INSERT OVERWRITE destino SELECT * FROM origen',
    espera: lee([['destino'], ['origen']], {
      argumentos: "'UnresolvedRelation [destino], [__required_write_privileges__=INSERT,DELETE], false, true, false, false",
      verbo: 'INSERT', destino: ['destino'], privilegiosRequeridos: ['INSERT', 'DELETE'],
    }),
    confianza: 'estandar',
    porque: '⭐⭐ El motor declara **INSERT,DELETE**: un overwrite BORRA, y quien autorice sólo el INSERT está autorizando un borrado sin verlo.',
  },
  {
    id: 'merge-con-insert',
    sql: 'MERGE INTO destino d USING origen o ON d.id = o.id WHEN MATCHED THEN UPDATE SET d.v = o.v WHEN NOT MATCHED THEN INSERT *',
    espera: lee([['destino'], ['origen']], {
      argumentos: "('d.id = 'o.id), [updateaction(None, assignment('d.v, 'o.v), false)], [insertstaraction(None)], false",
      verbo: 'MERGE', destino: ['destino'], privilegiosRequeridos: ['UPDATE', 'INSERT'],
    }),
    confianza: 'estandar',
    porque: '⭐ El MERGE con `WHEN NOT MATCHED` declara **UPDATE,INSERT** — y el de arriba, sin esa cláusula, sólo UPDATE. El privilegio depende de las RAMAS del merge, no del verbo.',
  },
  {
    id: 'insert-values', sql: 'INSERT INTO diets VALUES (1, 2)',
    espera: lee([['diets']], { argumentos: "'UnresolvedRelation [diets], [__required_write_privileges__=INSERT], false, false, false, false", verbo: 'INSERT', destino: ['diets'], privilegiosRequeridos: ['INSERT'] }),
    confianza: 'estandar',
    porque: '⚠️ INSERT está FUERA del contrato v1, pero se captura: el día que entre, su forma ya estará medida.',
  },
  {
    id: 'insert-select', sql: 'INSERT INTO destino SELECT * FROM origen',
    espera: lee([['destino'], ['origen']], { argumentos: "'UnresolvedRelation [destino], [__required_write_privileges__=INSERT], false, false, false, false", verbo: 'INSERT', destino: ['destino'], privilegiosRequeridos: ['INSERT'] }),
    confianza: 'estandar',
    porque: '⭐ El que quedó fuera porque «la fuente no se resuelve». Aquí se ve si el plan da fuente y destino por separado — que era el único obstáculo real.',
  },
  {
    id: 'ctas', sql: 'CREATE TABLE nueva AS SELECT * FROM origen',
    espera: lee([['origen']], { argumentos: "unresolvedtablespec(None, optionlist(), None, None, None, None, false), false, false", verbo: 'CTAS', destino: ['nueva'], privilegiosRequeridos: null }),
    confianza: 'estandar',
    porque: '⭐ El CTAS es el caso donde `splitCtas` parte el SQL a mano. Si el plan da cabecera y cuerpo separados, esa pieza sobra.',
  },
  {
    id: 'create-table', sql: 'CREATE TABLE nueva (id INT, v STRING) USING iceberg',
    espera: lee([], { argumentos: "[columndefinition(id, IntegerType, true, None, None, None, None, {}), columndefinition(v, StringType, true, None, None, None, None, {})], unresolvedtablespec(Some(iceberg), optionlist(), None, None, None, None, false), false", verbo: 'CREATE_TABLE', destino: ['nueva'], privilegiosRequeridos: null }),
    confianza: 'estandar',
    porque: 'Sin FROM y sin plan de tablas — el tercer camino que W4 abrió en la puerta.',
  },

  // ── bordes ────────────────────────────────────────────────────────────────
  {
    id: 'nombre-inexistente', sql: 'SELECT * FROM main.default.no_existe_jamas',
    espera: lee([['main', 'default', 'no_existe_jamas']]), confianza: 'estandar',
    porque: '⭐ Medido en P·0·b: el plan lo NOMBRA igual. Quien decide que no existe es Index, y debe seguir siéndolo.',
  },
  {
    id: 'multi-namespace', sql: 'SELECT * FROM main.default.a JOIN main.test.b ON a.id = b.id',
    espera: lee([['main', 'default', 'a'], ['main', 'test', 'b']]), confianza: 'estandar',
    porque: 'Dos namespaces en una query: el caso que el `USE` de B9 NO cubre y que sigue necesitando coordenada.',
  },
  {
    id: 'sintaxis-rota', sql: 'SELEC * FRM x',
    espera: null, confianza: 'estandar',
    porque: '⭐ Medido en P·0·b: `EXPLAIN` FALLA con `PARSE_SYNTAX_ERROR`. Validar la sintaxis SÍ es trabajo del motor; validar los nombres no.',
  },
  {
    id: 'information-schema', sql: 'SELECT * FROM information_schema.tables',
    espera: lee([['information_schema', 'tables']]), confianza: 'estandar',
    porque: '⚠️ Hoy `rewriteDottedFromRefs` lo colapsa al nombre ENTERO citado para que case con la CTE inline. Con el plan, la referencia sale partida y la puerta decide — hay que ver cómo encaja.',
  },
];
