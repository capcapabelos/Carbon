// ═══════════════════════════════════════════════════════════════════
// lib/governance/connection-sql.ts
//
// ⭐⭐ C·2 · LA GRAMÁTICA DE CONEXIONES — declarar un origen externo, en SQL.
//
//   CREATE CONNECTION pg_ventas
//     TYPE POSTGRESQL
//     OPTIONS (host 'db.example', port '5432', database 'ventas', credential 'ventas-ro')
//
//   DROP CONNECTION pg_ventas
//   SHOW CONNECTIONS
//
// ── POR QUÉ NO LLEGA AL MOTOR ───────────────────────────────────────
// Igual que la gramática de gobernanza (G·6): declarar una conexión es un acto del
// CATÁLOGO, no de los datos. No necesita plan, ni ledger, ni compensación — la contesta
// Index. Interceptarla antes del motor no es una optimización: es que el motor no tiene
// nada que decir sobre ella.
//
// ── ⛔⛔ LA REGLA QUE DEFINE ESTA GRAMÁTICA ──────────────────────────
//
//   **El secreto NO cabe en la sentencia.**
//
// `CREATE TABLE … USING JDBC OPTIONS (password 'hunter2')` —el ejemplo canónico de
// Databricks antes de `CREATE CONNECTION`— mete la contraseña en el TEXTO de una query:
// viaja al historial del editor, al ledger, a los logs del motor y a cualquier captura de
// pantalla. No se puede revocar ni rotar sin reescribir SQL.
//
// ⇒ Aquí `credential` es una REFERENCIA a algo que ya existe en `user_credentials` (que
// cifra). Y `password`, `secret`, `token` y compañía **se rechazan con un motivo que
// explica qué hacer**, en vez de ignorarse: un parser que ignora una opción desconocida
// aceptaría la sentencia y dejaría al usuario creyendo que su contraseña se guardó.
//
// Módulo **puro**: parsea y decide. La I/O (crear la fila, resolver la credencial) vive
// fuera, igual que en `grant-sql.ts`.
// ═══════════════════════════════════════════════════════════════════

/** Los tipos de sistema externo admitidos. Corto a propósito: cada uno es un adaptador
 *  que alguien tiene que escribir y mantener, no una fila en una tabla. */
import { SEGMENTO, descitar } from '@/lib/warehouse/query/sql-parse';

export const TIPOS_DE_CONEXION = ['POSTGRESQL'] as const;
export type TipoDeConexion = (typeof TIPOS_DE_CONEXION)[number];

/** Las opciones que la gramática entiende. Todo lo demás se rechaza CON MOTIVO. */
export const OPCIONES_DE_CONEXION = ['host', 'port', 'database', 'credential'] as const;

/**
 * ⛔ Opciones que existen en otros dialectos y que aquí **se rechazan a propósito**.
 * Se enumeran para poder dar un motivo útil en vez de un «opción desconocida».
 */
const OPCIONES_DE_SECRETO = ['password', 'secret', 'token', 'passwd', 'pwd', 'apikey', 'api_key'];

export interface CrearConexion {
  tipo: 'create-connection';
  nombre: string;
  tipoDeConexion: TipoDeConexion;
  host: string;
  port: number;
  database: string;
  /** ⭐ Una REFERENCIA, nunca un valor. Resolverla es I/O. */
  credential: string;
}

export interface BorrarConexion {
  tipo: 'drop-connection';
  nombre: string;
  /** `DROP CONNECTION IF EXISTS` — no es un error que no esté. */
  siExiste: boolean;
}

export interface ListarConexiones {
  tipo: 'show-connections';
}

export type SentenciaDeConexion = CrearConexion | BorrarConexion | ListarConexiones;

export interface ErrorDeConexion {
  motivo: string;
}

export function esErrorDeConexion(
  r: SentenciaDeConexion | ErrorDeConexion,
): r is ErrorDeConexion {
  return (r as ErrorDeConexion).motivo !== undefined;
}

// ── El reconocedor ───────────────────────────────────────────────────

/**
 * Las sentencias que esta gramática intercepta. **La FUENTE**, no una copia del regex:
 * es la misma disciplina que `SENTENCIAS_DE_GOBERNANZA`, y por el mismo motivo — el
 * séptimo sitio de la lista de verbos.
 */
export const SENTENCIAS_DE_CONEXION = [
  'CREATE CONNECTION', 'DROP CONNECTION', 'SHOW CONNECTIONS',
] as const;

const RE_CONEXION = new RegExp(
  `^\\s*(${SENTENCIAS_DE_CONEXION.map((s) => s.split(' ').join('\\s+')).join('|')})\\b`,
  'i',
);

/** ¿Es esta sentencia de la gramática de conexiones? Barato, para decidir si interceptarla. */
export function esGramaticaDeConexion(sql: string): boolean {
  return RE_CONEXION.test(sql);
}

// ── Las formas que se ofrecen y el léxico ────────────────────────────

/** Lo que el autocompletado ofrece. Sólo lo que la puerta admite de verdad. */
export const FORMAS_DE_CONEXION: string[] = [
  ...SENTENCIAS_DE_CONEXION,
  'TYPE POSTGRESQL',
  'OPTIONS',
  ...OPCIONES_DE_CONEXION,
];

/** Las palabras sueltas que el RESALTADO debe reconocer. Derivadas de las formas. */
export const LEXICO_DE_CONEXION: string[] = [
  ...new Set(
    [...FORMAS_DE_CONEXION, ...TIPOS_DE_CONEXION, 'IF', 'EXISTS']
      .flatMap((f) => f.split(' ')),
  ),
].sort();

// ── El parser ────────────────────────────────────────────────────────

const desnudar = (s: string): string => s.trim().replace(/^[`'"]|[`'"]$/g, '');

/**
 * `host 'x', port '5432'` → mapa. Devuelve el motivo si algo no encaja.
 *
 * ⚠️ El resultado va etiquetado (`ok`) en vez de ser `mapa | {motivo}`: un
 * `Record<string,string>` PUEDE tener una clave `motivo`, así que `'motivo' in x` no
 * estrecha nada — TypeScript lo cazó. Un discriminante explícito no se puede confundir.
 */
type Opciones =
  | { ok: true; valores: Record<string, string> }
  | { ok: false; motivo: string };

function parseOpciones(cuerpo: string): Opciones {
  const out: Record<string, string> = {};
  // Se parte por comas que NO estén dentro de comillas: un valor puede llevar una.
  const partes = cuerpo.match(/(?:[^,']|'[^']*')+/g) ?? [];
  for (const parte of partes) {
    const t = parte.trim();
    if (!t) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/.exec(t);
    if (!m) return { ok: false, motivo: `no se entendió la opción «${t}». La forma es \`clave 'valor'\`.` };
    const clave = m[1]!.toLowerCase();
    const valor = desnudar(m[2]!);

    if (OPCIONES_DE_SECRETO.includes(clave)) {
      // ⭐ El motivo dice QUÉ HACER. Un «opción desconocida» aquí dejaría al usuario
      // creyendo que su contraseña se guardó en algún sitio.
      return {
        ok: false,
        motivo:
          `«${clave}» no se admite: un secreto escrito en la sentencia viaja al historial, ` +
          `al ledger y a los logs, y no se puede rotar sin reescribir SQL. ` +
          `Guarda la credencial y refiérela con \`credential '<nombre>'\`.`,
      };
    }
    if (!(OPCIONES_DE_CONEXION as readonly string[]).includes(clave)) {
      return {
        ok: false,
        motivo: `no se admite la opción «${clave}». Las que hay: ${OPCIONES_DE_CONEXION.join(', ')}.`,
      };
    }
    if (!valor) return { ok: false, motivo: `la opción «${clave}» está vacía.` };
    out[clave] = valor;
  }
  return { ok: true, valores: out };
}

/**
 * ⭐⭐ El parser.
 *
 * Devuelve la sentencia entendida o el motivo por el que no. **Nunca adivina**: en algo
 * que declara por dónde entran datos de fuera, «me suena a lo que quería decir» es cómo
 * se acaba apuntando a un servidor que no era.
 */
export function parseConexion(sql: string): SentenciaDeConexion | ErrorDeConexion {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  // ── SHOW CONNECTIONS ─────────────────────────────────────────────
  if (/^SHOW\s+CONNECTIONS$/i.test(limpio)) return { tipo: 'show-connections' };
  if (/^SHOW\s+CONNECTIONS\b/i.test(limpio)) {
    return { motivo: '`SHOW CONNECTIONS` no admite argumentos.' };
  }

  // ── DROP CONNECTION ──────────────────────────────────────────────
  const drop = /^DROP\s+CONNECTION\s+(?:(IF\s+EXISTS)\s+)?(.+)$/i.exec(limpio);
  if (drop) {
    const nombre = desnudar(drop[2]!);
    if (!nombre) return { motivo: 'falta el nombre: `DROP CONNECTION <nombre>`.' };
    return { tipo: 'drop-connection', nombre, siExiste: Boolean(drop[1]) };
  }
  if (/^DROP\s+CONNECTION\b/i.test(limpio)) {
    return { motivo: 'la forma es `DROP CONNECTION [IF EXISTS] <nombre>`.' };
  }

  // ── CREATE CONNECTION ────────────────────────────────────────────
  // ⚠️ O·2 · El nombre es un `SEGMENTO`, no un `\S+`. Con `\S+` un nombre citado con
  // espacios —`"Mi Postgres"`— no casaba, así que la gramática no podía CREAR los nombres
  // que la introspección acababa de aprender a LEER. Dos mitades de la misma regla.
  const crear = new RegExp(
    String.raw`^CREATE\s+CONNECTION\s+(${SEGMENTO})\s+TYPE\s+(\S+)\s+OPTIONS\s*\((.*)\)$`, 'i',
  ).exec(limpio);
  if (!crear) {
    return {
      motivo:
        'no se entendió la sentencia. La forma es: `CREATE CONNECTION <nombre> TYPE ' +
        "POSTGRESQL OPTIONS (host '…', port '5432', database '…', credential '<nombre>')`.",
    };
  }

  const nombre = desnudar(crear[1]!);
  const tipoDeConexion = desnudar(crear[2]!).toUpperCase();
  if (!(TIPOS_DE_CONEXION as readonly string[]).includes(tipoDeConexion)) {
    return {
      motivo:
        `no se admite el tipo «${tipoDeConexion}». Los que hay: ${TIPOS_DE_CONEXION.join(', ')}. ` +
        'Cada tipo es un adaptador que hay que escribir y mantener, así que la lista es corta a propósito.',
    };
  }

  const parsed = parseOpciones(crear[3]!);
  if (!parsed.ok) return { motivo: parsed.motivo };
  const opciones = parsed.valores;

  // ⚠️ Se exigen TODAS: una conexión a medias es una que falla al usarse, lejos de aquí.
  const faltan = OPCIONES_DE_CONEXION.filter((o) => !opciones[o]);
  if (faltan.length) {
    return { motivo: `faltan opciones obligatorias: ${faltan.join(', ')}.` };
  }

  const port = Number(opciones.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { motivo: `«${opciones.port}» no es un puerto válido (1-65535).` };
  }

  return {
    tipo: 'create-connection',
    nombre,
    tipoDeConexion: tipoDeConexion as TipoDeConexion,
    host: opciones.host!,
    port,
    database: opciones.database!,
    credential: opciones.credential!,
  };
}

// ── C·4 · La INTROSPECCIÓN de un origen externo ──────────────────────
//
// ⚠️⚠️ ESTAS FORMAS SON AMBIGUAS, y por eso van aparte de `SENTENCIAS_DE_CONEXION`.
//
//   SHOW SCHEMAS IN pg_ventas          ← ¿una conexión… o un catálogo del warehouse?
//   SHOW TABLES IN pg_ventas.public    ← ¿una conexión… o un schema del warehouse?
//
// La gramática de catálogo (M3) ya reclama esas formas. Si el reconocedor de conexiones
// las interceptara por sintaxis, `SHOW TABLES IN main` —del warehouse— dejaría de
// funcionar. Y al revés: exigir una palabra extra (`IN CONNECTION x`) haría que la
// introspección se escribiera distinto que en cualquier otro dialecto.
//
// ⇒ La desambiguación NO es sintáctica, es **de existencia**: se extrae el nombre, y
// decide el EJECUTOR mirando si hay una conexión que se llame así. Si no la hay,
// devuelve «no es una conexión» y la ruta sigue su camino hasta el catálogo. Es la
// única forma de añadir estas formas sin quitárselas a nadie.

export interface IntrospeccionDeConexion {
  tipo: 'show-schemas-in' | 'show-tables-in';
  /** El nombre que PODRÍA ser una conexión. Comprobarlo es I/O. */
  conexion: string;
  /** Sólo en `show-tables-in`. */
  schema?: string;
}

/**
 * ¿Podría ser introspección de una conexión? Devuelve `null` si ni siquiera tiene la
 * forma. **Que devuelva algo NO significa que la conexión exista** — eso lo decide el
 * ejecutor, y de ahí el nombre.
 *
 * ── ⭐⭐ O·2 · POR QUÉ ADMITE EL NOMBRE CITADO ──────────────────────
 *
 * El patrón era `[A-Za-z_][A-Za-z0-9_]*`, o sea **sólo identificadores pelados**. Medido
 * el 2026-08-17 sobre las conexiones que existen de verdad: **1 de 6 pasaba**. Las otras
 * cinco las creó el asistente y se llaman `PostgreSQL - 2026-08-08T11:58:03Z` — con
 * espacios y dos puntos. El securable estaba bien creado, aparecía en el árbol y **no
 * había manera de escribirlo en una sentencia**.
 *
 * ⇒ La respuesta no es prohibir esos nombres (un nombre es del usuario, y renombrar los
 * que ya existen cambiaría el SQL que alguien tenga guardado): es **citarlos**, que es
 * para lo que existe el identificador citado en cualquier dialecto. La copia y la
 * federación ya lo admitían — ésta era la única de las tres que no, y esa asimetría
 * significaba que una conexión se podía consultar pero no navegar.
 *
 * ⚠️ Y el patrón se IMPORTA de `sql-parse`, no se copia: es el mismo `SEGMENTO` que usa
 * la federación, con su escape de backtick doble incluido. Una segunda copia sería un
 * segundo sitio donde el día de mañana falte un caso — que es exactamente cómo el
 * backtick doble partió una coordenada en su día.
 */
const RE_SCHEMAS_IN = new RegExp(String.raw`^SHOW\s+SCHEMAS\s+IN\s+(${SEGMENTO})$`, 'i');
const RE_TABLES_IN = new RegExp(String.raw`^SHOW\s+TABLES\s+IN\s+(${SEGMENTO})\.(${SEGMENTO})$`, 'i');

export function puedeSerIntrospeccion(sql: string): IntrospeccionDeConexion | null {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  const esquemas = RE_SCHEMAS_IN.exec(limpio);
  if (esquemas) return { tipo: 'show-schemas-in', conexion: descitar(esquemas[1]!) };

  const tablas = RE_TABLES_IN.exec(limpio);
  if (tablas) {
    return { tipo: 'show-tables-in', conexion: descitar(tablas[1]!), schema: descitar(tablas[2]!) };
  }
  return null;
}
