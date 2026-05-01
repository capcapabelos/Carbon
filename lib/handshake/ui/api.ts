// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/api.ts — Fase 5.11
//
// Thin client wrappers para los 3 endpoints del handshake. Centraliza
// el shape de request/response y el manejo uniforme de errores. Los
// componentes UI consumen estas funciones en lugar de llamar `fetch`
// directamente — single source of truth para el contrato HTTP.
//
// Cada función devuelve un discriminated union:
//   { ok: true, ...data }
//   { ok: false, status, error, issues? }
//
// El consumer hace `if (!result.ok) showError(result.error)`. Sin
// throws — los errores son values.
// ═══════════════════════════════════════════════════════════════════

import type {
  Handshake,
  HandshakeDraft,
  HandshakeValidationIssue,
  ServiceSchemaSnapshot,
} from '@/lib/handshake/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';

// ──────────────────────────────────────────────────────────────────
// Result types — discriminated union, serializable
// ──────────────────────────────────────────────────────────────────

interface ApiOk<T> {
  ok: true;
  data: T;
}

interface ApiErr {
  ok: false;
  status: number;
  error: string;
  issues?: HandshakeValidationIssue[];
}

export type ApiResult<T> = ApiOk<T> | ApiErr;

// ──────────────────────────────────────────────────────────────────
// Validate
// ──────────────────────────────────────────────────────────────────

export interface ValidateHandshakeResult {
  ok: boolean;
  issues: HandshakeValidationIssue[];
}

export async function validateHandshakeApi(
  draft: HandshakeDraft,
  init?: { signal?: AbortSignal },
): Promise<ApiResult<ValidateHandshakeResult>> {
  return jsonRequest<ValidateHandshakeResult>(
    '/api/handshake/validate',
    { method: 'POST', body: draft, signal: init?.signal },
    (json) => {
      const obj = (json ?? {}) as { ok?: boolean; issues?: HandshakeValidationIssue[] };
      return { ok: Boolean(obj.ok), issues: obj.issues ?? [] };
    },
  );
}

// ──────────────────────────────────────────────────────────────────
// Sign
// ──────────────────────────────────────────────────────────────────

export interface SignHandshakeResponse {
  actionTypeVersionId: string;
  versionNumber:       number;
  handshakeHash:       string;
  signedAt:            string;
  signedBy:            string;
}

export async function signHandshakeApi(
  draft: HandshakeDraft,
  init?: { signal?: AbortSignal },
): Promise<ApiResult<SignHandshakeResponse>> {
  return jsonRequest<SignHandshakeResponse>(
    '/api/handshake/sign',
    { method: 'POST', body: draft, signal: init?.signal },
    (json) => {
      const r = json as Partial<SignHandshakeResponse> & { ok?: boolean };
      if (!r.ok || !r.actionTypeVersionId) {
        throw new Error('sign endpoint returned malformed payload');
      }
      return {
        actionTypeVersionId: r.actionTypeVersionId,
        versionNumber:       r.versionNumber       ?? 0,
        handshakeHash:       r.handshakeHash       ?? '',
        signedAt:            r.signedAt            ?? '',
        signedBy:            r.signedBy            ?? '',
      };
    },
  );
}

// ──────────────────────────────────────────────────────────────────
// Discover schema — Fase 6.3
// ──────────────────────────────────────────────────────────────────

export interface DiscoverSchemaRequest {
  service:      string;
  credentialId: string;
  params:       AdapterDiscoveryParams;
}

/**
 * Llama a `POST /api/handshake/discover-schema` con `{ service,
 * credentialId, params }`. El servidor delega al adapter del servicio
 * (vía registry), que llama la Meta API real, y devuelve un
 * `ServiceSchemaSnapshot` congelado.
 *
 * El UI usa este resultado para popular los inbound + outbound editors
 * con field names + tipos reales del servicio (en vez del free-text
 * placeholder pre-Fase 6.3).
 */
export async function discoverSchemaApi(
  request: DiscoverSchemaRequest,
  init?:   { signal?: AbortSignal },
): Promise<ApiResult<ServiceSchemaSnapshot>> {
  return jsonRequest<ServiceSchemaSnapshot>(
    '/api/handshake/discover-schema',
    { method: 'POST', body: request, signal: init?.signal },
    (json) => {
      const r = json as { ok?: boolean; snapshot?: ServiceSchemaSnapshot };
      if (!r.ok || !r.snapshot) {
        throw new Error('discover-schema returned malformed payload');
      }
      return r.snapshot;
    },
  );
}

// ──────────────────────────────────────────────────────────────────
// Load by version
// ──────────────────────────────────────────────────────────────────

export interface LoadHandshakeResult {
  handshake:     Handshake;
  versionNumber: number;
}

export async function loadHandshakeByVersionApi(
  actionTypeVersionId: string,
  init?: { signal?: AbortSignal },
): Promise<ApiResult<LoadHandshakeResult>> {
  return jsonRequest<LoadHandshakeResult>(
    `/api/handshake/by-version/${encodeURIComponent(actionTypeVersionId)}`,
    { method: 'GET', signal: init?.signal },
    (json) => {
      const r = json as { handshake?: Handshake; versionNumber?: number };
      if (!r.handshake) throw new Error('handshake not present in response');
      return { handshake: r.handshake, versionNumber: r.versionNumber ?? 0 };
    },
  );
}

// ──────────────────────────────────────────────────────────────────
// Internal: uniform JSON request
// ──────────────────────────────────────────────────────────────────

interface RequestOptions {
  method: 'GET' | 'POST';
  body?:  unknown;
  signal?: AbortSignal;
}

async function jsonRequest<T>(
  url: string,
  opts: RequestOptions,
  parse: (json: unknown) => T,
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method:  opts.method,
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body:    opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal:  opts.signal,
    });
  } catch (err) {
    if ((err as { name?: string }).name === 'AbortError') {
      return { ok: false, status: 0, error: 'aborted' };
    }
    return { ok: false, status: 0, error: (err as Error).message };
  }

  let json: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, status: res.status, error: `invalid JSON from ${url}` };
    }
  }

  if (!res.ok) {
    const r = (json ?? {}) as { error?: string; message?: string; issues?: HandshakeValidationIssue[] };
    return {
      ok:     false,
      status: res.status,
      error:  r.message ?? r.error ?? `HTTP ${res.status}`,
      issues: r.issues,
    };
  }

  try {
    return { ok: true, data: parse(json) };
  } catch (err) {
    return { ok: false, status: res.status, error: (err as Error).message };
  }
}
