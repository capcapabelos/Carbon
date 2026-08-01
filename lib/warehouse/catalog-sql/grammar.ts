// lib/warehouse/catalog-sql/grammar.ts
//
// M3 · F3 · LA GRAMÁTICA DE CATÁLOGO — declarada como DATOS, con su esquema de salida.
//
// Es la pieza donde Carbon SQL *es* propio. Y que sea nuestra es una DECISIÓN, no una
// deuda: la forma la valida Spark, donde un comando de catálogo es un `RunnableCommand`
// con un `output` declarado que se resuelve contra el SessionCatalog **en el driver** y
// no se distribuye jamás al ejecutor. Traducido a Carbon: Node es el driver, **Index es
// el catálogo**, duck-server es el ejecutor — y el ejecutor no sabe de quién es cada
// tabla, así que no puede contestar estas preguntas.
//
// Tres propiedades que no tenía la cadena de 10 regex que sustituye:
//
//   ① **La gramática es una tabla, no código.** Añadir un comando es una fila; el
//      reconocedor no cambia. Y cada comando declara `desde:` — crecer exige VERSIÓN
//      NUEVA del contrato, no un `if` más (§7.4 de la spec).
//   ② **Cada comando declara su `output`.** «SHOW devuelve unas columnas» pasa de
//      folclore a contrato testeable.
//   ③ **Deny-by-default en la frontera.** Lo que huele a catálogo y no casa NINGUNA
//      forma se rechaza **con su motivo y las formas admitidas**. Nunca cae al motor:
//      el motor contestaría con identidades físicas de todos los tenants (H·B).
//
// La CONGELACIÓN es parte del contrato: estos son los comandos de v1. Uno nuevo es una
// decisión explícita con versión, no un añadido silencioso.

import { tokenize, partirSentencias, type Token } from './tokens';
import {
  reconocerInfoSchema, RELACIONES, type ConsultaInfoSchema, type NombreRelacion,
} from './information-schema';

// ── Los LÍMITES del contrato ─────────────────────────────────────────────────

/**
 * Tope de objetos del Warehouse leídos por principal.
 *
 * Vive AQUÍ, con la gramática, y no con la lectura que lo aplica: es parte del
 * contrato publicado, y quien publica la superficie tiene que poder leerlo **sin
 * abrir una conexión** (el harness corre en frío).
 *
 * Antes había dos topes distintos y ninguno declarado — uno era un `.limit(500)` en el
 * resolutor y el otro el máximo que PostgREST decidiera. Un tope es una decisión
 * legítima (Snowflake declara 10.000 filas para `SHOW`), pero **tiene que ser uno y
 * estar escrito**.
 */
export const TOPE_OBJETOS = 5000;

// ── El contrato de salida ────────────────────────────────────────────────────

export interface ColumnaSalida { name: string; type: 'string' | 'number' | 'boolean' }
const c = (name: string, type: ColumnaSalida['type'] = 'string'): ColumnaSalida => ({ name, type });

// ── Las piezas de una forma ──────────────────────────────────────────────────

type Pieza =
  /** Palabra obligatoria. */
  | { k: 'kw'; p: string }
  /** Una de varias, obligatoria; si `campo`, se anota cuál. */
  | { k: 'alt'; ps: string[]; campo?: string }
  /** Palabra opcional → bandera. */
  | { k: 'opt'; p: string; campo: string }
  /** Secuencia opcional (`OR REPLACE`, `IF NOT EXISTS`) → bandera. */
  | { k: 'optSeq'; ps: string[]; campo: string }
  /** Nombre cualificado obligatorio, con TOPE de niveles. */
  | { k: 'ref'; campo: string; niveles: number }
  /** `[IN|FROM cat[.sch]]`, con tope de niveles. */
  | { k: 'coord'; niveles: number }
  /** `[LIKE '<glob>']`. */
  | { k: 'like' }
  /** `[LIMIT n]`. */
  | { k: 'limit' }
  /** El resto CRUDO del SQL (el cuerpo de una vista). Consume hasta el final. */
  | { k: 'resto'; campo: string };

const kw = (p: string): Pieza => ({ k: 'kw', p });
const alt = (ps: string[], campo?: string): Pieza => ({ k: 'alt', ps, campo });
const opt = (p: string, campo: string): Pieza => ({ k: 'opt', p, campo });
const optSeq = (ps: string[], campo: string): Pieza => ({ k: 'optSeq', ps, campo });
const ref = (campo: string, niveles = 3): Pieza => ({ k: 'ref', campo, niveles });
const coord = (niveles = 2): Pieza => ({ k: 'coord', niveles });
const like = (): Pieza => ({ k: 'like' });
const limit = (): Pieza => ({ k: 'limit' });
const resto = (campo: string): Pieza => ({ k: 'resto', campo });

export interface Comando {
  nombre: string;
  /** Versión del contrato en que entró. Crecer exige una nueva. */
  desde: 'v1';
  /** La sintaxis, como se publica. */
  sintaxis: string;
  forma: Pieza[];
  /** El esquema de salida declarado — el contrato con quien lo teclea. */
  output: ColumnaSalida[];
  /** Columnas extra cuando la forma lleva EXTENDED. */
  outputExtendido?: ColumnaSalida[];
  /** Traduce los campos casados a lo que consume el handler. */
  construye: (f: Campos) => ComandoCatalogo;
}

export type Campos = Record<string, any>;

// ── Lo que produce el reconocedor (lo que consumen los handlers) ─────────────

export type ComandoCatalogo =
  | { tipo: 'rename'; lote: Array<{ oldRef: string; newTable: string }> }
  | { tipo: 'create_view'; parsed: { name: string; body: string; orReplace: boolean; ifNotExists: boolean } }
  | { tipo: 'drop_view'; parsed: { ref: string; ifExists: boolean } }
  | { tipo: 'describe'; parsed: { kind: 'table' | 'extended' | 'history'; ref: string; limit?: number } }
  | { tipo: 'show'; parsed: { kind: 'schemas' | 'tables' | 'table_extended' | 'views' | 'columns'; ref?: string; catalog?: string; schema?: string; like?: string; extended: boolean } }
  | { tipo: 'info_schema'; relacion: NombreRelacion; consulta: ConsultaInfoSchema }
  /** Huele a catálogo y no casa ninguna forma declarada → 400 con su motivo. */
  | { tipo: 'rechazado'; error: string; alMotor?: boolean }
  /** No es catálogo: sigue su camino hacia el motor. */
  | { tipo: 'ninguno' };

// ── LA GRAMÁTICA (congelada · v1) ────────────────────────────────────────────

export const GRAMATICA: Comando[] = [
  {
    nombre: 'SHOW SCHEMAS', desde: 'v1',
    sintaxis: "SHOW { SCHEMAS | DATABASES } [EXTENDED] [{IN|FROM} <cat>] [LIKE '<glob>']",
    forma: [kw('SHOW'), alt(['SCHEMAS', 'DATABASES']), opt('EXTENDED', 'extended'), coord(1), like()],
    output: [c('catalog'), c('schema')],
    outputExtendido: [c('num_tables', 'number')],
    construye: (f) => ({ tipo: 'show', parsed: { kind: 'schemas', catalog: f.catalog, like: f.like, extended: !!f.extended } }),
  },
  {
    nombre: 'SHOW TABLE EXTENDED', desde: 'v1',
    sintaxis: "SHOW TABLE EXTENDED [{IN|FROM} <cat>[.<sch>]] [LIKE '<glob>']",
    forma: [kw('SHOW'), kw('TABLE'), kw('EXTENDED'), coord(2), like()],
    output: [c('database'), c('tableName'), c('tier'), c('rows', 'number'), c('size_bytes', 'number'), c('location'), c('owner'), c('service')],
    construye: (f) => ({ tipo: 'show', parsed: { kind: 'table_extended', catalog: f.catalog, schema: f.schema, like: f.like, extended: true } }),
  },
  {
    nombre: 'SHOW TABLES', desde: 'v1',
    sintaxis: "SHOW TABLES [EXTENDED] [{IN|FROM} <cat>[.<sch>]] [LIKE '<glob>']",
    forma: [kw('SHOW'), kw('TABLES'), opt('EXTENDED', 'extended'), coord(2), like()],
    output: [c('database'), c('tableName'), c('isTemporary', 'boolean'), c('tier')],
    outputExtendido: [c('rows', 'number'), c('size_bytes', 'number'), c('location'), c('owner'), c('service')],
    construye: (f) => ({ tipo: 'show', parsed: { kind: f.extended ? 'table_extended' : 'tables', catalog: f.catalog, schema: f.schema, like: f.like, extended: !!f.extended } }),
  },
  {
    nombre: 'SHOW VIEWS', desde: 'v1',
    sintaxis: "SHOW VIEWS [{IN|FROM} <cat>[.<sch>]] [LIKE '<glob>']",
    forma: [kw('SHOW'), kw('VIEWS'), coord(2), like()],
    output: [c('database'), c('viewName'), c('isTemporary', 'boolean'), c('definition')],
    construye: (f) => ({ tipo: 'show', parsed: { kind: 'views', catalog: f.catalog, schema: f.schema, like: f.like, extended: false } }),
  },
  {
    // ⭐ NUEVO en F3. Era paridad Databricks que faltaba, y su ausencia no era neutral:
    // al no reconocerse, `SHOW COLUMNS` CAÍA AL MOTOR (defecto nº7).
    nombre: 'SHOW COLUMNS', desde: 'v1',
    sintaxis: 'SHOW COLUMNS {IN|FROM} <tabla>',
    forma: [kw('SHOW'), kw('COLUMNS'), alt(['IN', 'FROM']), ref('ref', 3)],
    output: [c('col_name'), c('data_type'), c('nullable')],
    construye: (f) => ({ tipo: 'show', parsed: { kind: 'columns', ref: f.ref, extended: false } }),
  },
  {
    nombre: 'DESCRIBE HISTORY', desde: 'v1',
    sintaxis: 'DESCRIBE HISTORY <tabla> [LIMIT <n>]',
    forma: [alt(['DESCRIBE', 'DESC']), kw('HISTORY'), ref('ref', 3), limit()],
    output: [c('txn'), c('operation'), c('status'), c('row_count', 'number'), c('size_bytes', 'number'), c('committed_at')],
    construye: (f) => ({ tipo: 'describe', parsed: { kind: 'history', ref: f.ref, limit: f.limit } }),
  },
  {
    nombre: 'DESCRIBE', desde: 'v1',
    sintaxis: 'DESCRIBE [TABLE] [EXTENDED] <tabla>',
    forma: [alt(['DESCRIBE', 'DESC']), opt('TABLE', 'tabla'), opt('EXTENDED', 'extended'), ref('ref', 3)],
    output: [c('col_name'), c('data_type'), c('nullable')],
    outputExtendido: [c('# Detailed Table Information')],
    construye: (f) => ({ tipo: 'describe', parsed: { kind: f.extended ? 'extended' : 'table', ref: f.ref } }),
  },
  {
    nombre: 'ALTER TABLE … RENAME TO', desde: 'v1',
    sintaxis: 'ALTER TABLE <tabla> RENAME TO <tabla>',
    forma: [kw('ALTER'), kw('TABLE'), ref('oldRef', 3), kw('RENAME'), kw('TO'), ref('destino', 3)],
    output: [c('action'), c('from'), c('to'), c('tier')],
    construye: (f) => ({
      tipo: 'rename',
      // El destino puede venir cualificado; el NOMBRE es su último segmento (y su
      // prefijo medallón es lo que estampa el tier).
      lote: [{ oldRef: f.oldRef, newTable: String(f.destino).split('.').pop()! }],
    }),
  },
  {
    nombre: 'CREATE VIEW', desde: 'v1',
    sintaxis: 'CREATE [OR REPLACE] [TEMPORARY] VIEW [IF NOT EXISTS] <vista> AS <select>',
    forma: [
      kw('CREATE'), optSeq(['OR', 'REPLACE'], 'orReplace'), opt('TEMPORARY', 'temp'), opt('TEMP', 'temp'),
      kw('VIEW'), optSeq(['IF', 'NOT', 'EXISTS'], 'ifNotExists'), ref('nombre', 3), kw('AS'), resto('body'),
    ],
    output: [c('action'), c('name'), c('tier')],
    construye: (f) => ({
      tipo: 'create_view',
      parsed: { name: String(f.nombre).split('.').pop()!, body: f.body, orReplace: !!f.orReplace, ifNotExists: !!f.ifNotExists },
    }),
  },
  {
    nombre: 'DROP VIEW', desde: 'v1',
    sintaxis: 'DROP VIEW [IF EXISTS] <vista>',
    forma: [kw('DROP'), kw('VIEW'), optSeq(['IF', 'EXISTS'], 'ifExists'), ref('ref', 3)],
    output: [c('action'), c('view')],
    construye: (f) => ({ tipo: 'drop_view', parsed: { ref: f.ref, ifExists: !!f.ifExists } }),
  },
];

/** `information_schema` tiene su propia gramática (son CONSULTAS, no comandos):
 *  `information-schema.ts`. Se declaran aquí para que la superficie publicada esté
 *  completa en un solo sitio. */
export const CONSULTAS_DECLARADAS = Object.values(RELACIONES).map((r) => ({
  nombre: r.nombre,
  desde: r.desde,
  sintaxis: `SELECT … FROM ${r.nombre} [WHERE …] [ORDER BY …] [LIMIT n]`,
  output: r.output,
}));

/**
 * La semántica del `LIKE` de un SHOW: un **glob**, no un LIKE de SQL. Es parte del
 * contrato, por eso vive con la gramática.
 *
 * `*` y `%` son «cualquier cosa» y **`?` es UN carácter**. Antes `?` no se escapaba y
 * se colaba como cuantificador de la regex: `venta?` casaba `vent` y NO `ventas` — ni
 * comodín ni literal, sino la tercera cosa que nadie espera.
 */
export function globToRegex(glob: string): RegExp {
  const esc = glob
    .replace(/[.+^${}()|[\]\\?]/g, '\\$&')
    .replace(/[*%]/g, '.*')
    .replace(/\\\?/g, '.');
  return new RegExp(`^${esc}$`, 'i');
}

// ── El reconocedor ÚNICO, dirigido por la tabla ──────────────────────────────

/** Palabras que NO pueden abrir un nombre de tabla: si aparecen en posición de `ref`,
 *  lo que hay es una CONSULTA, no una referencia. Es lo que hace que
 *  `DESCRIBE SELECT 1` se rechace en vez de convertirse en la tabla «SELECT 1». */
const NO_ES_REF = new Set([
  'SELECT', 'WITH', 'FROM', 'VALUES', 'PIVOT', 'UNPIVOT', 'SUMMARIZE', 'TABLE', 'QUERY',
]);

interface Fallo { i: number; motivo: string }

function casar(cmd: Comando, tokens: Token[], fuente: string): { campos: Campos } | { fallo: Fallo } {
  const campos: Campos = {};
  let i = 0;
  const fallo = (motivo: string): { fallo: Fallo } => ({ fallo: { i, motivo } });

  const esNombre = (t?: Token) => !!t && (t.kind === 'word' || t.kind === 'ident');
  const leerRef = (niveles: number, campo: string): Fallo | null => {
    const t = tokens[i];
    if (!esNombre(t)) return { i, motivo: 'falta el nombre de la tabla' };
    if (t.kind === 'word' && NO_ES_REF.has(t.upper)) {
      return { i, motivo: `«${t.value}» abre una consulta, no una tabla` };
    }
    const partes = [t.value];
    i++;
    while (tokens[i]?.kind === 'op' && tokens[i].value === '.' && esNombre(tokens[i + 1])) {
      partes.push(tokens[i + 1].value);
      i += 2;
    }
    if (partes.length > niveles) {
      return { i, motivo: `«${partes.join('.')}» tiene ${partes.length} niveles y aquí caben ${niveles}` };
    }
    campos[campo] = partes.join('.');
    return null;
  };

  for (const pz of cmd.forma) {
    const t = tokens[i];
    switch (pz.k) {
      case 'kw':
        if (!(t?.kind === 'word' && t.upper === pz.p)) return fallo(`se esperaba ${pz.p}`);
        i++;
        break;
      case 'alt': {
        if (!(t?.kind === 'word' && pz.ps.includes(t.upper))) return fallo(`se esperaba ${pz.ps.join(' o ')}`);
        if (pz.campo) campos[pz.campo] = t.upper;
        i++;
        break;
      }
      case 'opt':
        if (t?.kind === 'word' && t.upper === pz.p) { campos[pz.campo] = true; i++; }
        break;
      case 'optSeq': {
        const casa = pz.ps.every((p, k) => tokens[i + k]?.kind === 'word' && tokens[i + k].upper === p);
        if (casa) { campos[pz.campo] = true; i += pz.ps.length; }
        break;
      }
      case 'ref': {
        const f = leerRef(pz.niveles, pz.campo);
        if (f) return { fallo: f };
        break;
      }
      case 'coord': {
        if (t?.kind === 'word' && (t.upper === 'IN' || t.upper === 'FROM')) {
          i++;
          const f = leerRef(pz.niveles, '__coord');
          if (f) return { fallo: f };
          const partes = String(campos.__coord).split('.');
          delete campos.__coord;
          campos.catalog = partes[0];
          if (partes.length >= 2) campos.schema = partes[1];
        }
        break;
      }
      case 'like': {
        if (t?.kind === 'word' && t.upper === 'LIKE') {
          i++;
          if (tokens[i]?.kind !== 'string') return fallo("LIKE necesita un patrón entre comillas simples");
          campos.like = tokens[i].value;
          i++;
        }
        break;
      }
      case 'limit': {
        if (t?.kind === 'word' && t.upper === 'LIMIT') {
          i++;
          if (tokens[i]?.kind !== 'number') return fallo('LIMIT necesita un número');
          campos.limit = parseInt(tokens[i].value, 10);
          i++;
        }
        break;
      }
      case 'resto': {
        if (!t) return fallo('falta el cuerpo');
        campos[pz.campo] = fuente.slice(t.start).trim();
        i = tokens.length;
        break;
      }
    }
  }

  if (i < tokens.length) {
    return fallo(`sobra «${tokens[i].value}»`);
  }
  return { campos };
}

/** Las familias que RECLAMAMOS: si un SQL empieza así, o lo casa una forma declarada o
 *  se rechaza — nunca cae al motor. Deliberadamente estrecha: un `CREATE TABLE` o un
 *  `ALTER TABLE … ADD COLUMN` NO son nuestros, siguen su camino al path de escritura. */
function familiaDeCatalogo(tokens: Token[]): string | null {
  const p = (k: number) => (tokens[k]?.kind === 'word' ? tokens[k].upper : '');
  if (p(0) === 'SHOW') return 'SHOW';
  if (p(0) === 'DESCRIBE' || p(0) === 'DESC') return 'DESCRIBE';
  if (p(0) === 'USE') return 'USE';
  if (p(0) === 'DROP' && p(1) === 'VIEW') return 'DROP VIEW';
  if (p(0) === 'ALTER' && p(1) === 'TABLE' && tokens.some((t) => t.kind === 'word' && t.upper === 'RENAME')) return 'ALTER … RENAME';
  if (p(0) === 'CREATE') {
    // CREATE [OR REPLACE] [TEMP|TEMPORARY] VIEW — sólo la VISTA es nuestra.
    for (let k = 1; k <= 4; k++) {
      if (p(k) === 'VIEW') return 'CREATE VIEW';
      if (!['OR', 'REPLACE', 'TEMP', 'TEMPORARY'].includes(p(k))) break;
    }
  }
  return null;
}

const formasDe = (familia: string) =>
  GRAMATICA.filter((cmd) => cmd.sintaxis.toUpperCase().startsWith(familia.split(' ')[0]))
    .map((cmd) => cmd.sintaxis);

/**
 * SQL → comando de catálogo. **El único reconocedor.**
 *
 * Orden: separar sentencias → lote de renames (el único multi-sentencia admitido) →
 * casar contra la gramática → si huele a catálogo y no casa, RECHAZO DECLARADO →
 * si no, `information_schema` → si tampoco, al motor.
 */
export function reconocerCatalogo(sqlCrudo: string): ComandoCatalogo {
  let sentencias: string[];
  try {
    sentencias = partirSentencias(sqlCrudo);
  } catch {
    return { tipo: 'ninguno' };
  }
  if (sentencias.length === 0) return { tipo: 'ninguno' };

  /** `null` = no tokeniza (comilla sin cerrar). No es un comando de catálogo: que lo
   *  rechace el motor con su propio error, que será mejor que el nuestro. */
  const tokensDe = (s: string): Token[] | null => {
    try { return tokenize(s); } catch { return null; }
  };

  // ── El LOTE de renames: el único multi-sentencia que existe, porque es un caso de
  //    uso real (el usuario pega un tiering entero). Todas o ninguna.
  if (sentencias.length > 1) {
    const lote: Array<{ oldRef: string; newTable: string }> = [];
    let todas = true;
    for (const s of sentencias) {
      const tk = tokensDe(s);
      const cmd = GRAMATICA.find((g) => g.nombre === 'ALTER TABLE … RENAME TO')!;
      const r = tk ? casar(cmd, tk, s) : { fallo: { i: 0, motivo: 'no tokeniza' } };
      if ('fallo' in r) { todas = false; break; }
      const construido = cmd.construye(r.campos);
      if (construido.tipo === 'rename') lote.push(...construido.lote);
    }
    if (todas && lote.length > 0) return { tipo: 'rename', lote };

    // Varias sentencias y no es un lote de renames: si alguna huele a catálogo, se
    // rechaza aquí. Antes el `;` no separaba nada y `DESCRIBE t; DESCRIBE u` acababa
    // buscando una tabla llamada «t; DESCRIBE u» (defecto nº5).
    for (const s of sentencias) {
      const tk = tokensDe(s);
      if (tk && familiaDeCatalogo(tk)) {
        return { tipo: 'rechazado', error: 'Una sola sentencia por ejecución (salvo un lote de ALTER TABLE … RENAME TO).' };
      }
    }
    return { tipo: 'ninguno' };
  }

  const sql = sentencias[0];
  const tokens = tokensDe(sql);
  if (!tokens || tokens.length === 0) return { tipo: 'ninguno' };

  let mejor: Fallo | null = null;
  for (const cmd of GRAMATICA) {
    const r = casar(cmd, tokens, sql);
    if ('campos' in r) return cmd.construye(r.campos);
    if (!mejor || r.fallo.i > mejor.i) mejor = r.fallo;
  }

  // ── LA FRONTERA (③) — lo que huele a catálogo no cae al motor NUNCA.
  const familia = familiaDeCatalogo(tokens);
  if (familia) {
    const formas = formasDe(familia);
    return {
      tipo: 'rechazado',
      error:
        `No es una forma de \`${familia}\` que Carbon SQL v1 reconozca` +
        (mejor ? ` (${mejor.motivo})` : '') + '. ' +
        (formas.length ? `Admitidas: ${formas.join(' · ')}.` : '') +
        ' Las preguntas de catálogo las contesta el Warehouse, no el motor.',
    };
  }

  const info = reconocerInfoSchema(sqlCrudo);
  if (info.estado === 'ok') return { tipo: 'info_schema', relacion: info.relacion, consulta: info.consulta };
  // M5 · N5 · `alMotor` no es un rechazo: es «esta forma la contesta el motor».
  if (info.estado === 'no-soportado') {
    return { tipo: 'rechazado', error: info.error, ...(info.alMotor ? { alMotor: true } : {}) };
  }

  return { tipo: 'ninguno' };
}

/** Etiqueta compacta y estable de lo reconocido — lo que compara el harness. */
export function etiquetaDe(cmd: ComandoCatalogo): string {
  switch (cmd.tipo) {
    case 'rename': return `rename(${cmd.lote.map((r) => `${r.oldRef}→${r.newTable}`).join(' · ')})`;
    case 'create_view': return `create_view(${cmd.parsed.name})`;
    case 'drop_view': return `drop_view(${cmd.parsed.ref})`;
    case 'describe': return `describe(${cmd.parsed.kind}, ${cmd.parsed.ref}${cmd.parsed.limit != null ? `, limit=${cmd.parsed.limit}` : ''})`;
    case 'show': {
      const p = cmd.parsed;
      const partes: string[] = [p.kind];
      if (p.ref) partes.push(`ref=${p.ref}`);
      if (p.catalog) partes.push(`cat=${p.catalog}`);
      if (p.schema) partes.push(`sch=${p.schema}`);
      if (p.like) partes.push(`like=${p.like}`);
      return `show(${partes.join(', ')})`;
    }
    case 'info_schema': return `info_schema(${cmd.relacion})`;
    case 'rechazado': return 'rechazo_declarado';
    case 'ninguno': return 'al_motor';
  }
}
