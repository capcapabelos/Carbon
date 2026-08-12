// ═══════════════════════════════════════════════════════════════════
// lib/governance/user-authz.ts
//
// ⭐⭐⭐ F·2·0·② — **EL PUNTO DE APLICACIÓN PARA HUMANOS.**
// Approach: docs/architecture/plano-gobernado-approach.md §7·sexies
// Sujetos: lib/governance/membership-grants.ts (F·2·0·①)
//
// ── LA PREGUNTA QUE ESTE MÓDULO CONTESTA, Y QUE NADIE CONTESTABA ───
//
//   La cara Iceberg REST (`catalog-authz.ts`) pregunta *«¿puede este MOTOR?»*.
//   Éste pregunta *«¿puede esta PERSONA?»*, que es otra cosa y hasta hoy no se
//   preguntaba en ningún sitio: la puerta comprobaba **pertenencia al workspace**
//   —eres de dentro o no— y con eso autorizaba leer, escribir y crear.
//
// Y no era un descuido, era una consecuencia: `principal_grants` tenía **368
// filas y ni una de usuario**, así que preguntar habría denegado a todo el mundo.
// Sembrados los sujetos (F·2·0·①), la pregunta ya tiene respuesta y el guardián
// puede dejar de ser una lista global para pasar a ser una concesión por objeto.
//
// ── ⚠️ POR QUÉ NACE EN `shadow` Y NO EN `enforce` ─────────────────
//
// Encender una autorización nueva de golpe en producción tiene un modo de fallo
// asimétrico: si sobra un permiso nadie se entera, y si falta, el producto se
// cae. `shadow` **hace la pregunta entera y registra la respuesta sin actuar** —
// que es como se descubre a quién se iba a denegar antes de denegarle.
//
// Es el mismo idioma que ya usan `modoDelAuditor` y `modoDelGuardian`. Que un
// interruptor nuevo se parezca a los que ya hay no es estética: es que el
// operador no tenga que aprender un tercer vocabulario para apagarlo con prisa.
//
// ── LO QUE ESTE MÓDULO NO HACE ────────────────────────────────────
//  · **No sustituye la comprobación de tenencia.** Se SUMA. Un usuario de otro
//    workspace sigue rebotando antes de llegar aquí; esto decide dentro del suyo.
//  · **No mira el grano fino.** Filtro de fila y máscara son F·2/F·4; esto es la
//    frontera GRUESA (§7·ter): ¿puede tocar el objeto?
// ═══════════════════════════════════════════════════════════════════

import { resolveDatasetSecurableChain } from './policy-queries';
import { loadGrantsForPrincipal } from './privilege-queries';
import { decidePrivilege, type Grant, type Privilege } from './privilege';
import type { SecurableRef } from './policy';

export type ModoUsuario = 'off' | 'shadow' | 'enforce';

/**
 * ⭐ El interruptor. `off` por defecto — **el comportamiento de siempre**.
 *
 *   off      · no se pregunta nada (lo de antes de F·2·0)
 *   shadow   · se pregunta y se REGISTRA; no se deniega nunca
 *   enforce  · se pregunta y se DENIEGA
 */
export function modoDeUsuario(): ModoUsuario {
  const v = (process.env.USER_AUTHZ ?? '').trim().toLowerCase();
  return v === 'enforce' || v === 'shadow' ? v : 'off';
}

/** Qué se va a hacer, en el vocabulario de los privilegios que ya existen. */
export interface IntencionDeUsuario {
  /** Datasets que la query LEE. */
  lee?: readonly string[];
  /** Dataset destino de la escritura, si lo hay. */
  escribe?: string | null;
  /** `true` si la operación CREA una tabla (no hay dataset todavía). */
  crea?: boolean;
}

export interface VeredictoDeUsuario {
  allowed: boolean;
  /** El privilegio que faltó. Sin esto un rechazo no dice qué pedir. */
  missing?: Privilege;
  /** Sobre qué objeto faltó — `null` cuando la falta es a nivel workspace. */
  datasetId?: string | null;
  /** Cuántas comprobaciones se hicieron. Un veredicto de CERO comprobaciones no
   *  es un permiso: es que no había nada que comprobar, y hay que poder verlo. */
  comprobaciones: number;
}

/**
 * ⭐⭐ **La decisión.** Un solo viaje a por los grants, N decisiones puras.
 *
 * Los grants del principal se cargan **una vez** y se deciden en memoria contra
 * la cadena de cada dataset. Cargarlos por tabla convertiría una query de diez
 * tablas en diez consultas idénticas en el camino caliente de toda lectura.
 *
 * ⚠️ **Fail-closed en todas sus salidas menos una, y la excepción se nombra:** un
 * error al LEER los grants se PROPAGA (no se traduce a «sin permisos»), por lo
 * mismo que en `catalog-authz.ts` — un fallo de lectura confundido con una
 * denegación es un fail-open esperando turno, porque el día que la consulta falle
 * por otra razón la puerta diría «no» y nadie sabría por qué.
 */
export async function autorizarUsuario(
  userId: string,
  workspaceId: string,
  intencion: IntencionDeUsuario,
): Promise<VeredictoDeUsuario> {
  const grants: Grant[] = await loadGrantsForPrincipal({ kind: 'user', id: userId }, workspaceId);
  const wsRef: SecurableRef = { kind: 'workspace', id: workspaceId };
  let comprobaciones = 0;

  // Las cadenas, una por dataset y sin repetir: una query que lee la misma tabla
  // dos veces no tiene por qué preguntarlo dos veces.
  const datasets = new Set<string>();
  for (const d of intencion.lee ?? []) if (d) datasets.add(d);
  if (intencion.escribe) datasets.add(intencion.escribe);

  const cadenas = new Map<string, SecurableRef[]>();
  await Promise.all(
    [...datasets].map(async (id) => {
      try {
        cadenas.set(id, await resolveDatasetSecurableChain(id));
      } catch {
        // Un dataset cuya cadena no se resuelve no se sabe gobernar ⇒ se decide
        // contra el workspace, que es el contenedor que seguro existe. No se
        // omite: omitirlo sería conceder por no saber.
        cadenas.set(id, [wsRef]);
      }
    }),
  );

  const pedir = (cadena: readonly SecurableRef[], p: Privilege, datasetId: string | null) => {
    comprobaciones++;
    return decidePrivilege(cadena, grants, p).allowed
      ? null
      : ({ allowed: false, missing: p, datasetId, comprobaciones } as VeredictoDeUsuario);
  };

  for (const id of intencion.lee ?? []) {
    if (!id) continue;
    const no = pedir(cadenas.get(id) ?? [wsRef], 'TABLE_READ_DATA', id);
    if (no) return no;
  }

  if (intencion.escribe) {
    const no = pedir(cadenas.get(intencion.escribe) ?? [wsRef], 'TABLE_WRITE_DATA', intencion.escribe);
    if (no) return no;
  }

  // Crear no tiene objeto todavía: se decide sobre el CONTENEDOR, que es donde
  // `TABLE_CREATE` es concedible (`grantableOn: CONTAINERS`).
  if (intencion.crea) {
    const no = pedir([wsRef], 'TABLE_CREATE', null);
    if (no) return no;
  }

  return { allowed: true, comprobaciones };
}

/** El mensaje del rechazo, en el vocabulario del usuario y no en el nuestro. */
export function explicarRechazoDeUsuario(v: VeredictoDeUsuario): string {
  const que =
    v.missing === 'TABLE_READ_DATA' ? 'leer los datos de esa tabla'
    : v.missing === 'TABLE_WRITE_DATA' ? 'escribir en esa tabla'
    : v.missing === 'TABLE_CREATE' ? 'crear tablas en este espacio'
    : `ejercer ${v.missing}`;
  // ⚠️ La primera línea ya es la verdad (regla 48): quien lo lea se para ahí.
  return `Tu rol en este espacio de trabajo no te permite ${que}. Falta el privilegio ${v.missing}.`;
}
