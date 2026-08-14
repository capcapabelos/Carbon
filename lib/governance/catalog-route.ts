// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-route.ts
//
// C5 · La traducción PURA de una petición Iceberg REST a una operación
// gobernada. Es la mitad del enrutado que se puede probar sin servidor.
//
// La spec direcciona así:
//   GET    /v1/config
//   GET    /v1/namespaces
//   GET    /v1/namespaces/{ns}
//   GET    /v1/namespaces/{ns}/tables            → listar
//   POST   /v1/namespaces/{ns}/tables            → crear
//   GET    /v1/namespaces/{ns}/tables/{table}    → loadTable
//   POST   /v1/namespaces/{ns}/tables/{table}    → commit (updateTable)
//   DELETE /v1/namespaces/{ns}/tables/{table}    → drop
//   …y lo mismo con `views`.
//
// ⚠️ **Lo que no se sabe traducir NO se deja pasar.** Un `null` aquí es un 404
// gobernado, no un proxy a ciegas: reenviar lo que no entendemos sería abrir un
// túnel a Lakehouse por la puerta que se supone que lo cierra.
// ═══════════════════════════════════════════════════════════════════

import type { CatalogOperation } from './catalog-authz';

export interface RoutedRequest {
  operation: CatalogOperation;
  namespace?: string;
  table?: string;
}

/** El separador de niveles de la spec dentro de un namespace multi-nivel. */
const NS_SEP = '';

/** `main%1Fdefault` → `main.default`. La spec usa el separador de unidad. */
export function decodeNamespace(raw: string): string {
  return decodeURIComponent(raw).split(NS_SEP).join('.');
}

export interface PrefixedSegments {
  /** El prefijo de inquilino, si la ruta lo trae. Ver `catalog-tenant.ts`. */
  prefix: string | null;
  /** Los tramos que quedan, ya sin prefijo — lo que traduce `routeCatalogRequest`. */
  rest: string[];
}

/**
 * Separa el `prefix` de la spec del resto de la ruta.
 *
 * `/v1/{prefix}/namespaces/…` es cómo Iceberg REST direcciona un catálogo
 * multi-inquilino, y es lo que devuelve nuestro `/v1/config`. Un motor que no lo
 * mande cae en el camino sin prefijo, y se le negará por falta de inquilino —
 * fail-closed, con un mensaje que dice qué configurar.
 *
 * ⚠️ **No se acepta cualquier cosa como prefijo.** Sólo la forma `w_<32 hex>`;
 * un tramo desconocido en la primera posición sigue su camino y muere en la
 * traducción, porque reenviar rutas que no entendemos es el túnel que esta
 * puerta existe para cerrar.
 */
export function splitTenantPrefix(segments: readonly string[]): PrefixedSegments {
  const [head, ...rest] = segments;
  if (head !== undefined && head !== 'namespaces' && /^w_[0-9a-f]{32}$/i.test(head)) {
    return { prefix: head, rest };
  }
  return { prefix: null, rest: [...segments] };
}

/**
 * Traduce (método, segmentos) a una operación gobernada, o `null` si no la
 * conocemos.
 *
 * `segments` son los tramos DESPUÉS de `/v1` — p.ej. `['namespaces','main%1Fdefault','tables','ds_ab']`.
 */
export function routeCatalogRequest(method: string, segments: string[]): RoutedRequest | null {
  const m = method.toUpperCase();
  const [head, nsRaw, kind, tableRaw, ...rest] = segments;

  // ⭐⭐⭐ S·1 · EL SCAN PLANNING — el único sufijo que se gobierna.
  //
  // Iceberg 1.11 movió la planificación al servidor: el motor manda el filtro y el
  // catálogo devuelve los ficheros que hay que leer. Es **la superficie donde la política
  // de fila deja de depender del motor**, así que se gobierna en vez de cerrarse.
  //
  // 🪤⭐ **SE ACEPTAN LAS DOS RUTAS, y no es laxitud: es que hay DOS vocabularios.**
  //
  //   · `/plan` es **la de la spec** (`rest-catalog-open-api.yaml`:
  //     `POST /v1/{prefix}/namespaces/{ns}/tables/{table}/plan`) ⇒ **es la que manda un
  //     cliente Iceberg 1.11 cuando delega la planificación**;
  //   · `/scan` es **la que Gravitino REGISTRA de verdad** — medido abriendo el jar, tras
  //     ocho variantes de `/plan` en 404. Su `/v1/config` anuncia una y sirve la otra.
  //
  // ⇒ La cara **habla spec hacia fuera y ruta real hacia dentro**, que es exactamente su
  // oficio: ya traduce el nombre de tabla y el namespace. Aceptar sólo `/scan` dejaría al
  // motor sin poder delegar nunca (pediría `/plan` y se comería un 404); aceptar sólo
  // `/plan` rompería lo que ya funciona. La traducción del sufijo se hace al REENVIAR.
  //
  // ⚠️ El resto de sufijos siguen SIN servirse: `/metrics`, `/credentials`… Un `null` aquí
  // es un 404 gobernado, no un proxy a ciegas — reenviar lo que no entendemos sería abrir
  // un túnel por la puerta que se supone que lo cierra.
  if (rest.length > 0) {
    const esScan =
      m === 'POST' && head === 'namespaces' && kind === 'tables' &&
      tableRaw !== undefined && rest.length === 1 &&
      (rest[0] === 'scan' || rest[0] === 'plan');
    if (!esScan) return null;
    return {
      operation: 'planTableScan',
      namespace: decodeNamespace(nsRaw!),
      table: decodeURIComponent(tableRaw),
    };
  }
  if (head !== 'namespaces') return null;

  // /v1/namespaces
  if (nsRaw === undefined) return m === 'GET' ? { operation: 'listNamespaces' } : null;

  const namespace = decodeNamespace(nsRaw);

  // /v1/namespaces/{ns}
  if (kind === undefined) {
    if (m === 'GET') return { operation: 'loadNamespace', namespace };
    if (m === 'DELETE') return { operation: 'dropNamespace', namespace };
    return null;
  }

  const esTabla = kind === 'tables';
  const esVista = kind === 'views';
  if (!esTabla && !esVista) return null;

  // /v1/namespaces/{ns}/tables|views
  if (tableRaw === undefined) {
    if (m === 'GET') return { operation: esTabla ? 'listTables' : 'listViews', namespace };
    if (m === 'POST') return { operation: esTabla ? 'createTable' : 'createView', namespace };
    return null;
  }

  // /v1/namespaces/{ns}/tables|views/{name}
  const table = decodeURIComponent(tableRaw);
  if (m === 'GET') return { operation: esTabla ? 'loadTable' : 'loadView', namespace, table };
  if (m === 'DELETE') return { operation: esTabla ? 'dropTable' : 'dropView', namespace, table };
  // El commit de la spec es un POST sobre la tabla. Sólo aplica a tablas: una
  // vista se reemplaza creándola de nuevo.
  if (m === 'POST' && esTabla) return { operation: 'updateTable', namespace, table };
  return null;
}

// ── ⭐⭐⭐ S·2 · LO QUE LA CARA DECLARA SERVIR ──────────────────────
//
// La spec deja publicar en `/v1/config` la lista de endpoints soportados: es el
// descubrimiento de capacidades, y **es como un cliente Iceberg 1.11 decide si puede
// delegar la planificación**.
//
// ⚠️⚠️ **Y es exactamente donde Gravitino se equivocó con nosotros**: anuncia
// `…/tables/{table}/plan` y registra `{table}/scan`, así que ocho variantes de la ruta
// anunciada dieron 404. Un anuncio que no se cumple es peor que no anunciar — manda al
// cliente a una ruta que no existe y el fallo parece suyo.
//
// ⇒ Por eso esta lista vive **pegada al enrutador** y la ata un test: cada entrada de aquí
// tiene que enrutarse de verdad en `routeCatalogRequest`. Si alguien añade una línea sin
// implementarla, el test cae.
//
// ⚠️ Se declara la lista COMPLETA, no sólo el plan: si sólo se anunciara el endpoint nuevo,
// un cliente podría leerlo como «esto es TODO lo que soporta» y dejar de usar el resto.
// Y `createNamespace` NO está: la cara no lo enruta (`POST /v1/namespaces` → null), así que
// anunciarlo sería la mentira de Gravitino con otro nombre.
export const ENDPOINTS_SERVIDOS: readonly string[] = [
  'GET /v1/{prefix}/namespaces',
  'GET /v1/{prefix}/namespaces/{namespace}',
  'DELETE /v1/{prefix}/namespaces/{namespace}',
  'GET /v1/{prefix}/namespaces/{namespace}/tables',
  'POST /v1/{prefix}/namespaces/{namespace}/tables',
  'GET /v1/{prefix}/namespaces/{namespace}/tables/{table}',
  'POST /v1/{prefix}/namespaces/{namespace}/tables/{table}',
  'DELETE /v1/{prefix}/namespaces/{namespace}/tables/{table}',
  'GET /v1/{prefix}/namespaces/{namespace}/views',
  'POST /v1/{prefix}/namespaces/{namespace}/views',
  'GET /v1/{prefix}/namespaces/{namespace}/views/{view}',
  'DELETE /v1/{prefix}/namespaces/{namespace}/views/{view}',
];

/** El del scan planning, aparte porque va **por canary** (S·2). Es la ruta de la SPEC. */
export const ENDPOINT_SCAN_PLANNING = 'POST /v1/{prefix}/namespaces/{namespace}/tables/{table}/plan';

/** Lo único que este módulo lee del entorno.
 *
 *  ⚠️ El `[k: string]: unknown` no sobra: sin él, `process.env` **no es asignable** —un tipo
 *  con todas las propiedades opcionales es un «weak type» y TypeScript exige que compartan
 *  al menos una. Es el mismo patrón que `NamespaceEnv` en `opaque-namespace.ts`. */
export interface ScanPlanningEnv {
  SCAN_PLANNING_WORKSPACES?: string;
  [k: string]: unknown;
}

/**
 * ⭐ ¿Se le anuncia a ESTE inquilino que puede delegar la planificación?
 *
 * Canary **por workspace**, nunca global: anunciarlo cambia el comportamiento del motor
 * —pasa a pedir el plan al servidor en vez de leer los manifiestos— y eso hay que
 * estrenarlo en uno y mirar, no en todos y esperar.
 *
 * `SCAN_PLANNING_WORKSPACES` = lista separada por comas, o `*` para todos. Ausente = nadie,
 * que es el estado de hoy y el que no cambia nada.
 */
export function scanPlanningEnabled(
  workspaceId: string | null | undefined,
  env: ScanPlanningEnv = process.env,
): boolean {
  if (!workspaceId) return false;
  const raw = (env.SCAN_PLANNING_WORKSPACES ?? '').trim();
  if (!raw) return false;
  if (raw === '*') return true;
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(workspaceId.toLowerCase());
}

/** Lo que se publica en `/v1/config` para un inquilino concreto. */
export function endpointsPara(
  workspaceId: string | null | undefined,
  env: ScanPlanningEnv = process.env,
): string[] {
  const base = [...ENDPOINTS_SERVIDOS];
  if (scanPlanningEnabled(workspaceId, env)) base.push(ENDPOINT_SCAN_PLANNING);
  return base;
}

/**
 * ¿El motor pidió que le entreguen la credencial de almacenamiento?
 *
 * La spec lo manda en `X-Iceberg-Access-Delegation` (valores `vended-credentials`
 * y/o `remote-signing`). Es LA cabecera que decide si la petición pide metadata o
 * pide la llave — ver `catalog-authz`.
 */
export function requestsDelegation(header: string | null | undefined): boolean {
  if (!header) return false;
  return /vended-credentials|remote-signing/i.test(header);
}

/** El cuerpo de error con la forma que la spec espera. Un motor sabe leerlo. */
export function icebergError(status: number, type: string, message: string) {
  return { error: { message, type, code: status } };
}
