/**
 * EDC Management API client — Fase 3 (Paso 1) del módulo Dataspaces.
 *
 * Cliente tipado contra la Management API **v4** de nuestro conector EDC
 * (`/management/v4/…`, confirmado en Fase 3 Paso 0). Molde: los clientes de
 * `lib/lakehouse/*-client.ts`. Reutiliza la resiliencia del stack
 * (`withRetry` + `ClassifiedError`) y el logger de Pino.
 *
 * Auth: header `x-api-key` (extensión auth-tokenbased del launcher).
 * Config: env `EDC_MANAGEMENT_URL` + `EDC_MANAGEMENT_API_KEY` (patrón ML_RUNNER_*).
 *
 * El client es *stateless* y agnóstico de workspace: la persistencia y el
 * scoping por-workspace viven en `app/api/dataspaces/*` (ver fase-3-approach).
 */
import { withRetry, ClassifiedError } from '@/lib/executors/resilience';
import { createLogger } from '@/lib/logger';

const log = createLogger({ component: 'edc' });

// ── Tipos ────────────────────────────────────────────────────────────────
export type JsonLd = Record<string, any>;

export interface EdcClientOptions {
  /** Base de la Management API, p.ej. http://localhost:19193/management */
  managementUrl: string;
  /** API key para el header x-api-key */
  apiKey: string;
  /** Versión de la Management API. Default 'v4'. */
  apiVersion?: string;
  /** Timeout por intento (ms). Default 30_000. */
  timeoutMs?: number;
  /** Reintentos ante fallos retryable (429/5xx/red). Default 3. */
  maxAttempts?: number;
}

/** Respuesta estándar de creación en EDC: `{ "@id": "..." }`. */
export interface IdResponse extends JsonLd {
  '@id': string;
}

export interface NegotiationView extends JsonLd {
  '@id': string;
  state: string;                 // INITIAL → REQUESTED → … → FINALIZED / TERMINATED
  contractAgreementId?: string;  // presente al FINALIZED
}

export interface TransferView extends JsonLd {
  '@id': string;
  state: string;                 // INITIAL → STARTED → COMPLETED / TERMINATED
}

export interface EdrDataAddress extends JsonLd {
  endpoint: string;
  authorization: string;
  type?: string;
}

interface RequestOpts {
  /** Signal externo para cancelar (se compone con el timeout por intento). */
  signal?: AbortSignal;
  /** Desactiva reintentos (para operaciones no idempotentes si hiciera falta). */
  noRetry?: boolean;
}

// ── Cliente ──────────────────────────────────────────────────────────────
export class EdcManagementClient {
  private readonly base: string;      // …/management/v4  (sin barra final)
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;

  constructor(opts: EdcClientOptions) {
    const root = opts.managementUrl.replace(/\/+$/, '');
    const version = (opts.apiVersion ?? 'v4').replace(/^\/+|\/+$/g, '');
    this.base = `${root}/${version}`;
    this.apiKey = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxAttempts = opts.maxAttempts ?? 3;
  }

  // ── HTTP core ──────────────────────────────────────────────────────────
  private async request<T = JsonLd>(
    method: 'GET' | 'POST',
    path: string,
    body?: JsonLd,
    opts: RequestOpts = {},
  ): Promise<T> {
    const url = `${this.base}${path}`;
    const run = async (): Promise<T> => {
      const timeout = AbortSignal.timeout(this.timeoutMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;

      const res = await fetch(url, {
        method,
        headers: {
          'x-api-key': this.apiKey,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        // Lanzamos con `.status` → classify() lo mapea (401/403→creds, 429/5xx→retry).
        throw Object.assign(
          new Error(`EDC ${method} ${path} → ${res.status} ${text.slice(0, 300)}`),
          { status: res.status },
        );
      }

      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    };

    if (opts.noRetry) return run();
    return withRetry((_attempt) => run(), {
      serviceKey: 'edc',
      maxAttempts: this.maxAttempts,
      signal: opts.signal,
    });
  }

  /** Extrae el `@id` de una IdResponse. */
  static idOf(r: IdResponse): string {
    return r['@id'];
  }

  // ── Provider side ──────────────────────────────────────────────────────
  createAsset(asset: JsonLd, o?: RequestOpts): Promise<IdResponse> {
    return this.request('POST', '/assets', asset, o);
  }
  createPolicyDefinition(policy: JsonLd, o?: RequestOpts): Promise<IdResponse> {
    return this.request('POST', '/policydefinitions', policy, o);
  }
  createContractDefinition(def: JsonLd, o?: RequestOpts): Promise<IdResponse> {
    return this.request('POST', '/contractdefinitions', def, o);
  }
  /** QuerySpec query de assets (también sirve de health/auth probe). */
  queryAssets(query: JsonLd = DEFAULT_QUERY_SPEC, o?: RequestOpts): Promise<JsonLd[]> {
    return this.request('POST', '/assets/request', query, o);
  }

  // ── Consumer side ──────────────────────────────────────────────────────
  requestCatalog(body: JsonLd, o?: RequestOpts): Promise<JsonLd> {
    return this.request('POST', '/catalog/request', body, o);
  }
  startNegotiation(req: JsonLd, o?: RequestOpts): Promise<IdResponse> {
    return this.request('POST', '/contractnegotiations', req, o);
  }
  getNegotiation(id: string, o?: RequestOpts): Promise<NegotiationView> {
    return this.request('GET', `/contractnegotiations/${encodeURIComponent(id)}`, undefined, o);
  }
  startTransfer(req: JsonLd, o?: RequestOpts): Promise<IdResponse> {
    return this.request('POST', '/transferprocesses', req, o);
  }
  getTransfer(id: string, o?: RequestOpts): Promise<TransferView> {
    return this.request('GET', `/transferprocesses/${encodeURIComponent(id)}`, undefined, o);
  }
  getEdrDataAddress(transferId: string, o?: RequestOpts): Promise<EdrDataAddress> {
    return this.request('GET', `/edrs/${encodeURIComponent(transferId)}/dataaddress`, undefined, o);
  }

  // ── Health / auth ──────────────────────────────────────────────────────
  /**
   * Comprueba que el conector responde y la api-key es válida.
   * Un 401/403 → creds inválidas; un 400 (VALIDATION) igual significa
   * "autenticado y vivo" (pasamos auth, sólo el body no gustó).
   */
  async testConnection(o?: RequestOpts): Promise<{ success: boolean; error?: string }> {
    try {
      await this.queryAssets(DEFAULT_QUERY_SPEC, { ...o, noRetry: true });
      return { success: true };
    } catch (err) {
      if (err instanceof ClassifiedError) {
        if (err.code === 'VALIDATION') return { success: true }; // autenticado
        if (err.code === 'INVALID_CREDENTIALS') return { success: false, error: 'EDC api-key inválida' };
        return { success: false, error: `EDC ${err.code}: ${err.message}` };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  }
}

/** QuerySpec vacío válido (lista todo, límite razonable). */
export const DEFAULT_QUERY_SPEC: JsonLd = {
  '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
  '@type': 'QuerySpec',
  limit: 50,
};

// ── Factory desde env (patrón ML_RUNNER_*) ────────────────────────────────
export function getEdcClientFromEnv(overrides: Partial<EdcClientOptions> = {}): EdcManagementClient {
  const managementUrl = overrides.managementUrl ?? process.env.EDC_MANAGEMENT_URL;
  const apiKey = overrides.apiKey ?? process.env.EDC_MANAGEMENT_API_KEY;
  if (!managementUrl || !apiKey) {
    throw new Error(
      'EDC_MANAGEMENT_URL y EDC_MANAGEMENT_API_KEY son requeridas para el conector de dataspaces',
    );
  }
  log.debug({ managementUrl }, '[edc] client desde env');
  return new EdcManagementClient({ managementUrl, apiKey, ...overrides });
}
