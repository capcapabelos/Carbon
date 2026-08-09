// ═══════════════════════════════════════════════════════════════════
// lib/governance/credential-vending.ts
//
// P4-bis · F2 · ⭐ **LA MÁQUINA DE ACUÑAR, COMO SUPERFICIE PROPIA.**
// Approach: docs/architecture/storage-vending-p4bis-approach.md §1 y §6·F2
//
// ── QUÉ CAMBIA, Y POR QUÉ IMPORTA ──────────────────────────────────
// Hasta aquí acuñar era un **efecto secundario de `loadTable`**: sólo recibía
// llave quien entrara por la cara Iceberg REST, y sólo para leer. De ahí salía
// la frase *«el writer no tiene a quién pedírsela»*, que parecía una limitación
// del diseño y era una consecuencia de dónde habíamos colgado la máquina.
//
// En el patrón de AWS la *token vending machine* es **un endpoint propio**:
// «credencial para el inquilino T, sobre P, para hacer O». Esto es eso. A partir
// de aquí `loadTable` es **un cliente más**, y el writer y duck pueden serlo.
//
// ── LA REGLA QUE DECIDE ────────────────────────────────────────────
//   leer  → `TABLE_READ_DATA`
//   escribir → `TABLE_WRITE_DATA`
//
// Los dos existen desde C3 y **hasta hoy no abrían nada**. Ésta es la primera
// vez que `TABLE_WRITE_DATA` decide algo, y es exactamente para lo que se
// separó: que «puede ver el catálogo» no fuera «puede leer», ni «puede leer»
// fuera «puede escribir».
//
// ── ⚠️ LA ASIMETRÍA DEL ALCANCE, QUE NO ES UN DESCUIDO ─────────────
//
//   LECTURA  → acotada a la TABLA   (su prefijo sale del `metadata-location`)
//   ESCRITURA→ acotada al INQUILINO (su prefijo sale de `tenant_warehouses`)
//
// Y es inevitable, no perezoso: **al escribir, la tabla puede no existir
// todavía**. La ruta física de una tabla Iceberg la asigna el catálogo al
// crearla, así que en el momento de pedir la llave no hay tabla a la que
// acotarse. Lo más fino disponible es el espacio de su organización — que sigue
// siendo infinitamente mejor que la llave de bucket entero que hay hoy.
//
// El día que el escritor pida la credencial DESPUÉS de que el catálogo asigne la
// ruta, esto se acota igual que la lectura y se borra este comentario.
// ═══════════════════════════════════════════════════════════════════

import { canOnDataset } from './privilege-queries';
import { recordAccessEvent } from './access-event';
import { resolveDatasetSecurableChain } from './policy-queries';
import { signR2Credential, type SignedCredential } from './r2-local-sign';
import { locationWithinTenant, type TableLocation } from './storage-vending';
import { tenantStoragePrefix } from '@/lib/storage/tenant-warehouse';
import type { PrincipalRef, Privilege } from './privilege';

/**
 * `auto` = **el modo lo decide el PRIVILEGIO del que pregunta, no la operación.**
 *
 * ── POR QUÉ EXISTE ────────────────────────────────────────────────────────
 * La spec de Iceberg REST **no tiene forma de declarar intención de escritura**:
 * un escritor pide `loadTable` igual que un lector, escribe sus ficheros con la
 * credencial que reciba, y sólo DESPUÉS commitea con `updateTable`. Si la
 * credencial se acuña mirando la operación, `loadTable` es siempre lectura y
 * **ningún motor puede escribir jamás por la puerta**.
 *
 * Eso es literalmente lo que pasaba: la cara pedía `mode: 'read'` cableado, y un
 * `INSERT` de Spark moría con `Access Denied (403)` **al cerrar el Parquet** —
 * después de que la puerta hubiera dicho que sí. El único escritor que
 * funcionaba, `warehouse-writer`, lo lograba **saltándose la cara**.
 *
 * ── POR QUÉ NO AFLOJA NADA ────────────────────────────────────────────────
 * Es lo que hace Lakekeeper y lo que dice la práctica de la industria: acotar
 * **por tabla, por operación y por expiración**, donde *la operación sale del
 * permiso*. Un principal con sólo `TABLE_READ_DATA` sigue recibiendo
 * `object-read-only`; sólo quien ya podía escribir recibe `object-read-write`.
 * El mínimo privilegio no se relaja: **se calcula bien**.
 */
export type VendMode = 'read' | 'write' | 'auto';

export interface VendRequest {
  principal: PrincipalRef;
  workspaceId: string;
  /** El dataset sobre el que se pide la llave. Es lo que se autoriza. */
  datasetId: string;
  mode: VendMode;
  /**
   * Dónde vive la tabla, si ya se sabe. La cara lo saca del `metadata-location`
   * que devuelve el catálogo. Ausente ⇒ se acota al prefijo del inquilino.
   */
  location?: TableLocation;
  engine?: string | null;
  requestId?: string | null;
}

export interface VendDecision {
  allowed: boolean;
  reason?: 'no-privilege' | 'out-of-tenant' | 'unknown-table';
  missing?: Privilege;
  credential?: SignedCredential;
  /** El alcance REAL de lo que se entregó. Viaja al llamante y al registro. */
  scopePrefix?: string;
  /**
   * De qué clase es ese alcance, y **no es cosmético**:
   *   · `table`  — el prefijo de una tabla concreta (lo más estrecho);
   *   · `tenant` — el espacio propio de la organización;
   *   · `shared` — ⚠️ el prefijo COMPARTIDO, porque esa organización aún no
   *     tiene el suyo. Estrictamente mejor que la llave de bucket de hoy, y
   *     estrictamente peor que un espacio propio. Se dice para que un estado
   *     transitorio no se vuelva permanente por no verse.
   */
  scopeKind?: 'table' | 'tenant' | 'shared';
}

/** Sólo los modos RESUELTOS tienen privilegio: `auto` no es un modo, es una
 *  pregunta. */
const PRIVILEGIO: Record<'read' | 'write', Privilege> = {
  read: 'TABLE_READ_DATA',
  write: 'TABLE_WRITE_DATA',
};

/**
 * ⭐ **La puerta del almacenamiento.** Autoriza y acuña — o niega y lo anota.
 *
 * Fail-closed en todas sus salidas. Y **siempre deja constancia**: una llave
 * entregada sin registro es un acceso que nadie podrá atribuir jamás, y en R2
 * eso es literal — sus logs devuelven el `accessKeyId` del token padre, así que
 * `access_events` es la única atribución que existe.
 */
export async function vendCredential(req: VendRequest): Promise<VendDecision> {
  // ── ⓪ RESOLVER EL MODO, antes de nada ────────────────────────────────────
  //
  // Con `auto` se pregunta primero por la escritura y se cae a lectura. El sondeo
  // es **silencioso a propósito**: que un lector no tenga `TABLE_WRITE_DATA` no
  // es un intento denegado —es su forma normal de ser— y anotarlo llenaría
  // `access_events` de negativas que no significan nada. Lo que se anota es el
  // modo RESUELTO, que es el que describe la llave que se entregó.
  let modo: 'read' | 'write';
  if (req.mode === 'auto') {
    const puedeEscribir = await canOnDataset(
      req.principal,
      req.workspaceId,
      req.datasetId,
      'TABLE_WRITE_DATA',
    );
    modo = puedeEscribir.allowed ? 'write' : 'read';
  } else {
    modo = req.mode;
  }
  const privilegio = PRIVILEGIO[modo];

  const anotar = (d: VendDecision) => {
    recordAccessEvent({
      workspaceId: req.workspaceId,
      actorKind: req.principal.kind,
      actorId: req.principal.id,
      securable: { kind: 'dataset', id: req.datasetId },
      operation: modo === 'write' ? 'write' : 'read',
      surface: 'storage-vending',
      engine: req.engine ?? null,
      outcome: d.allowed ? 'ok' : 'denied',
      deniedReason: d.allowed ? null : `${d.reason}${d.missing ? `:${d.missing}` : ''}`,
      requestId: req.requestId ?? null,
    });
    return d;
  };

  // ① ¿tiene derecho al DATO? No a la metadata — al dato.
  const decision = await canOnDataset(req.principal, req.workspaceId, req.datasetId, privilegio);
  if (!decision.allowed) {
    return anotar({ allowed: false, reason: 'no-privilege', missing: privilegio });
  }

  // ② ¿de qué inquilino es la tabla, y dónde vive su espacio?
  let dueño: string;
  try {
    const chain = await resolveDatasetSecurableChain(req.datasetId);
    dueño = chain[0]?.id ?? req.workspaceId;
  } catch {
    return anotar({ allowed: false, reason: 'unknown-table' });
  }
  const prefijoInquilino = await tenantStoragePrefix(dueño);

  // ③ el alcance. Ver la asimetría en la cabecera.
  const bucket = req.location?.bucket ?? process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
  let scopePrefix: string;
  let scopeKind: 'table' | 'tenant' | 'shared';

  if (req.location) {
    // Lectura de una tabla que ya existe: el cinturón de P3-bis sigue aplicando.
    if (!locationWithinTenant(req.location, prefijoInquilino)) {
      return anotar({ allowed: false, reason: 'out-of-tenant' });
    }
    scopePrefix = req.location.prefix;
    scopeKind = 'table';
  } else if (prefijoInquilino) {
    scopePrefix = prefijoInquilino.endsWith('/') ? prefijoInquilino : `${prefijoInquilino}/`;
    scopeKind = 'tenant';
  } else {
    // ⚠️ **El respaldo, y por qué existe.** Una organización sin espacio propio
    // vive en el prefijo compartido. Negarle la llave sería negarle escribir —
    // es decir, romper al escritor por una organización que decidimos no migrar.
    //
    // Se acota al prefijo COMPARTIDO, que es estrictamente mejor que lo de hoy
    // (llave de bucket entero) y estrictamente peor que un espacio propio. Por
    // eso el resultado lo DICE (`scopeKind: 'shared'`) en vez de disimularlo:
    // una credencial de respaldo que se ve igual que una buena es cómo un
    // estado transitorio se vuelve permanente sin que nadie lo decida.
    scopePrefix = (process.env.LAKEHOUSE_SHARED_KEY_PREFIX ?? 'warehouse').replace(/\/?$/, '/');
    scopeKind = 'shared';
  }

  // ④ acuñar — en proceso, sin viaje de red (F1: 0,94 ms medidos).
  const credential = signR2Credential({
    bucket,
    prefixes: [scopePrefix],
    scope: modo === 'write' ? 'object-read-write' : 'object-read-only',
  });

  return anotar({ allowed: true, credential, scopePrefix, scopeKind });
}
