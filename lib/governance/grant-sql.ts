// ═══════════════════════════════════════════════════════════════════
// lib/governance/grant-sql.ts
//
// ⭐⭐⭐ G·6 · LA GRAMÁTICA DE GOBERNANZA — roles y privilegios, escritos en SQL.
//
// ── POR QUÉ ESTO NO VA AL MOTOR ─────────────────────────────────────
// Un `GRANT` es una operación de GOBIERNO, no de datos. Si llegara a Spark, escribiría
// permisos en el catálogo — un segundo plano de autorización que Index no conoce, y la
// divergencia que este repositorio lleva evitando desde el primer día.
//
// Medido: los tres se rechazan hoy **por accidente**, no por decisión —
//   `GRANT …`        → `plan-failed`      («el motor no pudo planificarla»)
//   `REVOKE …`       → `unresolved-table` (¡interpretó el ROL como una tabla!)
//   `SHOW GRANTS …`  → `no-tables`
//
// ── ⭐ POR QUÉ AÑADIR ESTOS VERBOS ES BARATO, Y OTROS NO ────────────
// Un verbo de DATOS (`INSERT`, `CTAS`) es caro porque necesita una CAPACIDAD que puede no
// existir: `INSERT` no entra porque su fuente lleva un nombre lógico que la escritura no
// resuelve; `CTAS` no entra porque nacer es un acto del catálogo. No es la lista lo que
// los frena.
//
// Estos no necesitan ninguna: **no llegan al motor**. Ni resolución de nombres, ni plan,
// ni ledger, ni compensación. Los contesta Index y ya.
//
// ── LAS DOS REGLAS QUE GOBIERNAN ESTE MÓDULO ────────────────────────
//
// ① **Los PRIVILEGIOS van a ROLES, nunca a personas.** Un email en un `GRANT SELECT` se
//    rechaza con un motivo que dice qué hacer. Snowflake hace lo mismo; UC lo hace con
//    grupos del IdP.
//
// ② ⭐ **Pero `GRANT ROLE … TO 'persona'` es CORRECTO y necesario.** No contradice ①:
//    aquélla prohíbe colgar un privilegio de una persona; ésta mete a la persona DENTRO
//    del rol, que es el mecanismo que ① presupone. Confundirlas bloquea justo lo que hay
//    que permitir — y estuvo a punto de pasar.
//
// ── ⚠️ EL MAPEO DE `SELECT`, QUE NO ES OBVIO ────────────────────────
// `SELECT` concede **DOS** privilegios: `TABLE_READ_DATA` y `TABLE_READ_PROPERTIES`. Está
// medido: el primer 403 de una persona contra el catálogo fue *«falta
// TABLE_READ_PROPERTIES»* — sin él no se puede ni cargar la tabla.
//
// ⚠️ Y `*_FULL_METADATA` **no** aparece en ningún mapeo: leer la metadata y leer las filas
// son permisos distintos, y fundirlos es cómo se filtran datos por accidente.
//
// Módulo **puro**: parsea y decide. La I/O (resolver el objeto, escribir en
// `privilege_grants`) vive fuera.
// ═══════════════════════════════════════════════════════════════════

import type { Privilege } from './privilege';
// `SecurableKind` vive en `policy` — el mismo vocabulario que usa la cadena de securables
// y el resolvedor de políticas, a propósito: lo que autoriza y lo que se registra tienen
// que poder cruzarse.
import type { SecurableKind } from './policy';

// ── Lo que el parser devuelve ────────────────────────────────────────

/** `GRANT SELECT ON TABLE t TO ROLE r` · `REVOKE …` */
export interface Concesion {
  tipo: 'grant' | 'revoke';
  /** Los privilegios internos, ya expandidos desde el vocabulario del usuario. */
  privilegios: Privilege[];
  /** Lo que el usuario escribió, para poder explicarlo tal cual. */
  privilegiosPedidos: string[];
  securable: {
    kind: SecurableKind;
    /** El nombre LÓGICO, sin resolver: `default.department`. Resolverlo es I/O. */
    nombre: string;
  };
  /** El `principal_role` destinatario. Nunca una persona. */
  rol: string;
}

/** `CREATE ROLE r` · `DROP ROLE r` */
export interface DdlDeRol {
  tipo: 'create-role' | 'drop-role';
  rol: string;
}

/** `GRANT ROLE r TO 'persona@x'` · `REVOKE ROLE r FROM …` — la MEMBRESÍA. */
export interface MembresiaDeRol {
  tipo: 'grant-role' | 'revoke-role';
  rol: string;
  /** El email o el `user_…`. Aquí SÍ es una persona, y por eso existe esta sentencia. */
  persona: string;
}

/** `SHOW ROLES` · `SHOW GRANTS ON ROLE r` · `SHOW CURRENT ROLES` */
export interface Consulta {
  tipo: 'show-roles' | 'show-grants' | 'show-current-roles';
  /** Sólo en `show-grants`. */
  rol?: string;
}

export type SentenciaDeGobernanza = Concesion | DdlDeRol | MembresiaDeRol | Consulta;

export interface ErrorDeGobernanza {
  motivo: string;
}

/** Estrecha el resultado de `parseGobernanza`. */
export function esError(r: SentenciaDeGobernanza | ErrorDeGobernanza): r is ErrorDeGobernanza {
  return (r as ErrorDeGobernanza).motivo !== undefined;
}

// ── El vocabulario del usuario ───────────────────────────────────────

/**
 * ⭐ El vocabulario del usuario → el interno.
 *
 * Se queda CORTO a propósito: cada entrada nueva es una decisión sobre qué puede hacer
 * alguien, y añadirlas «por completitud» es cómo se conceden permisos que nadie pidió.
 *
 * ⚠️ `USE CATALOG` y `USE SCHEMA` son la TRAVESÍA (G·6): no conceden nada por sí solos,
 * son el prerrequisito para que un grant de más abajo llegue a ejercerse. Se aceptan
 * porque el motor los aplica de verdad — antes de G·6·1 habrían sido decorativos, y
 * admitir SQL que aparenta proteger es peor que no admitirlo.
 */
const MAPEO: Record<string, { privilegios: Privilege[]; sobre: SecurableKind[] }> = {
  // Leer una tabla son DOS permisos. Ver la cabecera.
  SELECT: { privilegios: ['TABLE_READ_DATA', 'TABLE_READ_PROPERTIES'], sobre: ['schema', 'dataset'] },
  // Escribir exige poder leer: un `MERGE` lee para decidir qué escribe.
  MODIFY: { privilegios: ['TABLE_WRITE_DATA', 'TABLE_READ_DATA', 'TABLE_READ_PROPERTIES'], sobre: ['schema', 'dataset'] },
  // La travesía, con el nombre de Databricks…
  'USE CATALOG': { privilegios: ['CATALOG_USE'], sobre: ['workspace', 'catalog'] },
  'USE SCHEMA': { privilegios: ['SCHEMA_USE'], sobre: ['workspace', 'catalog', 'schema'] },
  // …y con el de Snowflake, que es como se llamaba aquí antes. Los dos, y el canónico es
  // `USE SCHEMA`: mantener el viejo evita romper lo que ya se escribió.
  USAGE: { privilegios: ['SCHEMA_USE', 'SCHEMA_LIST', 'SCHEMA_READ_PROPERTIES', 'TABLE_LIST'], sobre: ['schema'] },
  CREATE: { privilegios: ['TABLE_CREATE'], sobre: ['schema'] },
};

/** `TABLE` / `SCHEMA` / `CATALOG` → el securable interno. */
const SOBRE: Record<string, SecurableKind> = {
  TABLE: 'dataset',
  VIEW: 'dataset',
  SCHEMA: 'schema',
  CATALOG: 'catalog',
};

// ── ⭐⭐⭐ EL VOCABULARIO, EXPORTADO — porque la CARA también lo necesita ──────
//
// El 08-15 se contaron SEIS sitios que conocen los verbos (`sql-parse`,
// `DML_VERBS_PERMITIDOS`, la clasificación del ledger, `WRITE_VERB`, `compensate`,
// `contract`) y se concluyó que la propagación era el síntoma de tratar el SQL como
// TEXTO. Faltaba un SÉPTIMO, y es **el único que el usuario ve**: el RESALTADO del
// editor. Medido: Monaco conoce `GRANT` y `REVOKE`, pero **no** `ROLE`, `ROLES`,
// `GRANTS`, `SHOW` ni `MODIFY` — por eso en `CREATE ROLE` sólo se coloreaba `CREATE`.
// Un verbo que la puerta ejecuta pero el editor no colorea *parece* no existir.
//
// ⭐ La cura no es acordarse de tocar el séptimo sitio: es que **el séptimo no tenga
// lista**. Todo lo de aquí abajo se DERIVA de la gramática de este fichero, así que el
// octavo verbo llega al resaltado el mismo día que llega al parser, sin que nadie se
// acuerde. `grant-sql-resaltado.test.ts` rompe si alguien vuelve a copiarla.

/** Las sentencias que `esGobernanza` intercepta. La FUENTE, no una copia de su regex. */
export const SENTENCIAS_DE_GOBERNANZA = [
  'GRANT', 'REVOKE', 'CREATE ROLE', 'DROP ROLE',
  'SHOW ROLES', 'SHOW GRANTS', 'SHOW CURRENT ROLES',
] as const;

// El regex se CONSTRUYE desde la lista, para que no puedan discrepar. Un espacio en la
// forma vale por cualquier blanco, igual que en el parser.
const RE_GOBERNANZA = new RegExp(
  `^\\s*(${SENTENCIAS_DE_GOBERNANZA.map((s) => s.split(' ').join('\\s+')).join('|')})\\b`,
  'i',
);

/**
 * ⭐ Las FORMAS que se le ofrecen al usuario en el autocompletado.
 *
 * La lista es una **promesa**: sugerir algo que la puerta rechaza invita a escribir lo
 * que va a fallar. Por eso sale de `MAPEO` y `SOBRE` —lo que el parser admite de
 * verdad— y no de un catálogo de SQL ajeno.
 */
export const FORMAS_DE_GOBERNANZA: string[] = [
  ...SENTENCIAS_DE_GOBERNANZA,
  // La MEMBRESÍA es su propia forma: `GRANT ROLE … TO 'persona'`. Ver la regla ② arriba.
  'GRANT ROLE', 'REVOKE ROLE',
  ...Object.keys(SOBRE).map((s) => `ON ${s}`),
  'TO ROLE', 'FROM ROLE',
  ...Object.keys(MAPEO),
];

/**
 * Las palabras sueltas que el RESALTADO tiene que reconocer. Derivadas de las formas,
 * más las de unión que la gramática usa pero no encabezan ninguna sentencia.
 */
export const LEXICO_DE_GOBERNANZA: string[] = [
  ...new Set(
    [...FORMAS_DE_GOBERNANZA, 'ROLE', 'ROLES', 'GRANTS', 'CURRENT', 'IF', 'NOT', 'EXISTS', 'TO', 'FROM', 'ON']
      .flatMap((f) => f.split(' ')),
  ),
].sort();

const desnudar = (s: string): string => s.trim().replace(/^[`'"]|[`'"]$/g, '');
const esPersona = (s: string): boolean => /@/.test(s) || /^user_/.test(s);

/** ¿Es esta sentencia de gobernanza? Barato, para decidir si interceptarla. */
export function esGobernanza(sql: string): boolean {
  return RE_GOBERNANZA.test(sql);
}

/**
 * ⭐⭐ El parser.
 *
 * Devuelve la sentencia entendida, o el motivo por el que no se entendió. **Nunca
 * adivina**: en un camino de permisos, «me suena a lo que quería decir» es cómo se
 * concede de más.
 */
export function parseGobernanza(sql: string): SentenciaDeGobernanza | ErrorDeGobernanza {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  // ── SHOW ─────────────────────────────────────────────────────────
  if (/^SHOW\s+CURRENT\s+ROLES$/i.test(limpio)) return { tipo: 'show-current-roles' };
  if (/^SHOW\s+ROLES$/i.test(limpio)) return { tipo: 'show-roles' };
  const showGrants = /^SHOW\s+GRANTS\s+ON\s+ROLE\s+(.+)$/i.exec(limpio);
  if (showGrants) {
    const rol = desnudar(showGrants[1]!);
    if (!rol) return { motivo: 'falta el rol: `SHOW GRANTS ON ROLE <rol>`.' };
    return { tipo: 'show-grants', rol };
  }
  if (/^SHOW\s+GRANTS\b/i.test(limpio)) {
    return { motivo: 'la forma admitida es `SHOW GRANTS ON ROLE <rol>`.' };
  }

  // ── CREATE / DROP ROLE ───────────────────────────────────────────
  const ddl = /^(CREATE|DROP)\s+ROLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(.+)$/i.exec(limpio);
  if (ddl) {
    const rol = desnudar(ddl[2]!);
    if (!rol) return { motivo: 'falta el nombre del rol.' };
    if (esPersona(rol)) {
      return { motivo: `«${rol}» parece una persona, no un nombre de rol. Un rol nombra una FUNCIÓN o un equipo — «data-analysts», no quién lo ocupa hoy.` };
    }
    return { tipo: ddl[1]!.toUpperCase() === 'CREATE' ? 'create-role' : 'drop-role', rol };
  }

  // ── GRANT ROLE … TO 'persona' ────────────────────────────────────
  // ⚠️ Va ANTES del `GRANT <privilegios> ON …`, porque `ROLE` encajaría también como
  // nombre de privilegio y el mensaje de error sería el equivocado.
  const membresia = /^(GRANT|REVOKE)\s+ROLE\s+(.+?)\s+(TO|FROM)\s+(.+)$/i.exec(limpio);
  if (membresia) {
    const accion = membresia[1]!.toUpperCase() === 'GRANT' ? 'grant-role' as const : 'revoke-role' as const;
    const esperada = accion === 'grant-role' ? 'TO' : 'FROM';
    if (membresia[3]!.toUpperCase() !== esperada) {
      return { motivo: `\`${membresia[1]!.toUpperCase()} ROLE\` usa \`${esperada}\`, no \`${membresia[3]!.toUpperCase()}\`.` };
    }
    const rol = desnudar(membresia[2]!);
    const persona = desnudar(membresia[4]!);
    if (!rol || !persona) return { motivo: 'la forma es `GRANT ROLE <rol> TO \'<email>\'`.' };
    if (!esPersona(persona)) {
      // ⭐ Aquí el destinatario SÍ tiene que ser una persona: es lo contrario de la regla
      // de los privilegios, y por eso se comprueba al revés. Un rol dentro de otro rol es
      // anidamiento, y eso lo modela Keycloak con composites, no esta sentencia.
      return {
        motivo:
          `«${persona}» no parece una persona. \`GRANT ROLE\` mete a alguien DENTRO de un rol, ` +
          `así que espera un email o un \`user_…\`. Para que un rol contenga a otro, la jerarquía ` +
          `se modela con composites, no con esta sentencia.`,
      };
    }
    return { tipo: accion, rol, persona };
  }

  // ── GRANT <privilegios> ON <tipo> <objeto> TO [ROLE] <rol> ───────
  const m = /^(GRANT|REVOKE)\s+(.+?)\s+ON\s+(TABLE|VIEW|SCHEMA|CATALOG)\s+(.+?)\s+(TO|FROM)\s+(?:ROLE\s+)?(.+)$/i.exec(limpio);
  if (!m) {
    return {
      motivo:
        'no se entendió la sentencia. Las formas admitidas son: ' +
        '`GRANT SELECT ON TABLE <t> TO ROLE <rol>` · `CREATE ROLE <rol>` · ' +
        '`GRANT ROLE <rol> TO \'<email>\'` · `SHOW ROLES` · `SHOW GRANTS ON ROLE <rol>`.',
    };
  }

  const [, verbo, listaPriv, tipo, objeto, direccion, destinatario] = m;
  const tipoSentencia = verbo!.toUpperCase() === 'GRANT' ? 'grant' as const : 'revoke' as const;

  // ⚠️ `GRANT … FROM` y `REVOKE … TO` se rechazan en vez de tolerarse: la preposición es
  // la que dice en qué dirección va el permiso, y aceptar la contraria invita a escribir
  // una revocación creyendo que se concede.
  const esperada = tipoSentencia === 'grant' ? 'TO' : 'FROM';
  if (direccion!.toUpperCase() !== esperada) {
    return { motivo: `\`${verbo!.toUpperCase()}\` usa \`${esperada}\`, no \`${direccion!.toUpperCase()}\`.` };
  }

  const kind = SOBRE[tipo!.toUpperCase()]!;

  // ⚠️ Se parte por comas, pero `USE CATALOG` lleva un espacio dentro: el nombre del
  // privilegio se normaliza a mayúsculas y espacio simple ANTES de buscarlo en el mapeo.
  const pedidos = listaPriv!.split(',').map((p) => p.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const privilegios: Privilege[] = [];
  for (const p of pedidos) {
    const entrada = MAPEO[p.toUpperCase()];
    if (!entrada) {
      return {
        motivo:
          `no se admite el privilegio «${p}». Los que hay: ${Object.keys(MAPEO).join(', ')}. ` +
          'Cada uno es una decisión sobre qué puede hacer alguien, así que la lista es corta a propósito.',
      };
    }
    if (!entrada.sobre.includes(kind)) {
      return { motivo: `«${p.toUpperCase()}» no se concede sobre ${tipo!.toUpperCase()}, sino sobre ${entrada.sobre.join('/')}.` };
    }
    for (const x of entrada.privilegios) if (!privilegios.includes(x)) privilegios.push(x);
  }

  const rol = desnudar(destinatario!);
  if (!rol) return { motivo: 'falta el rol destinatario.' };
  // ⭐ La regla de la casa, dicha donde se incumple: a roles, no a personas.
  if (esPersona(rol)) {
    return {
      motivo:
        `«${rol}» parece una persona. Los privilegios se conceden a ROLES: ` +
        `mete a esa persona en un rol con \`GRANT ROLE <rol> TO '${rol}'\` y concede al rol. ` +
        'Así, cambiar lo que pueden todos los de un grupo es tocar un sitio y no una fila por cabeza.',
    };
  }

  return {
    tipo: tipoSentencia,
    privilegios,
    privilegiosPedidos: pedidos.map((p) => p.toUpperCase()),
    securable: { kind, nombre: desnudar(objeto!) },
    rol,
  };
}
