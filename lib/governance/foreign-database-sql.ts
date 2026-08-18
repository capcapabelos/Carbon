// ═══════════════════════════════════════════════════════════════════
// lib/governance/foreign-database-sql.ts
//
// ⭐⭐⭐ FD·1 · LA GRAMÁTICA DE LA BASE FORÁNEA — declarar una base de fuera como
// objeto del catálogo.
//
//   CREATE FOREIGN DATABASE ventas
//     USING CONNECTION pg_norte
//     OPTIONS (database 'ventas_prod')
//
//   DROP FOREIGN DATABASE [IF EXISTS] ventas
//   SHOW FOREIGN DATABASES
//
// ── ⭐ POR QUÉ ESTA GRAMÁTICA **NO** ES AMBIGUA, y las tres anteriores sí ──
//
// C·4, C·5 y F·1 comparten forma con el Warehouse (`SHOW TABLES IN x`,
// `CREATE TABLE t AS SELECT … FROM a.b.c`, `SELECT … FROM a.b.c`), así que ninguna se
// puede reconocer por sintaxis: hay que ir a la base a preguntar si `x` es una conexión.
// Es la **desambiguación por existencia**, y ha costado tres veces.
//
// `CREATE FOREIGN DATABASE` no se parece a nada del Warehouse. Se reconoce por el TEXTO,
// como `CREATE CONNECTION`, y no hay nada que preguntar. ⇒ Esta gramática es barata; lo
// caro era la otra forma de nombrar lo mismo.
//
// ── ⛔⛔ LA REGLA QUE DEFINE ESTA GRAMÁTICA ──────────────────────────
//
//   **El nombre lo da el USUARIO. No se deriva del origen.**
//
// Medido en FD·0 (2026-08-17): en `node-development` la base `neondb` existe en **dos
// servidores distintos**. Derivar el nombre del `database` remoto habría producido dos
// objetos llamados igual, y el primer segmento de `db.esquema.tabla` habría dejado de
// identificar — exactamente la ambigüedad que FD viene a eliminar. Por eso `OPTIONS
// (database '…')` es la coordenada REMOTA y el nombre va delante, separado.
//
// Módulo **puro**: parsea y decide. La I/O vive en `foreign-database-executor.ts`.
// ═══════════════════════════════════════════════════════════════════

import { SEGMENTO, descitar } from '@/lib/warehouse/query/sql-parse';

/** Las opciones que la gramática entiende. Todo lo demás se rechaza CON MOTIVO. */
export const OPCIONES_DE_BASE_FORANEA = ['database'] as const;

/**
 * ⛔ Nombres que no puede tomar una base foránea. **Espejo del CHECK de la base**
 * (`foreign_databases_nombre_no_reservado`), y los dos se cambian juntos.
 *
 * `main` es el catálogo del Warehouse: una base foránea con ese nombre haría que
 * `main.default.ventas` significara dos cosas según quién la lea.
 */
export const NOMBRES_RESERVADOS = ['main', 'system', 'information_schema'];

export interface CrearBaseForanea {
  tipo: 'create-foreign-database';
  nombre: string;
  /** La conexión que la sirve. Es el `SERVER` de SQL/MED. */
  conexion: string;
  /** La base **en el sistema del cliente**. Puede diferir del nombre. */
  remoteDatabase: string;
  /** `IF NOT EXISTS` — no es un error que ya esté. */
  siNoExiste: boolean;
}

export interface BorrarBaseForanea {
  tipo: 'drop-foreign-database';
  nombre: string;
  siExiste: boolean;
}

export interface ListarBasesForaneas {
  tipo: 'show-foreign-databases';
}

export type SentenciaDeBaseForanea =
  | CrearBaseForanea | BorrarBaseForanea | ListarBasesForaneas;

export interface ErrorDeBaseForanea { motivo: string }

export function esErrorDeBaseForanea(
  r: SentenciaDeBaseForanea | ErrorDeBaseForanea,
): r is ErrorDeBaseForanea {
  return (r as ErrorDeBaseForanea).motivo !== undefined;
}

// ── El reconocedor ───────────────────────────────────────────────────

/**
 * Las sentencias que esta gramática intercepta. **La FUENTE**, no una copia del regex —
 * la misma disciplina que `SENTENCIAS_DE_CONEXION`.
 *
 * ⚠️ `SHOW FOREIGN DATABASES` va PRIMERO: comparte prefijo con `SHOW FOREIGN DATABASE…`
 * y un alternador de regex casa la primera rama que puede, así que con el orden inverso
 * el plural nunca se reconocería.
 */
export const SENTENCIAS_DE_BASE_FORANEA = [
  'SHOW FOREIGN DATABASES', 'CREATE FOREIGN DATABASE', 'DROP FOREIGN DATABASE',
] as const;

const RE_BASE_FORANEA = new RegExp(
  `^\\s*(${SENTENCIAS_DE_BASE_FORANEA.map((s) => s.split(' ').join('\\s+')).join('|')})\\b`,
  'i',
);

/** ¿Es de esta gramática? Barato, y **por el TEXTO** — aquí sí se puede. */
export function esGramaticaDeBaseForanea(sql: string): boolean {
  return RE_BASE_FORANEA.test(sql);
}

/** Lo que el autocompletado ofrece. Sólo lo que la puerta admite de verdad. */
export const FORMAS_DE_BASE_FORANEA: string[] = [
  ...SENTENCIAS_DE_BASE_FORANEA,
  'USING CONNECTION',
  'OPTIONS',
  ...OPCIONES_DE_BASE_FORANEA,
];

/** Las palabras sueltas que el RESALTADO debe reconocer. Derivadas de las formas. */
export const LEXICO_DE_BASE_FORANEA: string[] = [
  ...new Set(
    [...FORMAS_DE_BASE_FORANEA, 'IF', 'NOT', 'EXISTS'].flatMap((f) => f.split(' ')),
  ),
].sort();

// ── El parser ────────────────────────────────────────────────────────

/**
 * `database 'ventas_prod'` → el valor. Devuelve el motivo si algo no encaja.
 *
 * ⚠️ Mismo discriminante explícito que `connection-sql.ts`, y por la misma razón que
 * TypeScript cazó allí: un `Record<string,string>` PUEDE tener una clave `motivo`, así
 * que `'motivo' in x` no estrecha nada.
 */
type Opciones =
  | { ok: true; valores: Record<string, string> }
  | { ok: false; motivo: string };

function parseOpciones(cuerpo: string): Opciones {
  const out: Record<string, string> = {};
  const partes = cuerpo.match(/(?:[^,']|'[^']*')+/g) ?? [];
  for (const parte of partes) {
    const t = parte.trim();
    if (!t) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/.exec(t);
    if (!m) return { ok: false, motivo: `no se entendió la opción «${t}». La forma es \`clave 'valor'\`.` };
    const clave = m[1]!.toLowerCase();
    const valor = descitar(m[2]!.trim().replace(/^'|'$/g, ''));
    if (!(OPCIONES_DE_BASE_FORANEA as readonly string[]).includes(clave)) {
      return {
        ok: false,
        motivo:
          `no se admite la opción «${clave}». Las que hay: ${OPCIONES_DE_BASE_FORANEA.join(', ')}. ` +
          'El host, el puerto y la credencial son de la CONEXIÓN, no de la base: repetirlos ' +
          'aquí sería tener dos sitios donde dice a qué servidor se apunta.',
      };
    }
    if (!valor) return { ok: false, motivo: `la opción «${clave}» está vacía.` };
    out[clave] = valor;
  }
  return { ok: true, valores: out };
}

const FORMA_CREAR =
  "`CREATE FOREIGN DATABASE <nombre> USING CONNECTION <conexión> OPTIONS (database '<base remota>')`";

/**
 * ⭐⭐ El parser. Devuelve la sentencia entendida o el motivo por el que no.
 *
 * **Nunca adivina**: en algo que declara de dónde salen los datos de un cliente, «me
 * suena a lo que quería decir» es cómo se acaba espejando la base equivocada.
 */
export function parseBaseForanea(sql: string): SentenciaDeBaseForanea | ErrorDeBaseForanea {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  // ── SHOW FOREIGN DATABASES ───────────────────────────────────────
  if (/^SHOW\s+FOREIGN\s+DATABASES$/i.test(limpio)) return { tipo: 'show-foreign-databases' };
  if (/^SHOW\s+FOREIGN\s+DATABASES\b/i.test(limpio)) {
    return { motivo: '`SHOW FOREIGN DATABASES` no admite argumentos.' };
  }

  // ── DROP FOREIGN DATABASE ────────────────────────────────────────
  const drop = new RegExp(
    String.raw`^DROP\s+FOREIGN\s+DATABASE\s+(?:(IF\s+EXISTS)\s+)?(${SEGMENTO})$`, 'i',
  ).exec(limpio);
  if (drop) {
    return { tipo: 'drop-foreign-database', nombre: descitar(drop[2]!), siExiste: Boolean(drop[1]) };
  }
  if (/^DROP\s+FOREIGN\s+DATABASE\b/i.test(limpio)) {
    return { motivo: 'la forma es `DROP FOREIGN DATABASE [IF EXISTS] <nombre>`.' };
  }

  // ── CREATE FOREIGN DATABASE ──────────────────────────────────────
  const crear = new RegExp(
    String.raw`^CREATE\s+FOREIGN\s+DATABASE\s+(?:(IF\s+NOT\s+EXISTS)\s+)?(${SEGMENTO})\s+` +
    String.raw`USING\s+CONNECTION\s+(${SEGMENTO})\s+OPTIONS\s*\((.*)\)$`, 'i',
  ).exec(limpio);
  if (!crear) return { motivo: `no se entendió la sentencia. La forma es: ${FORMA_CREAR}.` };

  const nombre = descitar(crear[2]!);
  const conexion = descitar(crear[3]!);

  // ⛔ El nombre reservado se rechaza AQUÍ además de en la base. No es duplicar: el CHECK
  // impide el dato malo y esto da el motivo, que un `23514` no da.
  if (NOMBRES_RESERVADOS.includes(nombre.toLowerCase())) {
    return {
      motivo:
        `«${nombre}» está reservado: es como se nombra el catálogo del Warehouse, y una ` +
        `base foránea con ese nombre haría que \`${nombre}.esquema.tabla\` significara dos ` +
        'cosas distintas según quién la lea. Ponle otro nombre.',
    };
  }

  const parsed = parseOpciones(crear[4]!);
  if (!parsed.ok) return { motivo: parsed.motivo };
  const remoteDatabase = parsed.valores.database;
  if (!remoteDatabase) {
    return {
      motivo:
        "falta `database '<base remota>'`: es la base **en el sistema del cliente**, y no " +
        'se deduce del nombre — el nombre es del inquilino y puede ser distinto (de hecho, ' +
        'dos servidores del mismo inquilino pueden servir bases que se llaman igual).',
    };
  }

  return {
    tipo: 'create-foreign-database',
    nombre,
    conexion,
    remoteDatabase,
    siNoExiste: Boolean(crear[1]),
  };
}
