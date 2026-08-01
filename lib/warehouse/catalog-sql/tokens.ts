// lib/warehouse/catalog-sql/tokens.ts
//
// EL tokenizador de la gramática de catálogo (Carbon SQL · M3).
//
// Existe por una medición, no por gusto. El diferencial en frío de los 15
// reconocedores de la route dio 11 defectos, y SIETE son la misma causa: miran texto
// crudo, así que no saben qué es un literal ni un identificador citado. Ejemplos
// medidos el 2026-08-01:
//
//   stripSqlComments("… WHERE code = 'A--B'")            → "… WHERE code = 'A"
//   parseInLike("SHOW TABLES LIKE 'IN ventas'")          → catalog='ventas'  ← de dentro del literal
//   referencesInfoSchema("SELECT 'information_schema.columns' …") → true
//
// Es exactamente el bug que M2c encontró en producción («la sustitución por texto
// reescribe dentro de las cadenas literales… no falla, miente»), en la otra mitad del
// sistema. La cura es la misma: dejar de mirar texto.
//
// NO es un parser de SQL y no aspira a serlo — la gramática de QUERY es del motor
// (spec §C2). Esto reconoce la gramática de CATÁLOGO, que es cerrada.

export type TokenKind = 'word' | 'ident' | 'string' | 'number' | 'op' | 'semi';

export interface Token {
  kind: TokenKind;
  /** El valor ya des-escapado: sin comillas, con `''`→`'` y `""`→`"`. */
  value: string;
  /** `value` en mayúsculas — SÓLO útil para `word`/`op`. Un `ident` citado es
   *  sensible a la caja por definición, y un `string` es dato. */
  upper: string;
  start: number;
  end: number;
}

/** El SQL no se puede tokenizar (literal, comentario o identificador sin cerrar).
 *  Los reconocedores lo tratan como «no es un comando de catálogo» y lo dejan seguir:
 *  el motor rechazará el SQL inválido con su propio error, que es mejor que el
 *  nuestro. Fail-closed sin inventarse un diagnóstico. */
export class TokenizeError extends Error {}

const OPS_2 = new Set(['<=', '>=', '<>', '!=', '||', '::']);

/**
 * SQL → tokens. Comentarios fuera; literales y citados intactos y marcados.
 */
export function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  const n = sql.length;
  let i = 0;

  while (i < n) {
    const c = sql[i];

    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }

    // ── comentarios ──
    if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const abre = i;
      i += 2;
      let prof = 1;                                   // DuckDB los anida
      while (i < n && prof > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') { prof++; i += 2; continue; }
        if (sql[i] === '*' && sql[i + 1] === '/') { prof--; i += 2; continue; }
        i++;
      }
      if (prof > 0) throw new TokenizeError(`comentario de bloque sin cerrar en ${abre}`);
      continue;
    }

    // ── literal de cadena ──
    if (c === "'") {
      const start = i;
      i++;
      let buf = '';
      let cerrado = false;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") { buf += "'"; i += 2; continue; }
        if (sql[i] === "'") { i++; cerrado = true; break; }
        buf += sql[i]; i++;
      }
      if (!cerrado) throw new TokenizeError(`literal sin cerrar en ${start}`);
      out.push({ kind: 'string', value: buf, upper: buf.toUpperCase(), start, end: i });
      continue;
    }

    // ── identificador citado ──
    if (c === '"') {
      const start = i;
      i++;
      let buf = '';
      let cerrado = false;
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') { buf += '"'; i += 2; continue; }
        if (sql[i] === '"') { i++; cerrado = true; break; }
        buf += sql[i]; i++;
      }
      if (!cerrado) throw new TokenizeError(`identificador citado sin cerrar en ${start}`);
      out.push({ kind: 'ident', value: buf, upper: buf.toUpperCase(), start, end: i });
      continue;
    }

    // ── número ──
    if (c >= '0' && c <= '9') {
      const start = i;
      while (i < n && /[0-9._]/.test(sql[i])) i++;
      const v = sql.slice(start, i);
      out.push({ kind: 'number', value: v, upper: v, start, end: i });
      continue;
    }

    // ── palabra / identificador sin citar ──
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      while (i < n && /[\w$]/.test(sql[i])) i++;
      const v = sql.slice(start, i);
      out.push({ kind: 'word', value: v, upper: v.toUpperCase(), start, end: i });
      continue;
    }

    if (c === ';') { out.push({ kind: 'semi', value: ';', upper: ';', start: i, end: i + 1 }); i++; continue; }

    const dos = sql.slice(i, i + 2);
    if (OPS_2.has(dos)) { out.push({ kind: 'op', value: dos, upper: dos, start: i, end: i + 2 }); i += 2; continue; }
    out.push({ kind: 'op', value: c, upper: c, start: i, end: i + 1 });
    i++;
  }

  return out;
}

/**
 * Quita los comentarios **sin tocar nada más** — literales e identificadores citados
 * salen byte a byte como entraron.
 *
 * Sustituye a `stripSqlComments`, que era dos `replace` sobre el texto crudo y por eso
 * mutilaba cualquier query cuyo literal llevara `--` o `/*` (defectos nº1 y nº2, y no
 * son de catálogo: corrían sobre TODA query interna):
 *
 *     "… WHERE code = 'A--B'"                  →  "… WHERE code = 'A"
 *     "SELECT '/*' AS a, x FROM t WHERE y='*​/'"  →  "SELECT ' '"
 *
 * Cada comentario se reemplaza por UN espacio, no por nada: `a/​*x*​/b` son dos tokens,
 * no uno. Y una cadena o un comentario sin cerrar **no lanza**: se copia el resto tal
 * cual y que el motor dé su error, que será mejor que el nuestro. Esto corre en el
 * camino de TODA query, así que fallar aquí sería peor que no entender.
 */
export function quitarComentarios(sql: string): string {
  let out = '';
  const n = sql.length;
  let i = 0;

  while (i < n) {
    const c = sql[i];

    if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const abre = i;
      i += 2;
      let prof = 1;
      while (i < n && prof > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') { prof++; i += 2; continue; }
        if (sql[i] === '*' && sql[i + 1] === '/') { prof--; i += 2; continue; }
        i++;
      }
      if (prof > 0) { out += sql.slice(abre); return out; }   // sin cerrar: tal cual
      out += ' ';
      continue;
    }
    if (c === "'" || c === '"') {
      const cita = c;
      const abre = i;
      i++;
      while (i < n) {
        if (sql[i] === cita && sql[i + 1] === cita) { i += 2; continue; }
        if (sql[i] === cita) { i++; break; }
        i++;
      }
      out += sql.slice(abre, i);
      continue;
    }
    out += c; i++;
  }

  return out;
}

/**
 * Parte un script en sentencias por el `;` que **de verdad separa** — no por los que
 * viven dentro de un literal o de un identificador citado.
 *
 * `ALTER TABLE "a;b" RENAME TO c` es UNA sentencia sobre la tabla `a;b` (defecto nº10:
 * el `split(';')` la partía en dos y el lote entero se caía al suelo).
 *
 * Devuelve los TROZOS DE ORIGEN, sin comentarios y sin vacíos, para que quien los
 * reciba siga viendo el SQL que escribió el usuario.
 */
export function partirSentencias(sql: string): string[] {
  const limpio = quitarComentarios(sql);
  const fuera: string[] = [];
  let ini = 0;
  const n = limpio.length;
  let i = 0;

  while (i < n) {
    const c = limpio[i];
    if (c === "'" || c === '"') {
      const cita = c;
      i++;
      while (i < n) {
        if (limpio[i] === cita && limpio[i + 1] === cita) { i += 2; continue; }
        if (limpio[i] === cita) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === ';') {
      const t = limpio.slice(ini, i).trim();
      if (t) fuera.push(t);
      ini = i + 1;
    }
    i++;
  }
  const cola = limpio.slice(ini).trim();
  if (cola) fuera.push(cola);
  return fuera;
}

/** ¿Hay, EN POSICIÓN DE CÓDIGO, la secuencia de palabras dada? (`['information_schema',
 *  '.', 'columns']`). Un literal que contenga lo mismo NO cuenta — que es el defecto
 *  medido nº12. */
export function contieneSecuencia(tokens: Token[], secuencia: string[]): boolean {
  const objetivo = secuencia.map((s) => s.toUpperCase());
  for (let i = 0; i + objetivo.length <= tokens.length; i++) {
    let casa = true;
    for (let j = 0; j < objetivo.length; j++) {
      const t = tokens[i + j];
      // Un identificador CITADO cuenta como el nombre que nombra (`"columns"`), un
      // literal NO (es dato).
      if (t.kind === 'string' || t.kind === 'number' || t.upper !== objetivo[j]) { casa = false; break; }
    }
    if (casa) return true;
  }
  return false;
}
