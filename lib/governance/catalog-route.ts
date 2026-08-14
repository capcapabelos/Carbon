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
  // 🪤 **La ruta es `/scan`, NO `/plan`.** El servidor ANUNCIA `…/tables/{table}/plan` en
  // su `/v1/config` (la constante `V1_SUBMIT_TABLE_SCAN_PLAN` de la spec) y **registra
  // `{table}/scan`** — medido el 2026-08-14 abriendo el jar, después de que ocho variantes
  // de `/plan` dieran 404 y se concluyera por error que no lo servía. Si algún día el
  // servidor honra su propio anuncio, aquí se añade `plan` como alias; hasta entonces,
  // aceptar `/plan` sería enrutar hacia un 404.
  //
  // ⚠️ El resto de sufijos siguen SIN servirse: `/metrics`, `/credentials`… Un `null` aquí
  // es un 404 gobernado, no un proxy a ciegas — reenviar lo que no entendemos sería abrir
  // un túnel por la puerta que se supone que lo cierra.
  if (rest.length > 0) {
    const esScan =
      m === 'POST' && head === 'namespaces' && kind === 'tables' &&
      tableRaw !== undefined && rest.length === 1 && rest[0] === 'scan';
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
