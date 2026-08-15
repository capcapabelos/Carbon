// ═══════════════════════════════════════════════════════════════════
// lib/governance/grant-sql.ts
//
// ⭐⭐⭐ G · `GRANT` / `REVOKE` — la concesión, escrita en SQL y aplicada en INDEX.
//
// ── POR QUÉ ESTO NO VA AL MOTOR ─────────────────────────────────────
// Un `GRANT` es una operación de GOBIERNO, no de datos. Si llegara a Spark, escribiría
// permisos en el catálogo — un segundo plano de autorización que Index no conoce, y la
// divergencia que este repositorio lleva evitando desde el primer día («no se replica el
// modelo de políticas en el catálogo, que es la divergencia que mata a estos sistemas»).
//
// Medido hoy: los tres se rechazan **por accidente**, no por decisión —
//   `GRANT …`        → `plan-failed`      («el motor no pudo planificarla»)
//   `REVOKE …`       → `unresolved-table` (¡interpretó el ROL como una tabla!)
//   `SHOW GRANTS …`  → `no-tables`
// ⇒ el camino está libre para interceptarlos, y de paso dejan de dar mensajes que mandan
// a buscar una tabla que nunca existió.
//
// ── LA REGLA QUE GOBIERNA ESTE MÓDULO: A ROLES, NO A PERSONAS ───────
// Decisión del owner, y ya estaba escrita en `membership-grants.ts`:
//
//   «Los grants no van a personas — van a ROLES. El usuario es MIEMBRO de un rol; el
//    privilegio nunca cuelga de él. Cambiar los permisos de todos los admin es tocar un
//    rol, no doce filas.»
//
// Snowflake hace lo mismo, y UC lo hace con grupos del IdP. Por eso `TO` sólo admite un
// **principal_role**, y una persona suelta se rechaza con un motivo que dice qué hacer.
//
// ── ⚠️ EL MAPEO DE `SELECT`, QUE NO ES OBVIO ────────────────────────
// `SELECT` concede **DOS** privilegios: `TABLE_READ_DATA` y `TABLE_READ_PROPERTIES`. No es
// generosidad: está medido. El primer 403 de una persona contra el catálogo fue
// *«falta TABLE_READ_PROPERTIES»* — sin él no se puede ni cargar la tabla, así que un
// `GRANT SELECT` que sólo diera `READ_DATA` sería un permiso que no deja leer nada.
//
// ⚠️ Y `*_FULL_METADATA` **no** aparece en ningún mapeo: leer la metadata y leer las filas
// son permisos distintos, y fundirlos es cómo se filtran datos por accidente.
//
// Módulo **puro**: parsea y decide. La I/O (resolver el dataset, escribir en
// `privilege_grants`) vive fuera.
// ═══════════════════════════════════════════════════════════════════

import type { Privilege } from './privilege';
// `SecurableKind` vive en `policy` — el mismo vocabulario que usa la cadena de securables
// y el resolvedor de políticas, a propósito: lo que autoriza y lo que se registra tienen
// que poder cruzarse.
import type { SecurableKind } from './policy';

export interface SentenciaDeConcesion {
  accion: 'grant' | 'revoke';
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

export interface ErrorDeConcesion {
  motivo: string;
}

/**
 * ⭐ El vocabulario del usuario → el interno.
 *
 * Se queda CORTO a propósito: cada entrada nueva es una decisión sobre qué puede hacer
 * alguien, y añadirlas «por completitud» es cómo se conceden permisos que nadie pidió.
 */
const MAPEO: Record<string, { privilegios: Privilege[]; sobre: SecurableKind[] }> = {
  // Leer una tabla son DOS permisos. Ver la cabecera.
  SELECT: { privilegios: ['TABLE_READ_DATA', 'TABLE_READ_PROPERTIES'], sobre: ['dataset'] },
  // Escribir exige poder leer: un `MERGE` lee para decidir qué escribe.
  MODIFY: { privilegios: ['TABLE_WRITE_DATA', 'TABLE_READ_DATA', 'TABLE_READ_PROPERTIES'], sobre: ['dataset'] },
  // Sobre un schema, «usar» es poder enumerar y ver sus propiedades — no leer sus tablas.
  USAGE: { privilegios: ['SCHEMA_LIST', 'SCHEMA_READ_PROPERTIES', 'TABLE_LIST'], sobre: ['schema'] },
  CREATE: { privilegios: ['TABLE_CREATE'], sobre: ['schema'] },
};

/** `TABLE` / `SCHEMA` → el securable interno. */
const SOBRE: Record<string, SecurableKind> = {
  TABLE: 'dataset',
  SCHEMA: 'schema',
};

/** ¿Es esta sentencia una concesión? Barato, para decidir si interceptarla. */
export function esConcesion(sql: string): boolean {
  return /^\s*(GRANT|REVOKE)\s+/i.test(sql);
}

/**
 * ⭐⭐ Parsea `GRANT … ON … TO …` / `REVOKE … ON … FROM …`.
 *
 * Devuelve la sentencia entendida, o el motivo por el que no se entendió. **Nunca
 * adivina**: en un camino de permisos, «me suena a lo que quería decir» es cómo se
 * concede de más.
 */
export function parseConcesion(sql: string): SentenciaDeConcesion | ErrorDeConcesion {
  const limpio = sql.trim().replace(/;\s*$/, '').replace(/\s+/g, ' ');

  const m = /^(GRANT|REVOKE)\s+(.+?)\s+ON\s+(TABLE|SCHEMA)\s+(.+?)\s+(TO|FROM)\s+(.+)$/i.exec(limpio);
  if (!m) {
    return {
      motivo:
        'no se entendió la concesión. La forma admitida es ' +
        '`GRANT SELECT ON TABLE <tabla> TO `<rol>`` (o `REVOKE … FROM `<rol>``).',
    };
  }

  const [, verbo, listaPriv, tipo, objeto, direccion, destinatario] = m;
  const accion = verbo!.toUpperCase() === 'GRANT' ? 'grant' : 'revoke';

  // ⚠️ `GRANT … FROM` y `REVOKE … TO` se rechazan en vez de tolerarse: la preposición es
  // la que dice en qué dirección va el permiso, y aceptar la contraria invita a escribir
  // una revocación creyendo que se concede.
  const esperada = accion === 'grant' ? 'TO' : 'FROM';
  if (direccion!.toUpperCase() !== esperada) {
    return { motivo: `\`${verbo!.toUpperCase()}\` usa \`${esperada}\`, no \`${direccion!.toUpperCase()}\`.` };
  }

  const kind = SOBRE[tipo!.toUpperCase()]!;

  const pedidos = listaPriv!.split(',').map((p) => p.trim()).filter(Boolean);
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

  const rol = destinatario!.trim().replace(/^[`'"]|[`'"]$/g, '');
  if (!rol) return { motivo: 'falta el rol destinatario.' };
  // ⭐ La regla de la casa, dicha donde se incumple: a roles, no a personas.
  if (/@/.test(rol) || /^user_/.test(rol)) {
    return {
      motivo:
        `«${rol}» parece una persona. Los privilegios se conceden a ROLES, no a personas: ` +
        'añade a esa persona al rol y concede al rol. Así, cambiar lo que pueden todos los ' +
        'de un grupo es tocar un sitio y no una fila por cabeza.',
    };
  }

  return {
    accion,
    privilegios,
    privilegiosPedidos: pedidos.map((p) => p.toUpperCase()),
    securable: { kind, nombre: objeto!.trim().replace(/^[`'"]|[`'"]$/g, '') },
    rol,
  };
}

/** Estrecha el resultado de `parseConcesion`. */
export function esError(r: SentenciaDeConcesion | ErrorDeConcesion): r is ErrorDeConcesion {
  return (r as ErrorDeConcesion).motivo !== undefined;
}
