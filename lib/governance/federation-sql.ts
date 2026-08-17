// ═══════════════════════════════════════════════════════════════════
// lib/governance/federation-sql.ts
//
// ⭐⭐ F·1·b · LA SENTENCIA QUE LA UI PLASMA — cuando alguien pulsa una tabla de una
// conexión en el Catalog Explorer.
//
// Vive **junto al parser que tiene que volver a leerla** y no en el componente, por una
// razón concreta: el citado es un contrato entre los dos. Si la UI citara de una forma
// que `refsCualificadas` no reconoce, el botón produciría SQL que la puerta no entiende
// — y el fallo aparecería en pantalla, lejos de la causa.
//
// ⇒ El test de este módulo es de IDA Y VUELTA: lo que se genera se le da al parser y
// tiene que devolver exactamente los tres segmentos de entrada.
//
// ── ⛔⛔ POR QUÉ BACKTICKS Y NO COMILLAS DOBLES ─────────────────────
//
// El dialecto es Spark SQL con `doubleQuotedIdentifiers = false` (ver
// `carbon-sql-contract.ts` · CITADO), así que `"mi tabla"` **no es un identificador,
// es una cadena**. Ya costó una vez: `WITH "v" AS (…)` daba `ParseException` y se
// llevó por delante toda query del editor que tocara una vista.
//
// ⚠️ Y no es cosmético aquí: los nombres de conexión que genera el asistente llevan
// espacios y dos puntos (`PostgreSQL - 2026-08-16T11:51:20Z`), así que **siempre** hay
// que citar. Sin citar no es que quede feo: no parsea.
// ═══════════════════════════════════════════════════════════════════

/**
 * Cita un identificador para el dialecto del editor.
 *
 * ⚠️ Un backtick dentro del nombre se DUPLICA, que es como Spark lo escapa. Sin eso,
 * una conexión llamada `` a`b `` cerraría la cita antes de tiempo y produciría SQL
 * roto — o peor, SQL válido que nombra otra cosa.
 */
export function citar(nombre: string): string {
  return `\`${nombre.replace(/`/g, '``')}\``;
}

export interface CoordenadaFederada {
  conexion: string;
  esquema: string;
  tabla: string;
}

/**
 * ⭐ El `SELECT` que se plasma en el editor al pulsar una tabla de una conexión.
 *
 * ⚠️ Lleva `LIMIT` **por defecto y a propósito**: la tabla que hay detrás puede tener
 * cien millones de filas, y esto se ejecuta contra el sistema del cliente. Un botón que
 * lanza un escaneo completo sin pedirlo es un botón que alguien pulsa una vez y no
 * vuelve a pulsar.
 *
 * ⭐ No se ejecuta sola: se PLASMA. El usuario ve qué va a correr antes de correrlo —
 * que es la diferencia entre una ayuda y una sorpresa.
 */
export function selectFederado(c: CoordenadaFederada, limite = 100): string {
  const ref = `${citar(c.conexion)}.${citar(c.esquema)}.${citar(c.tabla)}`;
  return `SELECT *\nFROM ${ref}\nLIMIT ${limite};`;
}
