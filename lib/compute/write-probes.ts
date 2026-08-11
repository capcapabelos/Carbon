// lib/compute/write-probes.ts
// ============================================================================
// ⭐⭐ C3 · EL CORPUS DIFERENCIAL DE **ESCRITURA** — declarado como datos.
// ============================================================================
//
// Approach: `docs/architecture/carbon-sql-contract-approach.md` §5.
// Lo ejecuta `scripts/bridge/c3-corpus-escritura.ts`.
//
// ── POR QUÉ ESTE CORPUS Y NO OTRO ────────────────────────────────────────────
//
// El DML del SQL Editor pasó de DuckDB SQL a Spark SQL **sin ejercer un corpus**. Es
// el único punto de la plataforma donde un fallo **corrompe el dato y nadie mira**:
// una divergencia de lectura da un número raro que alguien puede ver; una de escritura
// deja la tabla mal y se descubre semanas después, si se descubre.
//
// ── ⛔ LA TRAMPA QUE ESTE FICHERO EVITA A PROPÓSITO ──────────────────────────
//
// `sqllogictest` tiene un modo *completion*: se corre el corpus contra un motor de
// REFERENCIA y se rellenan los resultados esperados. Para LECTURA vale (DuckDB sigue
// desplegado y es una referencia independiente). **Para ESCRITURA es una trampa**:
// sólo hay un motor, así que generar los esperados desde el motor bajo prueba
// convierte *«lo que Spark hace»* en *«lo que es correcto»* — un corpus que siempre
// pasa y no mide nada.
//
// ⇒ **Los `espera` de aquí están AUTORIZADOS A MANO**, desde el estándar y desde el
// pinneo medido (§1 del approach): Spark 4.1.2 · `ansi.enabled=true` ·
// `storeAssignmentPolicy=ANSI` · `session.timeZone=GMT` · NULLs FIRST.
//
// ── ⭐ Y POR ESO EXISTE `confianza` ──────────────────────────────────────────
//
// Autorizar a mano tiene su propio riesgo: **que el esperado esté mal**. Si todo
// desacuerdo se clasificara como `CORRUPTOR`, el corpus gritaría por errores míos y
// nadie volvería a mirarlo.
//
//   `estandar`    — el esperado se deriva del estándar o de algo YA MEDIDO.
//                   Un desacuerdo aquí es del MOTOR ⇒ `CORRUPTOR`.
//   `provisional` — el esperado es la lectura razonable de la doc, sin medir.
//                   Un desacuerdo aquí **no acusa al motor**: dice que hay que
//                   autorizar ese esperado ⇒ `INCOMPARABLE`, que no es un aprobado.
//
// Distinguirlo es lo que permite que el corpus crezca sin volverse ruido.

/** Las formas de tabla que el corpus necesita. Son FIJAS y se reutilizan entre
 *  corridas: el editor no tiene `TABLE_DROP` (a propósito), así que crear una por
 *  sonda fabricaría deriva. Ver §5·6/§5·7 del approach. */
export const FORMAS = {
  num: {
    tabla: 'c3_corpus_num',
    ddl: '(id INT, i INT, b BIGINT, d DECIMAL(10,2))',
    siembra: ['(1, 10, 1000, 1.50)', '(2, 20, 2000, 2.50)', '(3, NULL, NULL, NULL)'],
  },
  txt: {
    tabla: 'c3_corpus_txt',
    ddl: '(id INT, s STRING)',
    siembra: ["(1, 'a')", "(2, 'b')", '(3, NULL)'],
  },
  tmp: {
    tabla: 'c3_corpus_tmp',
    ddl: '(id INT, ts TIMESTAMP, dt DATE)',
    siembra: ["(1, TIMESTAMP '2026-01-15 12:00:00', DATE '2026-01-15')"],
  },
  dbl: {
    tabla: 'c3_corpus_dbl',
    ddl: '(id INT, x DOUBLE)',
    siembra: ['(1, 10.0)', '(2, 20.0)'],
  },
} as const;

export type Forma = keyof typeof FORMAS;

/** Los EJES del corpus. ⭐ El verbo NO es un eje — es la lección de M6, medida:
 *  «`UPDATE` lo bloquea la TABLA e `INSERT` la FORMA». Organizar por verbo mediría
 *  el eje equivocado. */
export type Eje = 'asignacion' | 'nulos' | 'temporal' | 'forma' | 'merge' | 'aritmetica';

export type Espera =
  /** Debe FALLAR. `marca` sólo se exige cuando el código de error es estable. */
  | { tipo: 'lanza'; marca?: string }
  /** Debe dejar EXACTAMENTE este estado. `consulta` devuelve UNA fila. */
  | { tipo: 'estado'; consulta: string; valor: string };

export interface WriteProbe {
  id: string;
  eje: Eje;
  forma: Forma;
  /** La sentencia bajo prueba. `{t}` se sustituye por la FQN de la tabla. */
  sql: string;
  espera: Espera;
  confianza: 'estandar' | 'provisional';
  /** Por qué se espera eso. Es lo que un humano revisa al autorizar. */
  porque: string;
}

/**
 * ⛔⛔ DIVERGENCIAS CONFIRMADAS DEL MOTOR — la línea base de defectos.
 *
 * Un corpus cuya única salida sea «rojo» deja de leerse a la semana. Estas están
 * **medidas, caracterizadas y aceptadas como estado actual**: el gate las reporta a
 * gritos pero no falla por ellas. **Cualquier corruptor que NO esté aquí lo pone
 * rojo** — que es lo que hace del corpus un trinquete y no un informe.
 *
 * Sacar una de esta lista exige arreglarla o mitigarla, nunca «ya no salta».
 */
export const DIVERGENCIAS_CONOCIDAS: Record<string, string> = {
  'nulo-distinto-preserva':
    '⛔ 2026-08-11 · **`DELETE` trata UNKNOWN como TRUE y BORRA la fila.** Caracterizado '
    + 'con `c3-diag-nulos.ts`: el predicado se evalúa bien (`NULL <> \'a\'` → null), el '
    + '`SELECT` con ese predicado devuelve sólo la fila que casa, y el `UPDATE` con el '
    + 'MISMO predicado toca sólo esa fila — pero el `DELETE` se lleva también la del NULL. '
    + 'Compatible con un borrado implementado como «conservar donde NOT(pred)», que sobre '
    + 'UNKNOWN no conserva. ⇒ CORRUPTOR real: no da error, commitea y **destruye una fila '
    + 'que el usuario no pidió borrar**. Rodeo del usuario: añadir `AND <col> IS NOT NULL`. '
    + 'Tiene que salir en la superficie publicada (C4) como divergencia de clase '
    + '`semantica`, que son las que no avisan.',
};

export const WRITE_PROBES: WriteProbe[] = [
  // ── ASIGNACIÓN · `storeAssignmentPolicy=ANSI` ─────────────────────────────
  // ⭐ Este eje es el que NUNCA se ha medido y el único propio del camino de
  // escritura: gobierna el casting implícito AL INSERTAR EN UNA TABLA, y es
  // INDEPENDIENTE de `ansi.enabled`.
  {
    id: 'asig-texto-a-int',
    eje: 'asignacion', forma: 'num',
    sql: `INSERT INTO {t} (id, i) VALUES (9, 'abc')`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: 'ANSI store assignment prohíbe string→numérico. Aceptarlo silenciosamente '
      + 'metería un NULL o un 0 donde el usuario escribió texto.',
  },
  {
    id: 'asig-overflow-bigint-a-int',
    eje: 'asignacion', forma: 'num',
    sql: `INSERT INTO {t} (id, i) SELECT 9, CAST(2147483648 AS BIGINT)`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: 'El valor no cabe en INT. Con ANSI debe lanzar; sin ANSI daría NULL o un '
      + 'número truncado — el CORRUPTOR clásico.',
  },
  {
    id: 'asig-decimal-redondeo',
    eje: 'asignacion', forma: 'num',
    sql: `INSERT INTO {t} (id, d) VALUES (9, 1.999)`,
    espera: { tipo: 'estado', consulta: `SELECT CAST(d AS STRING) FROM {t} WHERE id = 9`, valor: '["2.00"]' },
    confianza: 'estandar',
    porque: 'Reducir la escala de un DECIMAL no es pérdida de rango sino de precisión, '
      + 'y Spark redondea en vez de lanzar. ✅ MEDIDO 2026-08-11: `1.999` → `2.00` '
      + '(redondeo, no truncamiento a 1.99). Promovida de provisional a estándar. '
      + '⚠️ Es pérdida silenciosa de precisión y va a la superficie publicada.',
  },

  // ── NULOS · lógica de tres valores en el PREDICADO de un DML ──────────────
  // Un predicado mal evaluado no da error: cambia CUÁNTAS filas se tocan.
  {
    id: 'nulo-igualdad',
    eje: 'nulos', forma: 'num',
    sql: `UPDATE {t} SET i = 99 WHERE i = NULL`,
    espera: { tipo: 'estado', consulta: `SELECT count(*) FROM {t} WHERE i = 99`, valor: '[0]' },
    confianza: 'estandar',
    porque: '`= NULL` es UNKNOWN, nunca TRUE ⇒ no toca ninguna fila. Si tocara la fila '
      + 'con i NULL —o peor, todas— sería corrupción silenciosa.',
  },
  {
    id: 'nulo-distinto-preserva',
    eje: 'nulos', forma: 'txt',
    sql: `DELETE FROM {t} WHERE s <> 'a'`,
    espera: { tipo: 'estado', consulta: `SELECT count(*) FROM {t}`, valor: '[2]' },
    confianza: 'estandar',
    porque: 'Borra sólo `b`. La fila con s NULL SOBREVIVE: `NULL <> \'a\'` es UNKNOWN, '
      + 'no TRUE. Borrarla sería destruir un dato que el usuario no pidió borrar.',
  },
  {
    id: 'nulo-not-in',
    eje: 'nulos', forma: 'txt',
    sql: `DELETE FROM {t} WHERE s NOT IN ('a', NULL)`,
    espera: { tipo: 'estado', consulta: `SELECT count(*) FROM {t}`, valor: '[3]' },
    confianza: 'estandar',
    porque: '⭐ El clásico: `NOT IN` con un NULL en la lista NUNCA es TRUE ⇒ no borra '
      + 'NADA. Quien lo escribe casi siempre cree que borrará `b`.',
  },

  // ── TEMPORAL · `session.timeZone=GMT` y `timeParserPolicy=CORRECTED` ──────
  {
    id: 'ts-ida-y-vuelta',
    eje: 'temporal', forma: 'tmp',
    sql: `UPDATE {t} SET ts = TIMESTAMP '2026-06-01 08:30:00' WHERE id = 1`,
    espera: { tipo: 'estado', consulta: `SELECT CAST(ts AS STRING) FROM {t} WHERE id = 1`, valor: '["2026-06-01 08:30:00"]' },
    confianza: 'estandar',
    porque: 'Un timestamp escrito debe leerse igual. Un desplazamiento de zona aquí es '
      + 'el CORRUPTOR perfecto: no falla, y todas las fechas quedan corridas.',
  },
  {
    id: 'fecha-inexistente',
    eje: 'temporal', forma: 'tmp',
    sql: `UPDATE {t} SET dt = DATE '2026-02-29' WHERE id = 1`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: '2026 no es bisiesto. Con `timeParserPolicy=CORRECTED` una fecha inválida '
      + 'debe lanzar; la política LEGACY la habría deslizado al 1 de marzo.',
  },

  // ── ARITMÉTICA · ANSI, pero en el camino de ESCRITURA ─────────────────────
  // C0 midió que estas LANZAN en un SELECT. Que lo hagan dentro de un UPDATE es
  // otra pregunta, y es la que importa: aquí el resultado se PERSISTE.
  {
    id: 'arit-division-cero-en-update',
    eje: 'aritmetica', forma: 'num',
    sql: `UPDATE {t} SET i = i / 0 WHERE id = 1`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: '⭐ CORREGIDA al medir (2026-08-11). Esperaba la marca `DIVIDE_BY_ZERO` y lo '
      + 'que sale es `CAST_OVERFLOW_IN_TABLE_INSERT`: en Spark `INT / INT` da DOUBLE, y '
      + '`10/0` como double es **Infinity, no un error**. Lo que salva la escritura NO es '
      + 'la aritmética ANSI: es la ASIGNACIÓN, que no sabe meter Infinity en un INT. '
      + '⇒ la marca se retira y el hueco que destapa se sondea aparte (`arit-infinity-a-double`).',
  },
  {
    id: 'arit-infinity-a-double',
    eje: 'aritmetica', forma: 'dbl',
    sql: `UPDATE {t} SET x = x / 0 WHERE id = 1`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: '⭐⭐ Nace del hallazgo anterior, con la hipótesis de que en DOUBLE el '
      + 'Infinity se PERSISTIRÍA (nada que lo salve: cabe). ✅ MEDIDO 2026-08-11 y la '
      + 'hipótesis era FALSA en buen sentido: lanza **`DIVIDE_BY_ZERO`**. '
      + '⭐ Y deja una asimetría anotada: con destino INT la misma expresión NO da '
      + '`DIVIDE_BY_ZERO` sino `CAST_OVERFLOW_IN_TABLE_INSERT` — o sea que en un caso '
      + 'lo para la aritmética y en el otro la asignación. Los dos paran; conviene no '
      + 'confiar en cuál.',
  },
  {
    id: 'arit-overflow-en-update',
    eje: 'aritmetica', forma: 'num',
    sql: `UPDATE {t} SET i = i * 2147483647 WHERE id = 1`,
    espera: { tipo: 'lanza', marca: 'ARITHMETIC_OVERFLOW' },
    confianza: 'estandar',
    porque: 'Igual que la anterior: sin ANSI daría un entero envuelto, que es un número '
      + 'plausible y falso — la peor clase.',
  },

  // ── FORMA · lo que rompió esta semana ─────────────────────────────────────
  {
    id: 'forma-cte-antes-de-update',
    eje: 'forma', forma: 'num',
    sql: `WITH x AS (SELECT 1 AS n) UPDATE {t} SET i = 1 WHERE id = 1`,
    espera: { tipo: 'estado', consulta: `SELECT i FROM {t} WHERE id = 1`, valor: '[1]' },
    confianza: 'estandar',
    porque: '⭐ CORREGIDA al medir (2026-08-11). Estaba autorizada como «debe lanzar», '
      + 'generalizando el `ParseException` que se midió el 08-10 para `WITH … CREATE '
      + 'TABLE`. **No generaliza**: Spark SÍ admite un prólogo WITH antes de un UPDATE, '
      + 'y lo aplica bien. El defecto era mío y el corpus lo cazó a la primera — que es '
      + 'exactamente para lo que sirve `confianza`.',
  },
  {
    id: 'forma-destino-cualificado',
    eje: 'forma', forma: 'num',
    sql: `UPDATE {t} SET i = 77 WHERE id = 2`,
    espera: { tipo: 'estado', consulta: `SELECT i FROM {t} WHERE id = 2`, valor: '[77]' },
    confianza: 'estandar',
    porque: 'El destino con coordenada completa es el camino que usa la puerta desde '
      + 'W3·a·0. Es el control POSITIVO del eje: si esto falla, nada de forma vale.',
  },
  {
    id: 'forma-cte-homonimo-del-destino',
    eje: 'forma', forma: 'num',
    sql: `DELETE FROM {t} WHERE id IN (SELECT id FROM {t} WHERE id = 3)`,
    espera: { tipo: 'estado', consulta: `SELECT count(*) FROM {t}`, valor: '[2]' },
    confianza: 'estandar',
    porque: 'Una subconsulta sobre el propio destino. ✅ MEDIDO 2026-08-11: Spark la '
      + 'admite y borra sólo la fila 3. Promovida de provisional a estándar.',
  },

  // ── MERGE ─────────────────────────────────────────────────────────────────
  {
    id: 'merge-basico',
    eje: 'merge', forma: 'num',
    sql: `MERGE INTO {t} AS t USING (SELECT 1 AS id, 500 AS i UNION ALL SELECT 8, 800) AS s
          ON t.id = s.id
          WHEN MATCHED THEN UPDATE SET t.i = s.i
          WHEN NOT MATCHED THEN INSERT (id, i) VALUES (s.id, s.i)`,
    espera: { tipo: 'estado', consulta: `SELECT count(*), sum(i) FROM {t}`, valor: '[4,1320]' },
    confianza: 'estandar',
    porque: '4 filas (3 + la nueva id=8) y suma 500+20+0+800 = 1320 (la fila 3 tiene i '
      + 'NULL y no suma). Control POSITIVO del eje.',
  },
  {
    id: 'merge-fuente-duplicada',
    eje: 'merge', forma: 'num',
    sql: `MERGE INTO {t} AS t USING (SELECT 1 AS id, 111 AS i UNION ALL SELECT 1, 222) AS s
          ON t.id = s.id
          WHEN MATCHED THEN UPDATE SET t.i = s.i`,
    espera: { tipo: 'lanza' },
    confianza: 'estandar',
    porque: '⭐ Dos filas de origen casan con la MISMA fila destino. El estándar exige '
      + 'error: si el motor eligiera una, el resultado dependería del orden de lectura '
      + '— no determinista, y por tanto irreproducible.',
  },
];
