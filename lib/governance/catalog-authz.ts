// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-authz.ts
//
// C5 · N·3a — EL NÚCLEO DE AUTORIZACIÓN DE LA CARA ICEBERG REST.
//
// Es la pieza donde C1, C2 y C3 dejan de ser tres registros y pasan a ser una
// decisión: **qué política rige, qué permiso hay, y que quede constancia**.
//
//   petición REST ─▶ ① traducir identificador Iceberg → securable de Index
//                    ② resolver la cadena (workspace → catalog → schema → dataset)
//                    ③ DECIDIR con los grants de C3 (herencia + implicaciones)
//                    ④ REGISTRAR el intento con C2 — sobre todo si se deniega
//                    └▶ permitir (y delegar en Lakekeeper) o negar
//
// ── LA DECISIÓN QUE MÁS IMPORTA DE ESTE FICHERO ────────────────────
//
//   `loadTable` **sin** delegación de credencial pide `TABLE_READ_PROPERTIES`.
//   `loadTable` **con** `X-Iceberg-Access-Delegation` pide ADEMÁS `TABLE_READ_DATA`.
//
// Porque son dos cosas distintas: la primera devuelve *dónde está* la tabla; la
// segunda devuelve **la llave para leer sus bytes**. Tratarlas igual convierte
// «puede ver el catálogo» en «puede leer los datos» sin que nadie lo escriba en
// ninguna parte — es la forma operativa del invariante de C3 (`*_FULL_METADATA`
// no abre el dato).
//
// ── LO QUE ESTE MÓDULO NO HACE ─────────────────────────────────────
//  · **No emite tokens.** Quién es el principal lo decide la capa HTTP.
//  · **No commitea.** `updateTable` se autoriza aquí y se DELEGA íntegro en
//    Lakekeeper: el CAS sigue siendo suyo (invariante nº4 — Index nunca
//    serializa escrituras).
//  · **No cierra la red.** Si los motores pueden seguir apuntando a Lakekeeper
//    directamente, esto no aplica nada. Eso es infraestructura, no código, y es
//    la parte más barata y más olvidable del trabajo.
// ═══════════════════════════════════════════════════════════════════

import { recordAccessEvent } from './access-event';
import { resolveDatasetSecurableChain } from './policy-queries';
import { loadGrantsForPrincipal } from './privilege-queries';
import { decidePrivilege, type PrincipalRef, type Privilege } from './privilege';
import type { SecurableRef } from './policy';

// ── Las operaciones de la spec que gobernamos ──────────────────────

export type CatalogOperation =
  | 'listNamespaces' | 'loadNamespace' | 'createNamespace' | 'dropNamespace'
  | 'listTables' | 'loadTable' | 'createTable' | 'dropTable' | 'updateTable'
  // ⭐⭐ S·1 · el SCAN PLANNING del servidor (Iceberg 1.11). Ver `catalog-route.ts`.
  | 'planTableScan'
  | 'listViews' | 'loadView' | 'createView' | 'dropView';

interface OpSpec {
  /** Privilegios que la operación exige. TODOS, no cualquiera. */
  requires: readonly Privilege[];
  /** Nivel sobre el que se resuelve: el objeto o su contenedor. */
  scope: 'namespace' | 'table';
  /** Cómo se registra en C2. */
  operation: 'resolve' | 'read' | 'write' | 'ddl';
}

export const CATALOG_OPS: Record<CatalogOperation, OpSpec> = {
  listNamespaces:  { requires: ['SCHEMA_LIST'],            scope: 'namespace', operation: 'resolve' },
  loadNamespace:   { requires: ['SCHEMA_READ_PROPERTIES'], scope: 'namespace', operation: 'resolve' },
  createNamespace: { requires: ['SCHEMA_CREATE'],          scope: 'namespace', operation: 'ddl' },
  dropNamespace:   { requires: ['SCHEMA_DROP'],            scope: 'namespace', operation: 'ddl' },

  listTables:      { requires: ['TABLE_LIST'],             scope: 'namespace', operation: 'resolve' },
  // ⭐ Ver la cabecera: la delegación de credencial AÑADE `TABLE_READ_DATA`.
  loadTable:       { requires: ['TABLE_READ_PROPERTIES'],  scope: 'table',     operation: 'resolve' },
  createTable:     { requires: ['TABLE_CREATE'],           scope: 'namespace', operation: 'ddl' },
  dropTable:       { requires: ['TABLE_DROP'],             scope: 'table',     operation: 'ddl' },
  updateTable:     { requires: ['TABLE_WRITE_DATA'],       scope: 'table',     operation: 'write' },

  // ⭐⭐⭐ S·1 · Un plan de escaneo **ES acceso al DATO**, no a la metadata: devuelve la
  // lista de ficheros con sus rutas, y quien la tiene ya sabe qué leer. Por eso exige
  // `TABLE_READ_DATA` DIRECTAMENTE —sin necesidad de pedir delegación— y no
  // `TABLE_READ_PROPERTIES` como `loadTable`.
  //
  // ⚠️ Confundirlos sería el agujero clásico: conceder «ver el catálogo» y regalar con
  // ello «saber dónde están las filas». Es el mismo criterio por el que la delegación de
  // credencial AÑADE `TABLE_READ_DATA` a `loadTable` (ver `requiredPrivileges`).
  planTableScan:   { requires: ['TABLE_READ_DATA'],        scope: 'table',     operation: 'read' },

  listViews:       { requires: ['VIEW_LIST'],              scope: 'namespace', operation: 'resolve' },
  loadView:        { requires: ['VIEW_READ_PROPERTIES'],   scope: 'table',     operation: 'resolve' },
  createView:      { requires: ['VIEW_CREATE'],            scope: 'namespace', operation: 'ddl' },
  dropView:        { requires: ['VIEW_DROP'],              scope: 'table',     operation: 'ddl' },
};

/** Los privilegios que exige una petición concreta, incluida la delegación. */
export function requiredPrivileges(op: CatalogOperation, delegatesCredentials = false): Privilege[] {
  const base = [...CATALOG_OPS[op].requires];
  if (delegatesCredentials && (op === 'loadTable' || op === 'loadView')) {
    // Pedir la llave del almacenamiento ES pedir el dato. Se exige aparte para
    // que conceder «ver el catálogo» no conceda nunca «leer las filas».
    base.push('TABLE_READ_DATA');
  }
  return base;
}

// ── ① El identificador Iceberg → nuestro securable ─────────────────

/**
 * Nuestras tablas físicas se llaman `ds_<uuid sin guiones>` (`datasetTableName`),
 * un nombre OPACO derivado del id inmutable. Eso hace la traducción **pura**: no
 * hace falta consultar nada para saber de qué dataset habla una petición.
 *
 * Devuelve `null` si el nombre no tiene esa forma — y ese `null` **niega**. Una
 * tabla que no sabemos traducir es una tabla que no sabemos gobernar, y en una
 * puerta de autorización lo desconocido se rechaza.
 */
export function datasetIdFromTableName(tableName: string): string | null {
  const m = /^ds_([0-9a-f]{32})$/i.exec(tableName.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * ⭐ Las **tablas de metadata** de Iceberg (`.snapshots`, `.history`, `.files`…).
 *
 * Medido el 2026-08-09: el cliente Iceberg NO pide `tables/ds_x$snapshots`. Mete
 * la tabla base **en el namespace** y pide la metadata como si fuera una tabla:
 *
 *   GET /v1/{prefix}/namespaces/main␟test␟ds_bc8c…/tables/snapshots
 *
 * Con lo cual `table = "snapshots"`, `datasetIdFromTableName` devuelve `null`, y la
 * puerta responde `unknown-table` — correctísimo según su propia regla («lo que no
 * sabemos traducir se rechaza») y aun así **equivocado**: sí sabemos de qué tabla
 * hablan, está en el namespace.
 *
 * Bloqueaba la **introspección**, que es justo lo que necesita el mantenimiento
 * Iceberg (compaction, expiración de snapshots) — S5·2-5 y B7.
 *
 * ⚠️ **La metadata NO es menos sensible que el dato**: `.files` expone rutas y
 * `.snapshots` el historial. Por eso esto **no relaja nada**: traduce al dataset
 * base y deja que se autorice con el privilegio de SIEMPRE. Un principal sin
 * derecho sobre la tabla sigue sin ver su metadata.
 */
const TABLAS_METADATA = new Set([
  'snapshots', 'history', 'metadata_log_entries', 'files', 'data_files', 'delete_files',
  'manifests', 'partitions', 'refs', 'entries', 'all_data_files', 'all_delete_files',
  'all_files', 'all_manifests', 'all_entries', 'position_deletes',
]);

/**
 * El dataset al que se refiere una petición, **incluidas las tablas de metadata**.
 *
 * Devuelve además `metadata: true` cuando lo pedido es una tabla de metadata, para
 * que el llamante pueda distinguirlo (el vending, por ejemplo, no necesita acuñar
 * credencial de datos para leer un listado de snapshots).
 */
export function resolveDatasetTarget(
  table: string | undefined,
  namespace: string | undefined,
): { datasetId: string; metadata: boolean } | null {
  const directo = table ? datasetIdFromTableName(table) : null;
  if (directo) return { datasetId: directo, metadata: false };

  if (!table || !namespace) return null;
  if (!TABLAS_METADATA.has(table.trim().toLowerCase())) return null;

  // El namespace puede llegar con el separador `0x1F` o en punto: se parte por
  // ambos. ⚠️ `0x1F` SIEMPRE con `String.fromCharCode(31)` — el literal escrito a
  // mano no sobrevive a guardarse en un fichero, y ya ha mordido tres veces.
  const partes = namespace.split(new RegExp(`[${String.fromCharCode(31)}.]`)).filter(Boolean);
  const base = partes[partes.length - 1];
  const id = base ? datasetIdFromTableName(base) : null;
  return id ? { datasetId: id, metadata: true } : null;
}

// ── La decisión ────────────────────────────────────────────────────

export interface CatalogRequest {
  principal: PrincipalRef;
  workspaceId: string;
  operation: CatalogOperation;
  /** Namespace Iceberg tal cual lo manda el motor (`main.default`, `test.w_…`). */
  namespace?: string;
  /** Nombre físico de la tabla (`ds_<hex>`), si la operación la nombra. */
  table?: string;
  /** El motor pidió `X-Iceberg-Access-Delegation`. */
  delegatesCredentials?: boolean;
  /** Para el registro: qué motor pregunta. */
  engine?: string | null;
  requestId?: string | null;
}

export interface CatalogDecision {
  allowed: boolean;
  /** Código estable de la negativa — viaja al registro y al cuerpo del 403. */
  reason?: 'unknown-table' | 'no-privilege' | 'no-workspace';
  /** Qué privilegio faltó. Sin esto, un 403 no dice qué pedir. */
  missing?: Privilege;
  /** Qué grant concedió (el más específico). La mitad «por qué» de un permiso. */
  grantedBy?: string;
  securable?: SecurableRef;
}

/**
 * ⭐ **La puerta.** Autoriza una operación del catálogo y **deja constancia**.
 *
 * Fail-closed en todas sus salidas: si no se puede traducir el objeto, si falta
 * el workspace o si falta un privilegio, se niega. Un error al LEER los grants
 * se propaga (no se traduce a «sin permisos») porque un fallo de lectura que se
 * confunde con una denegación es un fail-open esperando su turno: el día que la
 * consulta falle por otra razón, la puerta diría «no» y nadie sabría por qué.
 */
export async function authorizeCatalogRequest(req: CatalogRequest): Promise<CatalogDecision> {
  const spec = CATALOG_OPS[req.operation];
  const audit = (d: CatalogDecision, securable: SecurableRef | null) => {
    if (!securable) return d;
    recordAccessEvent({
      workspaceId: req.workspaceId,
      actorKind: req.principal.kind,
      actorId: req.principal.id,
      securable,
      operation: spec.operation,
      surface: 'iceberg-rest',
      engine: req.engine ?? null,
      outcome: d.allowed ? 'ok' : 'denied',
      deniedReason: d.allowed ? null : `${d.reason}${d.missing ? `:${d.missing}` : ''}`,
      requestId: req.requestId ?? null,
    });
    return d;
  };

  if (!req.workspaceId) return { allowed: false, reason: 'no-workspace' };
  const wsRef: SecurableRef = { kind: 'workspace', id: req.workspaceId };

  // ① + ② el objetivo y su cadena.
  let chain: SecurableRef[];
  let target: SecurableRef;

  if (spec.scope === 'table') {
    // ⭐ `resolveDatasetTarget`, no `datasetIdFromTableName`: cubre además las
    // TABLAS DE METADATA de Iceberg, que llegan con la tabla base en el namespace
    // (`namespaces/main␟test␟ds_…/tables/snapshots`). Se autorizan contra el
    // dataset base y con el privilegio de siempre — no se relaja nada.
    const objetivo = resolveDatasetTarget(req.table, req.namespace);
    if (!objetivo) {
      // Se registra contra el WORKSPACE: no saber de qué tabla hablan no puede
      // significar que el intento no quede anotado.
      return audit({ allowed: false, reason: 'unknown-table' }, wsRef);
    }
    const datasetId = objetivo.datasetId;
    try {
      chain = await resolveDatasetSecurableChain(datasetId);
    } catch {
      return audit({ allowed: false, reason: 'unknown-table' }, wsRef);
    }
    target = chain[chain.length - 1]!;
  } else {
    // Con el namespace opaco (`{env}.w_{workspace}`) el namespace ya no espeja la
    // taxonomía, así que una operación de namespace se resuelve contra el
    // INQUILINO. Es la consecuencia directa de N·1, y es correcta: lo que el
    // namespace identifica hoy es el workspace.
    chain = [wsRef];
    target = wsRef;
  }

  // ③ la decisión.
  const grants = await loadGrantsForPrincipal(req.principal, req.workspaceId);
  for (const p of requiredPrivileges(req.operation, req.delegatesCredentials)) {
    const d = decidePrivilege(chain, grants, p);
    if (!d.allowed) {
      return audit({ allowed: false, reason: 'no-privilege', missing: p, securable: target }, target);
    }
  }
  const first = decidePrivilege(chain, grants, requiredPrivileges(req.operation, req.delegatesCredentials)[0]!);
  return audit(
    { allowed: true, grantedBy: first.grantedBy?.viaCatalogRole, securable: target },
    target,
  );
}
