'use client';

// ─────────────────────────────────────────────────────────────────────
// ExternalEndpointFields — shared, PRESENTATIONAL endpoint-config fields
// (url / method / auth / headers) + client-side validation. Reused by
// ConnectContainerEndpointModal (snake_case version-create payload) and
// the notebook-import ExternalConfigPanel (camelCase import payload).
//
// It emits NOTHING shaped like a payload: a controlled `value` +
// onChange, plus a pure `validateEndpointFields` helper. Each consumer
// builds its own request body so the camelCase/snake_case contracts stay
// at the call sites. The server (validateOperatorExternalConfig) remains
// the authority — this is UX-only validation to avoid round-trips.
// ─────────────────────────────────────────────────────────────────────

import React, { useState } from 'react';

export type EndpointMethod = 'POST' | 'GET';
export type EndpointAuthType = 'none' | 'bearer' | 'basic';

export interface EndpointFields {
  url: string;
  method: EndpointMethod;
  authType: EndpointAuthType;
  authToken: string;
  headersJson: string;
}

export const EMPTY_ENDPOINT_FIELDS: EndpointFields = {
  url: '',
  method: 'POST',
  authType: 'none',
  authToken: '',
  headersJson: '',
};

export interface EndpointValidity {
  trimmedUrl: string;
  urlValid: boolean;
  authValid: boolean;
  headersError: string | null;
  parsedHeaders: Record<string, string> | null;
  allValid: boolean;
}

export function isProbablyValidUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Pure validation shared by every consumer. Parses headers whenever
 *  the field is non-empty (disclosure visibility is cosmetic). */
export function validateEndpointFields(f: EndpointFields): EndpointValidity {
  const trimmedUrl = f.url.trim();
  const urlValid = trimmedUrl.length > 0 && isProbablyValidUrl(trimmedUrl);
  const authValid = f.authType === 'none' || f.authToken.trim().length > 0;

  let headersError: string | null = null;
  let parsedHeaders: Record<string, string> | null = null;
  const rawHeaders = f.headersJson.trim();
  if (rawHeaders.length > 0) {
    try {
      const parsed = JSON.parse(rawHeaders);
      if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
        headersError = 'Headers must be a JSON object.';
      } else {
        for (const v of Object.values(parsed)) {
          if (typeof v !== 'string') {
            headersError = 'Every header value must be a string.';
            break;
          }
        }
        if (!headersError) parsedHeaders = parsed as Record<string, string>;
      }
    } catch {
      headersError = 'Headers field is not valid JSON.';
    }
  }

  const allValid = urlValid && authValid && headersError === null;
  return { trimmedUrl, urlValid, authValid, headersError, parsedHeaders, allValid };
}

export function Field({
  label, required, children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label style={styleField}>
      <span style={styleFieldLabel}>
        {label}
        {required && <span style={styleRequired}> *</span>}
      </span>
      {children}
    </label>
  );
}

export default function ExternalEndpointFields({
  value, onChange, disabled, autoFocusUrl = true,
}: {
  value: EndpointFields;
  onChange: (next: EndpointFields) => void;
  disabled?: boolean;
  autoFocusUrl?: boolean;
}) {
  const [showHeaders, setShowHeaders] = useState(value.headersJson.trim().length > 0);
  const v = validateEndpointFields(value);
  const set = <K extends keyof EndpointFields>(k: K, val: EndpointFields[K]) =>
    onChange({ ...value, [k]: val });

  return (
    <>
      <Field label="Endpoint URL" required>
        <input
          type="url"
          value={value.url}
          onChange={(e) => set('url', e.target.value)}
          placeholder="https://my-model.acme.com/predict"
          style={styleInput}
          spellCheck={false}
          autoFocus={autoFocusUrl}
          disabled={disabled}
        />
        {!v.urlValid && value.url.length > 0 && (
          <p style={styleFieldError}>Must be a valid http:// or https:// URL.</p>
        )}
      </Field>

      <div style={styleRow2}>
        <Field label="Method">
          <select
            value={value.method}
            onChange={(e) => set('method', e.target.value as EndpointMethod)}
            style={styleInput}
            disabled={disabled}
          >
            <option value="POST">POST</option>
            <option value="GET">GET</option>
          </select>
        </Field>

        <Field label="Authentication">
          <select
            value={value.authType}
            onChange={(e) => set('authType', e.target.value as EndpointAuthType)}
            style={styleInput}
            disabled={disabled}
          >
            <option value="none">None</option>
            <option value="bearer">Bearer</option>
            <option value="basic">Basic</option>
          </select>
        </Field>
      </div>

      {value.authType !== 'none' && (
        <Field
          label={value.authType === 'bearer' ? 'Bearer token' : 'Basic auth value'}
          required
        >
          <input
            type="password"
            value={value.authToken}
            onChange={(e) => set('authToken', e.target.value)}
            placeholder={value.authType === 'bearer' ? 'eyJhbGc…' : 'base64(user:pass)'}
            style={styleInput}
            spellCheck={false}
            disabled={disabled}
          />
        </Field>
      )}

      <details
        style={styleDisclosure}
        open={showHeaders}
        onToggle={(e) => setShowHeaders((e.target as HTMLDetailsElement).open)}
      >
        <summary style={styleDisclosureSummary}>Custom headers (optional)</summary>
        <Field label='Headers as JSON, e.g. {"X-Tenant": "acme"}'>
          <textarea
            value={value.headersJson}
            onChange={(e) => set('headersJson', e.target.value)}
            placeholder='{"X-Tenant": "acme"}'
            style={{ ...styleInput, minHeight: 72, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 }}
            spellCheck={false}
            disabled={disabled}
          />
          {v.headersError && <p style={styleFieldError}>{v.headersError}</p>}
        </Field>
      </details>
    </>
  );
}


// ── Styles (exported so consumers can render sibling fields coherently) ──

export const styleField: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

export const styleFieldLabel: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ws-text)',
};

const styleRequired: React.CSSProperties = {
  color: 'var(--ws-accent-error)',
};

export const styleFieldError: React.CSSProperties = {
  margin: '4px 0 0',
  fontSize: 11.5,
  color: 'var(--ws-accent-error)',
};

export const styleInput: React.CSSProperties = {
  width: '100%',
  padding: '7px 10px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  fontFamily: 'inherit',
  fontSize: 13,
  color: 'var(--ws-text)',
  boxSizing: 'border-box',
};

const styleRow2: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 12,
};

export const styleDisclosure: React.CSSProperties = {
  borderTop: '1px solid var(--ws-bg-subtle)',
  paddingTop: 12,
};

export const styleDisclosureSummary: React.CSSProperties = {
  cursor: 'pointer',
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ws-text-secondary)',
  userSelect: 'none',
  marginBottom: 8,
};
