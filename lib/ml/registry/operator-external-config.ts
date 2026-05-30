// lib/ml/registry/operator-external-config.ts
//
// Shared validator for an OPERATOR-confirmed external endpoint config —
// used by both external-registration entry points (POST /versions/external
// and the notebook import flow). The operator's url + creds are
// authoritative; the adapter's extract_config() is only a non-secret
// suggestion that never reaches here.
//
// Throws OperatorConfigError on any violation (so callers run it at the
// VERY TOP, before any DB handle is acquired). Runs the SSRF guard
// (including userinfo rejection) and strips the hard-drop header floor.

import { stripForbiddenHeaders } from './egress-headers';
import {
  UnsafeExternalUrlError,
  validateExternalUrl,
} from './external-url-guard';
import type { ExternalConfig } from './types';

export class OperatorConfigError extends Error {
  override readonly name = 'OperatorConfigError';
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const MAX_HEADERS = 20;
const MAX_HEADER_VALUE_BYTES = 8 * 1024;

export async function validateOperatorExternalConfig(raw: unknown): Promise<ExternalConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new OperatorConfigError('invalid_external_config', 'external_config must be an object');
  }
  const cfg = raw as Record<string, unknown>;

  const url = typeof cfg.url === 'string' ? cfg.url.trim() : '';
  if (!url) throw new OperatorConfigError('invalid_external_config', 'external_config.url is required');
  try {
    await validateExternalUrl(url);
  } catch (err) {
    if (err instanceof UnsafeExternalUrlError) {
      throw new OperatorConfigError('unsafe_external_url', `${err.code}: ${err.message}`);
    }
    throw err;
  }

  const method = cfg.method === 'GET' ? 'GET' : 'POST';

  const authTypeRaw = cfg.authType ?? cfg.auth_type;
  if (
    authTypeRaw !== undefined && authTypeRaw !== null
    && authTypeRaw !== 'bearer' && authTypeRaw !== 'basic'
  ) {
    throw new OperatorConfigError('invalid_external_config', "external_config.authType must be 'bearer', 'basic', or omitted");
  }
  const authType = (authTypeRaw === 'bearer' || authTypeRaw === 'basic') ? authTypeRaw : undefined;
  const tokenRaw = cfg.authToken ?? cfg.auth_token;
  const authToken = typeof tokenRaw === 'string' && tokenRaw.length > 0 ? tokenRaw : undefined;
  if (authType && !authToken) {
    throw new OperatorConfigError('invalid_external_config', 'external_config.authToken is required when authType is set');
  }

  let headers: Record<string, string> | undefined;
  if (cfg.headers !== undefined && cfg.headers !== null) {
    if (typeof cfg.headers !== 'object' || Array.isArray(cfg.headers)) {
      throw new OperatorConfigError('invalid_external_config', 'external_config.headers must be a JSON object');
    }
    const entries = Object.entries(cfg.headers as Record<string, unknown>);
    if (entries.length > MAX_HEADERS) {
      throw new OperatorConfigError('invalid_external_config', `external_config.headers may have at most ${MAX_HEADERS} entries`);
    }
    const collected: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (typeof v !== 'string') {
        throw new OperatorConfigError('invalid_external_config', `external_config.headers["${k}"] must be a string`);
      }
      if (!HEADER_NAME_RE.test(k)) {
        throw new OperatorConfigError('invalid_external_config', `external_config.headers name "${k}" is not a valid header name`);
      }
      if (Buffer.byteLength(v, 'utf8') > MAX_HEADER_VALUE_BYTES) {
        throw new OperatorConfigError('invalid_external_config', `external_config.headers["${k}"] value exceeds 8KB`);
      }
      collected[k] = v;
    }
    // Defense in depth: strip the auth/identity/forwarding floor even
    // from operator-entered headers (serve time strips again).
    headers = stripForbiddenHeaders(collected);
  }

  return {
    url,
    method,
    ...(authType ? { authType } : {}),
    ...(authToken ? { authToken } : {}),
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
  };
}
