// lib/warehouse/catalog-sql/information-schema.ts
//
// `information_schema.columns` — el primer comando de la gramática de catálogo
// declarada (Carbon SQL · M3 · F1).
//
// ⚠️ POR QUÉ EXISTE, y es una razón de seguridad medida (2026-08-01, H·A):
//
// Hasta hoy esta consulta NO la contestaba el catálogo: la route construía las filas,
// las serializaba a JSONB y **le pedía al Postgres de Index que ejecutara el SQL del
// usuario** sobre ellas (`executeReadOnlyQuery`, rol `postgres`). El único guard
// —`scanTableRefs`— mira POSICIONES DE TABLA; una llamada a función en la PROYECCIÓN
// no lo es. Medido contra la BD real, con la forma exacta que armaba la route:
//
//   SELECT query_to_xml('SELECT count(*) FROM datasets', …) FROM information_schema.columns
//      → 200 · 106
//
// O sea: lectura arbitraria del plano de control desde el SQL Editor. Lo que lo cierra
// no es un filtro mejor — es que **el SQL del usuario deja de ejecutarse**. Aquí se
// RECONOCE una forma declarada y se EVALÚA sobre las filas del catálogo, en proceso.
// No hay motor, no hay conexión, no hay nada que inyectar.
//
// La forma la valida Spark: un comando de catálogo es un `RunnableCommand` con su
// `output` declarado que se resuelve contra el catálogo en el driver, y no se
// distribuye al ejecutor. Aquí: Node = driver · Index = catálogo · duck-server =
// ejecutor, que de esto no se entera.
//
// LA SUPERFICIE SE PUBLICA (principio Cloudflare): lo que no está en la gramática de
// abajo se rechaza CON SU MOTIVO, no se ignora ni se cuela.

import { tokenize, contieneSecuencia, TokenizeError, type Token } from './tokens';

// ── ① EL CONTRATO — las RELACIONES declaradas, con su `output` ───────────────
//
// ⭐ v1.1 (2026-08-01) · la lección de Snowflake y Unity Catalog, aplicada: **la
// relación es la sustancia; el comando es azúcar**. `SHOW TABLES` y
// `information_schema.tables` contestan lo mismo — uno con una forma cómoda de teclear,
// el otro consultable con `WHERE`, `ORDER BY` y `count(*)`.
//
// El cotejo de cierre (§14 del approach) medía aquí una brecha real: teníamos **cuatro
// relaciones construidas y sólo una direccionable**. Estas tres son la misma lectura de
// Index vista de otra manera, así que no cuestan una consulta más.

export interface ColumnaRelacion { name: string; type: 'string' | 'number' }

export interface RelacionDeclarada {
  nombre: string;
  /** Versión del contrato en que entró. `columns` nació con v1; el resto, con v1.1. */
  desde: 'v1' | 'v1.1';
  output: readonly ColumnaRelacion[];
}

/** `information_schema.columns` — una fila por columna. */
export const INFO_SCHEMA_OUTPUT = [
  { name: 'table_catalog', type: 'string' },
  { name: 'table_schema', type: 'string' },
  { name: 'table_name', type: 'string' },
  { name: 'column_name', type: 'string' },
  { name: 'data_type', type: 'string' },
  { name: 'ordinal_position', type: 'number' },
  { name: 'is_nullable', type: 'string' },
  { name: 'column_default', type: 'string' },
  { name: 'character_maximum_length', type: 'number' },
  { name: 'numeric_precision', type: 'number' },
  { name: 'numeric_scale', type: 'number' },
] as const;

/**
 * LAS RELACIONES. Añadir una es una fila aquí más su proyección en `relations.ts`; el
 * reconocedor y el evaluador no cambian.
 *
 * Los nombres de columna siguen el estándar (ANSI/Databricks) donde existe —
 * `table_type` con `'BASE TABLE'`/`'VIEW'`, `catalog_name`/`schema_name` en `schemata`—
 * y las EXTENSIONES nuestras van al final y se declaran: `tier` es el medallón, que
 * ningún catálogo de formato conoce.
 */
export const RELACIONES: Record<string, RelacionDeclarada> = {
  columns: { nombre: 'information_schema.columns', desde: 'v1', output: INFO_SCHEMA_OUTPUT },
  tables: {
    nombre: 'information_schema.tables', desde: 'v1.1',
    output: [
      { name: 'table_catalog', type: 'string' },
      { name: 'table_schema', type: 'string' },
      { name: 'table_name', type: 'string' },
      { name: 'table_type', type: 'string' },
      { name: 'table_owner', type: 'string' },
      { name: 'created', type: 'string' },
      { name: 'location', type: 'string' },
      { name: 'row_count', type: 'number' },
      { name: 'size_bytes', type: 'number' },
      { name: 'tier', type: 'string' },
    ],
  },
  views: {
    nombre: 'information_schema.views', desde: 'v1.1',
    output: [
      { name: 'table_catalog', type: 'string' },
      { name: 'table_schema', type: 'string' },
      { name: 'table_name', type: 'string' },
      { name: 'view_definition', type: 'string' },
    ],
  },
  schemata: {
    nombre: 'information_schema.schemata', desde: 'v1.1',
    output: [
      { name: 'catalog_name', type: 'string' },
      { name: 'schema_name', type: 'string' },
      { name: 'num_tables', type: 'number' },
    ],
  },
};

export type NombreRelacion = keyof typeof RELACIONES;

/** ¿El SQL menciona `information_schema.columns` EN POSICIÓN DE CÓDIGO? (No dentro de
 *  un literal — ése era el defecto medido nº12.) Lo usa el DDL de vistas, que aún no
 *  puede persistir un cuerpo que dependa del catálogo. */
export function mencionaInfoSchema(sql: string): boolean {
  try {
    return contieneSecuencia(tokenize(sql), ['information_schema', '.']);
  } catch {
    return false;                     // no tokeniza ⇒ no es asunto nuestro
  }
}

/** La gramática soportada, en una cadena — se usa EN EL MENSAJE DE ERROR, para que
 *  un rechazo diga qué sí se puede en vez de sólo qué no. */
export const FORMA_SOPORTADA =
  'SELECT { * | count(*) | col [AS alias], … } FROM information_schema.{columns|tables|views|schemata} ' +
  '[WHERE cond {AND|OR cond}] [ORDER BY col [ASC|DESC], …] [LIMIT n] — ' +
  'cond: col {= <> != < <= > >=} valor | col [NOT] LIKE|ILIKE \'patrón\' | ' +
  "col [NOT] IN ('a','b') | col IS [NOT] NULL";

// ── ② EL COMANDO RECONOCIDO ──────────────────────────────────────────────────

export type Valor = string | number;

export type Predicado =
  | { t: 'cmp'; col: string; op: string; v: Valor }
  | { t: 'nulo'; col: string; neg: boolean }
  | { t: 'like'; col: string; patron: string; ci: boolean; neg: boolean }
  | { t: 'in'; col: string; vs: Valor[]; neg: boolean };

export type Condicion =
  | { t: 'pred'; p: Predicado }
  | { t: 'and'; l: Condicion; r: Condicion }
  | { t: 'or'; l: Condicion; r: Condicion };

export interface ConsultaInfoSchema {
  proyeccion: { t: 'todas' } | { t: 'conteo'; alias: string } | { t: 'cols'; items: Array<{ col: string; alias: string }> };
  donde: Condicion | null;
  orden: Array<{ col: string; desc: boolean }>;
  limite: number | null;
}

export type Reconocimiento =
  /** No menciona `information_schema.columns` en posición de código → no es nuestro. */
  | { estado: 'no-aplica' }
  | { estado: 'ok'; relacion: NombreRelacion; consulta: ConsultaInfoSchema }
  /** Sí es una consulta de `information_schema`, pero de una forma que no está en el
   *  contrato. Se RECHAZA declarando el motivo — jamás se ejecuta. */
  | { estado: 'no-soportado'; error: string;
      /** M5 · N5 · no es una forma inválida: es una forma que ahora contesta EL MOTOR
       *  (cruzar `information_schema` con tablas reales). La superficie no la
       *  rechaza — la deja seguir al camino de lectura normal. */
      alMotor?: boolean };

// ── ③ EL RECONOCEDOR ─────────────────────────────────────────────────────────

class NoSoportado extends Error {}
/** No es un error de forma: es una forma que contesta el motor (N5). */
class AlMotor extends Error {}

export function reconocerInfoSchema(sql: string): Reconocimiento {
  let tokens: Token[];
  try {
    tokens = tokenize(sql);
  } catch (err) {
    // No tokeniza (literal/comentario sin cerrar) → no es un comando de catálogo.
    // Que lo rechace el motor con su propio error, que será mejor que el nuestro.
    if (err instanceof TokenizeError) return { estado: 'no-aplica' };
    throw err;
  }

  // Basta con que nombre el esquema: `information_schema.tables` NO se deja caer al
  // motor (donde daría «tabla no encontrada»), se rechaza DECLARANDO que hoy sólo
  // está `columns`. Nada con forma de catálogo se cuela hacia abajo.
  if (!contieneSecuencia(tokens, ['information_schema', '.'])) {
    return { estado: 'no-aplica' };
  }

  // El `;` final es la única puntuación de sentencia admitida, y sólo al final: dos
  // sentencias en una ejecución son un comportamiento indefinido (defecto medido nº5).
  while (tokens.length && tokens[tokens.length - 1].kind === 'semi') tokens.pop();
  if (tokens.some((t) => t.kind === 'semi')) {
    return { estado: 'no-soportado', error: 'Una sola sentencia por ejecución.' };
  }

  // Qué RELACIÓN se consulta se decide ANTES de parsear: cada una tiene sus columnas,
  // y la lista del SELECT se valida contra ellas. Es un pre-escaneo de dos tokens, no
  // un segundo parser.
  const rel = relacionDe(tokens);
  if (!rel) {
    const nombrada = nombreTrasInfoSchema(tokens);
    return {
      estado: 'no-soportado',
      error: `\`information_schema.${nombrada ?? '?'}\` no existe en Carbon SQL. ` +
        `Relaciones: ${Object.keys(RELACIONES).join(' · ')}.`,
    };
  }

  try {
    return { estado: 'ok', relacion: rel, consulta: parsear(tokens, rel) };
  } catch (err) {
    if (err instanceof AlMotor) {
      return { estado: 'no-soportado', error: err.message, alMotor: true };
    }
    if (err instanceof NoSoportado) {
      return { estado: 'no-soportado', error: `${err.message} · Forma soportada: ${FORMA_SOPORTADA}` };
    }
    throw err;
  }
}

/** El identificador que sigue a `information_schema.`, en posición de código. */
function nombreTrasInfoSchema(tokens: Token[]): string | null {
  for (let i = 0; i + 2 < tokens.length; i++) {
    const t = tokens[i];
    if ((t.kind === 'word' || t.kind === 'ident') && t.upper === 'INFORMATION_SCHEMA'
      && tokens[i + 1].kind === 'op' && tokens[i + 1].value === '.'
      && (tokens[i + 2].kind === 'word' || tokens[i + 2].kind === 'ident')) {
      return tokens[i + 2].value.toLowerCase();
    }
  }
  return null;
}

function relacionDe(tokens: Token[]): NombreRelacion | null {
  const n = nombreTrasInfoSchema(tokens);
  return n && n in RELACIONES ? n : null;
}

function parsear(tokens: Token[], rel: NombreRelacion): ConsultaInfoSchema {
  const COLUMNAS = new Set<string>(RELACIONES[rel].output.map((c) => c.name));
  let i = 0;
  const fin = () => i >= tokens.length;
  const mira = (k = 0): Token | undefined => tokens[i + k];
  const esPalabra = (p: string, k = 0) => { const t = mira(k); return !!t && t.kind === 'word' && t.upper === p; };
  const esOp = (o: string, k = 0) => { const t = mira(k); return !!t && t.kind === 'op' && t.value === o; };
  const comer = () => tokens[i++];
  const exigePalabra = (p: string, que: string) => {
    if (!esPalabra(p)) throw new NoSoportado(`Se esperaba ${que}.`);
    return comer();
  };

  // ── nombre de columna (palabra o identificador citado), validado contra el output
  const columna = (): string => {
    const t = mira();
    if (!t || (t.kind !== 'word' && t.kind !== 'ident')) throw new NoSoportado('Se esperaba un nombre de columna.');
    comer();
    // Admite `columns.col` / `information_schema.columns.col` — se queda el último.
    let nombre = t.value;
    while (esOp('.')) {
      comer();
      const s = mira();
      if (!s || (s.kind !== 'word' && s.kind !== 'ident')) throw new NoSoportado('Referencia de columna incompleta.');
      comer();
      nombre = s.value;
    }
    const bajo = nombre.toLowerCase();
    if (!COLUMNAS.has(bajo)) {
      throw new NoSoportado(
        `"${nombre}" no es una columna de ${RELACIONES[rel].nombre} (${[...COLUMNAS].join(', ')}).`,
      );
    }
    return bajo;
  };

  const valor = (): Valor => {
    const t = mira();
    if (!t) throw new NoSoportado('Se esperaba un valor.');
    if (t.kind === 'string') { comer(); return t.value; }
    if (t.kind === 'number') { comer(); return Number(t.value); }
    if (t.kind === 'op' && t.value === '-' && mira(1)?.kind === 'number') { comer(); return -Number(comer().value); }
    throw new NoSoportado('Sólo se admiten literales (cadena o número) como valor.');
  };

  // ── SELECT …
  exigePalabra('SELECT', 'SELECT');
  let proyeccion: ConsultaInfoSchema['proyeccion'];
  if (esOp('*') && (esPalabra('FROM', 1))) {
    comer();
    proyeccion = { t: 'todas' };
  } else if (esPalabra('COUNT') && esOp('(', 1) && esOp('*', 2) && esOp(')', 3)) {
    i += 4;
    let alias = 'count';
    if (esPalabra('AS')) { comer(); const a = mira(); if (!a || (a.kind !== 'word' && a.kind !== 'ident')) throw new NoSoportado('Alias inválido.'); alias = comer().value; }
    else if (mira()?.kind === 'ident' || (mira()?.kind === 'word' && !esPalabra('FROM'))) alias = comer().value;
    proyeccion = { t: 'conteo', alias };
  } else {
    const items: Array<{ col: string; alias: string }> = [];
    for (;;) {
      const col = columna();
      let alias = col;
      if (esPalabra('AS')) {
        comer();
        const a = mira();
        if (!a || (a.kind !== 'word' && a.kind !== 'ident')) throw new NoSoportado('Alias inválido.');
        alias = comer().value;
      } else if (mira() && (mira()!.kind === 'ident' || (mira()!.kind === 'word' && !esPalabra('FROM')))) {
        alias = comer().value;
      }
      items.push({ col, alias });
      if (esOp(',')) { comer(); continue; }
      break;
    }
    proyeccion = { t: 'cols', items };
  }

  // ── FROM information_schema.columns
  exigePalabra('FROM', 'FROM');
  {
    const partes: string[] = [];
    for (;;) {
      const t = mira();
      if (!t || (t.kind !== 'word' && t.kind !== 'ident')) throw new NoSoportado('Referencia de tabla inválida.');
      comer();
      partes.push(t.value.toLowerCase());
      if (esOp('.')) { comer(); continue; }
      break;
    }
    const cola = partes.slice(-2).join('.');
    if (cola !== RELACIONES[rel].nombre) {
      throw new NoSoportado(
        `Sólo se puede consultar ${Object.values(RELACIONES).map((r) => r.nombre).join(' · ')} por esta vía ` +
        `(llegó "${partes.join('.')}").`,
      );
    }
    // Sin alias de tabla, sin JOIN, sin coma: el catálogo no se cruza con nada aquí.
    if (esOp(',') || esPalabra('JOIN') || esPalabra('LEFT') || esPalabra('RIGHT') || esPalabra('INNER') || esPalabra('FULL') || esPalabra('CROSS')) {
      // M5 · N5 — ya SÍ está soportado, pero no por esta vía: el evaluador cerrado no
      // hace joins a propósito (es lo que impide ejecutar SQL de usuario contra Index).
      // Lo contesta el MOTOR, con la relación viajando como CTE literal. Se marca para
      // que la superficie NO lo convierta en un 400.
      throw new AlMotor('Cruzar information_schema con otra tabla lo contesta el motor.');
    }
  }

  // ── WHERE
  const predicado = (): Predicado => {
    const col = columna();
    if (esPalabra('IS')) {
      comer();
      const neg = esPalabra('NOT') ? (comer(), true) : false;
      exigePalabra('NULL', 'NULL');
      return { t: 'nulo', col, neg };
    }
    let neg = false;
    if (esPalabra('NOT')) { comer(); neg = true; }
    if (esPalabra('LIKE') || esPalabra('ILIKE')) {
      const ci = comer().upper === 'ILIKE';
      const v = valor();
      if (typeof v !== 'string') throw new NoSoportado('El patrón de LIKE debe ser una cadena.');
      return { t: 'like', col, patron: v, ci, neg };
    }
    if (esPalabra('IN')) {
      comer();
      if (!esOp('(')) throw new NoSoportado('Se esperaba "(" tras IN.');
      comer();
      const vs: Valor[] = [];
      for (;;) {
        vs.push(valor());
        if (esOp(',')) { comer(); continue; }
        break;
      }
      if (!esOp(')')) throw new NoSoportado('Se esperaba ")" al cerrar IN.');
      comer();
      return { t: 'in', col, vs, neg };
    }
    if (neg) throw new NoSoportado('NOT sólo acompaña a LIKE/ILIKE/IN.');
    const t = mira();
    if (!t || t.kind !== 'op' || !['=', '<>', '!=', '<', '<=', '>', '>='].includes(t.value)) {
      throw new NoSoportado('Se esperaba un comparador (= <> != < <= > >=), LIKE, IN o IS NULL.');
    }
    const op = comer().value;
    return { t: 'cmp', col, op, v: valor() };
  };

  const condicionAnd = (): Condicion => {
    let izq: Condicion = { t: 'pred', p: predicado() };
    while (esPalabra('AND')) { comer(); izq = { t: 'and', l: izq, r: { t: 'pred', p: predicado() } }; }
    return izq;
  };
  const condicion = (): Condicion => {
    let izq = condicionAnd();
    while (esPalabra('OR')) { comer(); izq = { t: 'or', l: izq, r: condicionAnd() }; }
    return izq;
  };

  let donde: Condicion | null = null;
  if (esPalabra('WHERE')) { comer(); donde = condicion(); }

  // ── ORDER BY
  const orden: Array<{ col: string; desc: boolean }> = [];
  if (esPalabra('ORDER')) {
    comer();
    exigePalabra('BY', 'BY tras ORDER');
    for (;;) {
      const col = columna();
      let desc = false;
      if (esPalabra('ASC')) comer();
      else if (esPalabra('DESC')) { comer(); desc = true; }
      orden.push({ col, desc });
      if (esOp(',')) { comer(); continue; }
      break;
    }
  }

  // ── LIMIT
  let limite: number | null = null;
  if (esPalabra('LIMIT')) {
    comer();
    const t = mira();
    if (!t || t.kind !== 'number') throw new NoSoportado('LIMIT necesita un número.');
    comer();
    limite = Math.max(0, Math.floor(Number(t.value)));
  }

  if (!fin()) {
    const t = mira()!;
    throw new NoSoportado(`No se entiende "${t.value}" a partir de la posición ${t.start}.`);
  }

  return { proyeccion, donde, orden, limite };
}

// ── ④ EL EVALUADOR — sobre las filas, en proceso ─────────────────────────────

export type FilaInfoSchema = Record<string, unknown>;

function comoRegex(patron: string, ci: boolean): RegExp {
  // LIKE de SQL: `%` = cualquier cosa, `_` = un carácter. El resto, literal.
  const esc = patron.replace(/[.*+^${}()|[\]\\?]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${esc}$`, ci ? 'is' : 's');
}

function comparar(a: unknown, b: Valor): number | null {
  if (a === null || a === undefined) return null;           // NULL no compara
  if (typeof b === 'number') {
    const na = typeof a === 'number' ? a : Number(a);
    if (Number.isNaN(na)) return null;
    return na < b ? -1 : na > b ? 1 : 0;
  }
  const sa = String(a);
  return sa < b ? -1 : sa > b ? 1 : 0;
}

function evalPred(p: Predicado, fila: FilaInfoSchema): boolean {
  const v = fila[p.col];
  switch (p.t) {
    case 'nulo': {
      const esNulo = v === null || v === undefined;
      return p.neg ? !esNulo : esNulo;
    }
    case 'like': {
      if (v === null || v === undefined) return false;
      const casa = comoRegex(p.patron, p.ci).test(String(v));
      return p.neg ? !casa : casa;
    }
    case 'in': {
      if (v === null || v === undefined) return false;
      const dentro = p.vs.some((x) => comparar(v, x) === 0);
      return p.neg ? !dentro : dentro;
    }
    case 'cmp': {
      const c = comparar(v, p.v);
      if (c === null) return false;                          // SQL: NULL ⇒ desconocido
      switch (p.op) {
        case '=': return c === 0;
        case '<>': case '!=': return c !== 0;
        case '<': return c < 0;
        case '<=': return c <= 0;
        case '>': return c > 0;
        case '>=': return c >= 0;
        default: return false;
      }
    }
  }
}

function evalCond(c: Condicion, fila: FilaInfoSchema): boolean {
  if (c.t === 'pred') return evalPred(c.p, fila);
  if (c.t === 'and') return evalCond(c.l, fila) && evalCond(c.r, fila);
  return evalCond(c.l, fila) || evalCond(c.r, fila);
}

/**
 * Evalúa la consulta reconocida sobre las filas del catálogo. Puro: sin red, sin BD.
 * `limitePorDefecto` es el auto-LIMIT del editor cuando la consulta no trae LIMIT —
 * y aquí sí se aplica siempre, sin el `includes('LIMIT')` que se saltaba un
 * `credit_limit` (defecto medido nº3).
 */
export function evaluarInfoSchema(
  c: ConsultaInfoSchema,
  filas: FilaInfoSchema[],
  limitePorDefecto: number,
): FilaInfoSchema[] {
  let out = c.donde ? filas.filter((f) => evalCond(c.donde!, f)) : filas.slice();

  if (c.proyeccion.t === 'conteo') return [{ [c.proyeccion.alias]: out.length }];

  if (c.orden.length > 0) {
    out.sort((a, b) => {
      for (const o of c.orden) {
        const va = a[o.col], vb = b[o.col];
        const na = va === null || va === undefined;
        const nb = vb === null || vb === undefined;
        if (na && nb) continue;
        if (na) return 1;                                    // NULLS LAST, siempre
        if (nb) return -1;
        let r: number;
        if (typeof va === 'number' && typeof vb === 'number') r = va < vb ? -1 : va > vb ? 1 : 0;
        else r = String(va) < String(vb) ? -1 : String(va) > String(vb) ? 1 : 0;
        if (r !== 0) return o.desc ? -r : r;
      }
      return 0;
    });
  }

  const tope = c.limite ?? limitePorDefecto;
  out = out.slice(0, tope);

  if (c.proyeccion.t === 'todas') return out;
  const items = c.proyeccion.items;
  return out.map((f) => {
    const o: FilaInfoSchema = {};
    for (const it of items) o[it.alias] = f[it.col] ?? null;
    return o;
  });
}
