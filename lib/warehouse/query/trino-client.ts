// lib/warehouse/query/trino-client.ts
//
// Cliente del coordinador de Trino. Hermano de `duck-client.ts`, y con la misma
// regla: devuelve algo que `equivalence.ts` sabe comparar **sin adaptador**.
//
// ── POR QUÉ NO ES UN `fetch` DE CUATRO LÍNEAS ─────────────────────────────────
//
// Trino no contesta una query en una respuesta: contesta una CADENA. `POST
// /v1/statement` devuelve un `nextUri`, y hay que seguirlo hasta que deje de venir,
// acumulando las páginas de `data`. Un cliente que lee sólo la primera respuesta
// **funciona con `SELECT 1` y devuelve cero filas con cualquier query real** — el
// género de fallo que este repo ya tiene catalogado: el gate barato pasa y el caro
// no.
//
// ⚠️ Y dos detalles del protocolo que no son opcionales:
//
//   · `columns` **no viene en la primera página**. Llega con el primer trozo que
//     trae datos, así que hay que quedarse con el primero que aparezca y no
//     sobreescribirlo con el `undefined` de las páginas siguientes.
//   · un `error` en el cuerpo llega con **HTTP 200**. Comprobar `res.ok` no basta:
//     una query que falla se ve exactamente igual que una que va bien si sólo se
//     mira el código de estado.
//
// ── FORMA DE LA FILA ──────────────────────────────────────────────────────────
//
// Trino emite `data` como **arrays posicionales**; `Row` en este repo es
// `Record<string, unknown>`. La conversión se hace aquí, una vez, para que el
// resultado encaje en `TabularResult` igual que el de duck-server. Si se dejara el
// array, cada llamador escribiría su propio zip y tarde o temprano uno lo haría al
// revés.

import type { Row } from '../../compute/contract';

export interface TrinoColumn {
  name: string;
  /** El tipo tal y como lo nombra Trino (`bigint`, `varchar(25)`, `row(...)`). */
  type: string;
}

export interface TrinoQueryResult {
  columns: TrinoColumn[];
  rows: Row[];
  /** Id de la query en el coordinador — es lo que se pega en la Web UI para mirar. */
  queryId: string;
  /** true si se cortó por `maxRows` (el corte lo pone el CLIENTE, no el SQL). */
  truncated: boolean;
}

export class TrinoQueryError extends Error {
  readonly errorName: string;
  readonly errorCode: number | undefined;
  readonly queryId: string | undefined;

  constructor(msg: string, errorName: string, errorCode?: number, queryId?: string) {
    super(msg);
    this.name = 'TrinoQueryError';
    this.errorName = errorName;
    this.errorCode = errorCode;
    this.queryId = queryId;
  }
}

const trinoUrl = (): string => (process.env.TRINO_URL ?? '').replace(/\/$/, '');

// ── Identidad de MÁQUINA (F3·a) ───────────────────────────────────────────────
//
// Trino no ejecuta sin identidad: `X-Trino-User` a secas responde 401. El token es
// el del cliente `trino-junction` de Keycloak, y su `azp` es lo que Trino toma como
// principal (`http-server.authentication.jwt.principal-field=azp`) — el mismo
// `principal_id` que ya usan los grants de Index y el bridge de OPA.
//
// Se cachea porque un token por query multiplicaría por dos las llamadas a Keycloak
// y lo pondría en el camino caliente de cada lectura. Margen de 60 s: renovar justo
// en el borde es cómo se consigue un 401 intermitente imposible de reproducir.
let cachedToken: { value: string; expiresAt: number } | null = null;

async function machineToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - 60_000 > now) return cachedToken.value;

  const tokenUri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  const clientId = process.env.TRINO_JUNCTION_CLIENT_ID;
  const clientSecret = process.env.TRINO_JUNCTION_CLIENT_SECRET;
  if (!tokenUri || !clientId || !clientSecret) {
    throw new Error(
      'Faltan LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI / TRINO_JUNCTION_CLIENT_ID / _SECRET',
    );
  }

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!res.ok) throw new Error(`Keycloak ${res.status} pidiendo token para ${clientId}`);

  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error('Keycloak no devolvió access_token');

  cachedToken = {
    value: body.access_token,
    expiresAt: now + (body.expires_in ?? 300) * 1000,
  };
  return cachedToken.value;
}

export interface TrinoQueryOpts {
  sql: string;
  /** Corte de filas del CLIENTE. Se para de seguir `nextUri` al alcanzarlo.
   *  ⚠️ Si se usa, hay que pasárselo también a `compareResults({ rowCap })`: un
   *  truncado sin orden total hace incomparables los dos lados. */
  maxRows?: number;
  signal?: AbortSignal;
}

interface TrinoPage {
  id: string;
  nextUri?: string;
  columns?: Array<{ name: string; type: string }>;
  data?: unknown[][];
  error?: { message?: string; errorName?: string; errorCode?: number };
}

/** Ejecuta SQL en Trino siguiendo el protocolo REST completo. */
export async function trinoQuery(opts: TrinoQueryOpts): Promise<TrinoQueryResult> {
  const base = trinoUrl();
  if (!base) throw new Error('TRINO_URL no configurada');

  const token = await machineToken();
  const auth = { Authorization: `Bearer ${token}` };

  let page = await fetchPage(`${base}/v1/statement`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'text/plain' },
    body: opts.sql,
    signal: opts.signal,
  });

  let columns: TrinoColumn[] | undefined;
  const rows: Row[] = [];
  let truncated = false;
  const queryId = page.id;

  for (;;) {
    if (page.error) {
      const e = page.error;
      throw new TrinoQueryError(
        e.message ?? 'error sin mensaje',
        e.errorName ?? 'UNKNOWN',
        e.errorCode,
        page.id ?? queryId,
      );
    }

    // `columns` sólo viene con la primera página que trae datos: quedarse con la
    // primera y NO pisarla con el undefined de las siguientes.
    if (!columns && page.columns) {
      columns = page.columns.map((c) => ({ name: c.name, type: c.type }));
    }

    if (page.data && columns) {
      for (const arr of page.data) {
        if (opts.maxRows !== undefined && rows.length >= opts.maxRows) {
          truncated = true;
          break;
        }
        const row: Row = {};
        for (let i = 0; i < columns.length; i++) row[columns[i].name] = arr[i];
        rows.push(row);
      }
    }

    // ⚠️ Al cortar por maxRows hay que SEGUIR drenando `nextUri` hasta el final o
    // la query se queda colgada en el coordinador consumiendo recursos. Drenar es
    // barato; abandonar deja basura. Por eso el `break` de arriba sale del bucle de
    // filas, no de éste.
    if (!page.nextUri) break;
    page = await fetchPage(page.nextUri, { headers: auth, signal: opts.signal });
  }

  return { columns: columns ?? [], rows, queryId, truncated };
}

async function fetchPage(url: string, init: RequestInit): Promise<TrinoPage> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new TrinoQueryError(
      `Trino ${res.status}: ${text.slice(0, 300)}`,
      res.status === 401 ? 'UNAUTHENTICATED' : 'HTTP_ERROR',
      res.status,
    );
  }
  return (await res.json()) as TrinoPage;
}
