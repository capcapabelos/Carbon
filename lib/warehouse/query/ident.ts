// lib/warehouse/query/ident.ts
//
// ⭐ C1 · EL CITADOR DE IDENTIFICADORES — uno, y sensible al dialecto.
//
// ── POR QUÉ EXISTE ESTE MÓDULO ───────────────────────────────────────────────
//
// El 2026-08-11 el censo del pinneo midió `spark.sql.ansi.doubleQuotedIdentifiers =
// false`, y con él un defecto VIVO (D1): en Spark, `"x"` **es un literal de cadena**,
// no un identificador. Verificado contra el motor:
//
//     WITH "v" AS (SELECT 1 AS a) SELECT * FROM v   →  ParseException
//     WITH `v` AS (SELECT 1 AS a) SELECT * FROM v   →  [[1]]
//     SELECT "a" FROM (SELECT 1 AS a) t             →  devuelve la CADENA "a"  ⚠️
//
// Y el citado se decidía en **CUATRO sitios distintos**, cada uno con su copia:
//
//     duck-plan.ts       `qIdent`     (comillas dobles) — CTE de VISTA y de inline
//     duck-plan.ts       `qIdentFor`  (sensible al dialecto) — CTE de tabla base
//     inline-relation.ts `ident`      (comillas dobles) — alias de columna del VALUES
//     sql-parse.ts       inline       (comillas dobles) — `information_schema.<rel>`
//
// ⇒ Sólo UNO de los cuatro sabía del dialecto. Los otros tres emitían sintaxis
// inválida hacia Spark, que es el único motor que `elegirMotorDeLectura` devuelve.
//
// ── LA REGLA QUE ESTO IMPONE ─────────────────────────────────────────────────
//
// **Nadie cita un identificador a mano.** Es la versión mínima —y el primer cliente—
// de lo que el approach del tokenizador llama *«la frontera deja de ser texto»*: si
// hay una sola función que decide cómo se escribe un identificador, un cambio de motor
// no puede dejar tres copias atrás. Es §12·18 del sustrato, atacada en su causa.
//
// Ver `docs/architecture/carbon-sql-contract-approach.md` §2 y §4·2.

/** El dialecto al que se emite. Vive aquí porque es lo que decide la FORMA del SQL. */
export type PlanDialect = 'duckdb' | 'spark';

/**
 * Cita un identificador para el dialecto dado, escapando el delimitador.
 *
 * · `spark`  → backtick. Es el identificador de **Carbon SQL v1** (§4·2 del contrato).
 * · `duckdb` → comilla doble, que es su forma (sabor PostgreSQL).
 *
 * El escapado es **duplicando el delimitador** en los dos casos, que es lo que ambos
 * motores entienden. No se hace `replace` de otra cosa: un identificador es opaco.
 */
export function qIdent(name: string, dialect: PlanDialect): string {
  return dialect === 'spark'
    ? `\`${name.replace(/`/g, '``')}\``
    : `"${name.replace(/"/g, '""')}"`;
}
