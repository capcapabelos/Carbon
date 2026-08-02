// lib/semantic/openmetadata/client.ts
// ═══════════════════════════════════════════════════════════════════
// El cliente de OpenMetadata — la cintura estrecha por la que Carbon habla
// con OM. Misma disciplina que Junction para el dato: una sola puerta.
//
// ⚠️ SÓLO SERVIDOR. El token del bot no puede llegar al navegador: se usa
// desde rutas de `app/api/**` o desde componentes de servidor, nunca desde un
// `'use client'`. Si algún día hace falta desde el cliente, se expone una ruta
// propia que filtre — no se manda el token.
//
// ── Por qué NO vendorizamos su `rest/` ─────────────────────────────
// Lo intentamos y se midió: arrastra 978 errores de compilación (utils/,
// constants/, interface/, el módulo global `Models`, lodash, qs,
// fast-json-patch y 10 ficheros de test) para aportar envoltorios de cuatro
// líneas del estilo `APIClient.get<T>(url).then(r => r.data)`.
// Lo valioso de su código —los TIPOS— ya está en `vendor/generated/`, que sí
// es TypeScript puro. Así que las llamadas se escriben aquí, tipadas con sus
// tipos. Menos código nuestro que el suyo, y sin grafo de dependencias ajeno.
//
// Los tipos vienen de `./vendor/generated/**`, traídos por
// scripts/semantic/vendor-openmetadata.sh y fijados a una versión de OM.
// ═══════════════════════════════════════════════════════════════════
import type { DataInsightCustomChartResultList } from './vendor/generated/dataInsight/custom/dataInsightCustomChartResultList';
import type { Glossary } from './vendor/generated/entity/data/glossary';
import type { GlossaryTerm } from './vendor/generated/entity/data/glossaryTerm';
import type { Table } from './vendor/generated/entity/data/table';
import type { EventSubscription } from './vendor/generated/events/eventSubscription';
import type { TestCase } from './vendor/generated/tests/testCase';
import type { TestCaseResolutionStatus } from './vendor/generated/tests/testCaseResolutionStatus';
import type { TestDefinition } from './vendor/generated/tests/testDefinition';
import type { TestSuite } from './vendor/generated/tests/testSuite';

// ── Configuración ───────────────────────────────────────────────────
const BASE = (process.env.OPENMETADATA_URL ?? '').replace(/\/$/, '');
const TOKEN = process.env.OPENMETADATA_TOKEN ?? '';
/** Gate explícito. Con OM apagado, las superficies degradan con un mensaje
 *  honesto en vez de reventar — mismo patrón fail-safe que `KARMA_SQL_URL`. */
const ENABLED = process.env.OPENMETADATA_ENABLED === '1' && !!BASE && !!TOKEN;

export function isOpenMetadataEnabled(): boolean {
  return ENABLED;
}

/** Por qué no está disponible, para poder decírselo al usuario en vez de
 *  dejarle una pantalla vacía sin explicación. */
export function openMetadataStatus(): { enabled: boolean; reason: string | null } {
  if (!BASE) return { enabled: false, reason: 'Falta OPENMETADATA_URL' };
  if (!TOKEN) return { enabled: false, reason: 'Falta OPENMETADATA_TOKEN' };
  if (process.env.OPENMETADATA_ENABLED !== '1') {
    return { enabled: false, reason: 'OPENMETADATA_ENABLED no está a 1' };
  }
  return { enabled: true, reason: null };
}

export class OpenMetadataError extends Error {
  constructor(readonly status: number, readonly path: string, message: string) {
    super(message);
    this.name = 'OpenMetadataError';
  }
}

// ── Primitiva ───────────────────────────────────────────────────────
/** Toda llamada a OM pasa por aquí. `path` va SIN el prefijo `/api/v1`. */
export async function omFetch<T>(
  path: string,
  init?: { params?: Record<string, string | number | boolean | undefined>; method?: string; body?: unknown },
): Promise<T> {
  if (!ENABLED) {
    throw new OpenMetadataError(503, path, openMetadataStatus().reason ?? 'OpenMetadata no disponible');
  }

  const url = new URL(`${BASE}/api/v1${path.startsWith('/') ? path : `/${path}`}`);
  for (const [k, v] of Object.entries(init?.params ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    // El catálogo cambia con la ingesta, no con cada petición: 30 s de caché
    // quita presión sin que nadie note metadata rancia.
    next: { revalidate: 30 },
  });

  if (!res.ok) {
    // El cuerpo de error de OM trae `{code, message}`; si no se puede leer,
    // el status ya dice bastante y no merece tumbar la llamada.
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (body?.message) detail = body.message;
    } catch { /* cuerpo no-JSON */ }
    throw new OpenMetadataError(res.status, path, detail);
  }

  return res.json() as Promise<T>;
}

// ── Formas de respuesta de OM ───────────────────────────────────────
export interface OmPage<T> {
  data: T[];
  paging: { total: number; after?: string; before?: string };
}

/** El FQN puede llevar puntos y comillas: hay que codificarlo entero como un
 *  solo segmento de ruta, o `main.default.ventas` se parte en tres. */
export function encodeFqn(fqn: string): string {
  return encodeURIComponent(fqn);
}

// ── Llamadas tipadas ────────────────────────────────────────────────
// Cada una es de tres líneas porque el tipo lo pone `vendor/generated`. Ésa
// es exactamente la razón por la que tier1 valía la pena y `rest/` no.

export const listGlossaries = (params?: { limit?: number; fields?: string }) =>
  omFetch<OmPage<Glossary>>('/glossaries', { params });

export const getGlossaryByFqn = (fqn: string, fields?: string) =>
  omFetch<Glossary>(`/glossaries/name/${encodeFqn(fqn)}`, { params: { fields } });

export const listGlossaryTerms = (params?: { glossary?: string; limit?: number; fields?: string }) =>
  omFetch<OmPage<GlossaryTerm>>('/glossaryTerms', { params });

export const getGlossaryTermByFqn = (fqn: string, fields?: string) =>
  omFetch<GlossaryTerm>(`/glossaryTerms/name/${encodeFqn(fqn)}`, { params: { fields } });

export const getTableByFqn = (fqn: string, fields?: string) =>
  omFetch<Table>(`/tables/name/${encodeFqn(fqn)}`, { params: { fields } });

export const listTables = (params?: { database?: string; limit?: number; fields?: string }) =>
  omFetch<OmPage<Table>>('/tables', { params });

/** Búsqueda: pasa por Elasticsearch, así que la forma de la respuesta es la de
 *  ES (`hits.hits`), no la paginación de OM. No se unifican a propósito —
 *  disfrazarlo escondería que el backend es otro y que puede fallar aparte. */
export const search = (q: string, params?: { index?: string; from?: number; size?: number }) =>
  omFetch<{ hits: { total: { value: number }; hits: Array<{ _source: unknown; _index: string }> } }>(
    '/search/query',
    { params: { q, index: params?.index ?? 'all', from: params?.from ?? 0, size: params?.size ?? 20 } },
  );

// ── Observabilidad del dato ─────────────────────────────────────────
// El tipo de la respuesta NO se adivina: sale de vendor/generated. Es
// exactamente para lo que servía traer tier1.

/** Datos de un gráfico del sistema. `start`/`end` en epoch ms.
 *  Endpoint verificado en vivo contra la 1.13.3.
 *  Devuelve `{results: []}` hasta que la app de Data Insights haya corrido —
 *  vacío NO es error, y la UI tiene que saber distinguirlo. */
export const systemChartData = (chartName: string, start: number, end: number) =>
  omFetch<DataInsightCustomChartResultList>(
    `/analytics/dataInsights/system/charts/name/${chartName}/data`,
    { params: { start, end } },
  );

export const listTestCases = (params?: { limit?: number; fields?: string }) =>
  omFetch<OmPage<TestCase>>('/dataQuality/testCases', {
    params: { limit: params?.limit ?? 100, fields: params?.fields ?? 'testCaseResult' },
  });

export const listTestSuites = (params?: { limit?: number }) =>
  omFetch<OmPage<TestSuite>>('/dataQuality/testSuites', { params: { limit: params?.limit ?? 50 } });

/** Las DOS listas que alimentan las pestañas «Casos de Prueba» y «Suites de
 *  Pruebas». Ojo: NO son `/dataQuality/testCases` a secas — su UI usa
 *  `…/search/list`, que va por Elasticsearch y es la única que acepta los
 *  filtros de la barra (estado, tipo, plataforma, tabla, etiqueta…) y el
 *  `sortField`. Verificado en `rest/testAPI.ts` de 1.13.3.
 *  La paginación es por `offset`/`limit`, no por cursor. */
export const searchTestCases = (params: {
  q?: string; limit?: number; offset?: number; fields?: string;
  testCaseStatus?: string; testCaseType?: string; testPlatforms?: string;
  entityLink?: string; testSuiteId?: string; includeAllTests?: boolean;
  sortField?: string; sortType?: string; dataQualityDimension?: string;
}) => omFetch<OmPage<TestCase>>('/dataQuality/testCases/search/list', { params });

export const searchTestSuites = (params: {
  q?: string; limit?: number; offset?: number; fields?: string;
  testSuiteType?: string; includeEmptyTestSuites?: boolean;
  sortField?: string; sortType?: string; owner?: string;
}) => omFetch<OmPage<TestSuite>>('/dataQuality/testSuites/search/list', { params });

export const listEventSubscriptions = (params?: { limit?: number; alertType?: string; after?: string }) =>
  omFetch<OmPage<EventSubscription>>('/events/subscriptions', {
    params: { limit: params?.limit ?? 50, alertType: params?.alertType, after: params?.after },
  });

/** El catálogo de reglas de la «Biblioteca de Pruebas».
 *  ⚠️ Ésta es la ÚNICA de las cuatro listas que NO tiene `search/list`: va al
 *  endpoint base y pagina por CURSOR (`after`/`before`), no por `offset`. No
 *  se puede uniformar con las otras sin mentir sobre lo que hace la API. */
export const listTestDefinitions = (params?: {
  limit?: number; after?: string; before?: string;
  entityType?: string; testPlatform?: string;
}) => omFetch<OmPage<TestDefinition>>('/dataQuality/testDefinitions', {
  params: { limit: params?.limit ?? 25, ...params },
});

/** Los incidentes del «Gestor de Incidentes».
 *  Igual que en las otras dos listas, la que usa su UI es `…/search/list`
 *  (`getListTestCaseIncidentStatusFromSearch`) y no el endpoint base.
 *  `latest=true` es OBLIGATORIO y no es un detalle: sin él la respuesta trae
 *  cada TRANSICIÓN del ciclo de vida (New → Ack → Assigned → Resolved) como
 *  una fila, y la lista mostraría el mismo incidente cuatro veces. Con él,
 *  una fila = un incidente, en su estado actual. */
export const searchIncidents = (params: {
  limit?: number; offset?: number; latest?: boolean;
  testCaseResolutionStatusType?: string; assignee?: string; testCaseFQN?: string;
  startTs?: number; endTs?: number; sortField?: string; sortType?: string;
}) => omFetch<OmPage<TestCaseResolutionStatus>>(
  '/dataQuality/testCases/testCaseIncidentStatus/search/list',
  { params: { latest: true, ...params } },
);

/** El motor de TODOS los widgets del dashboard de calidad de OM: un solo
 *  endpoint que cambia de `aggregationQuery`. Verificado en vivo (1.13.3).
 *  La forma de `data` depende de la agregación — por eso el genérico. */
export const dataQualityReport = <T = Record<string, string>>(params: {
  q: string; index: string; aggregationQuery: string; domain?: string;
}) =>
  omFetch<{ metadata: { keys: string[]; dimensions: string[]; metrics: string[] }; data: T[] }>(
    '/dataQuality/testSuites/dataQualityReport',
    { params },
  );
