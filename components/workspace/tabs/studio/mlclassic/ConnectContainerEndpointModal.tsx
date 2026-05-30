'use client';

import React, { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import c from './containerImages.module.css';

// ─────────────────────────────────────────────────────────────────────
// ConnectContainerEndpointModal — replaces the old CreateModelVersion
// Modal (which was an empty 2-step wizard). Single-screen form to
// register an external prediction endpoint as a version of this model.
//
// Save dispatches POST /api/ml/models/:nameOrId/versions/external
// with the validated external_config. On 201 we toast + invoke
// onCreated so the parent can refetch the version list.
//
// Out of scope for now (deferred to CE-3 of the bigger plan):
//   · "Test connection" button — synthetic POST to the endpoint and
//     surface its response. Placeholder text below the form notes it.
//   · Custom headers JSON editor — included as a textarea with a soft
//     parse on submit; a richer editor lands later.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
  /** Display name of the draft artifact. When the registry row doesn't
   *  exist yet (the common case for the "skip training → connect"
   *  flow), the backend creates `ml_registered_models` on the fly
   *  using this name. Required for the lazy-create path; ignored when
   *  the registry row already exists. */
  modelName?: string;
  /** Optional description carried alongside `modelName` for the
   *  lazy-create path. */
  modelDescription?: string;
  onClose: () => void;
  /** Called once the POST succeeds. The parent typically closes the
   *  modal + refetches the version list so the new endpoint shows up. */
  onCreated: () => void;
  /** Optional — when provided, the success toast surfaces a "Deploy →"
   *  action that closes the modal and switches MLModelDetail's top-tab
   *  to Live deployment. The user lands directly on the panel where
   *  they can promote the new version to an alias. */
  onNavigateToLiveDeployment?: () => void;
}

type AuthType = 'none' | 'bearer' | 'basic';
type Method = 'POST' | 'GET';


export default function ConnectContainerEndpointModal({
  modelNameOrId, modelName, modelDescription,
  onClose, onCreated, onNavigateToLiveDeployment,
}: Props) {
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<Method>('POST');
  const [authType, setAuthType] = useState<AuthType>('none');
  const [authToken, setAuthToken] = useState('');
  const [headersJson, setHeadersJson] = useState('');
  const [description, setDescription] = useState('');
  const [showHeaders, setShowHeaders] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Client-side validation kept light — the server is the authority.
  // We just block obviously broken submits to avoid a round-trip.
  const trimmedUrl = url.trim();
  const urlValid = trimmedUrl.length > 0 && isProbablyValidUrl(trimmedUrl);
  const authValid = authType === 'none' || authToken.trim().length > 0;
  let headersError: string | null = null;
  if (showHeaders && headersJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(headersJson);
      if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
        headersError = 'Headers must be a JSON object.';
      } else {
        for (const v of Object.values(parsed)) {
          if (typeof v !== 'string') {
            headersError = 'Every header value must be a string.';
            break;
          }
        }
      }
    } catch {
      headersError = 'Headers field is not valid JSON.';
    }
  }
  const canSave = urlValid && authValid && headersError === null && !saving;

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setSaving(true);
    setErrorMessage(null);

    const payload: any = {
      external_config: {
        url: trimmedUrl,
        method,
      },
    };
    if (authType !== 'none') {
      payload.external_config.auth_type = authType;
      payload.external_config.auth_token = authToken.trim();
    }
    if (showHeaders && headersJson.trim().length > 0) {
      payload.external_config.headers = JSON.parse(headersJson);
    }
    if (description.trim().length > 0) {
      payload.description = description.trim();
    }
    // Carry the draft artifact's name + description so the backend can
    // create the `ml_registered_models` row on the fly when the wizard
    // hasn't persisted one yet (it currently only writes project_files).
    if (modelName && modelName.trim().length > 0) {
      payload.model_name = modelName.trim();
    }
    if (modelDescription && modelDescription.trim().length > 0) {
      payload.model_description = modelDescription.trim();
    }

    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/external`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.message ?? data?.error ?? `Request failed (${res.status})`;
        throw new Error(msg);
      }
      // Successful save lands the user on the External endpoints tab
      // with the new row already visible. The optional "Deploy →"
      // action shortcuts the next step (promote to alias) when the
      // parent threaded a navigation callback through. Without it,
      // the toast stays informational.
      toast.success('Endpoint connected', {
        description: `Registered as version ${data.version?.version ?? '?'}.`,
        duration: 5000,
        ...(onNavigateToLiveDeployment ? {
          action: {
            label: 'Deploy →',
            onClick: () => onNavigateToLiveDeployment(),
          },
        } : {}),
      });
      onCreated();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      toast.error('Failed to connect endpoint', {
        description: message,
        duration: 5000,
      });
    } finally {
      setSaving(false);
    }
  }, [
    canSave, trimmedUrl, method, authType, authToken, showHeaders, headersJson,
    description, modelNameOrId, modelName, modelDescription,
    onCreated, onNavigateToLiveDeployment,
  ]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className={c.cvOverlay}>
      <div
        className={c.cvCard}
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-endpoint-modal-title"
        style={styleCard}
      >
        {/* Header */}
        <div className={c.cvHeader}>
          <h2 id="connect-endpoint-modal-title" className={c.cvTitle}>
            Connect external endpoint
          </h2>
          <button
            type="button"
            className={c.cvClose}
            aria-label="Close"
            onClick={onClose}
            disabled={saving}
          >
            <CloseIcon />
          </button>
        </div>

        {/* Body */}
        <div style={styleBody}>
          {/* URL */}
          <Field label="Endpoint URL" required>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://my-model.acme.com/predict"
              style={styleInput}
              spellCheck={false}
              autoFocus
            />
            {!urlValid && url.length > 0 && (
              <p style={styleFieldError}>Must be a valid http:// or https:// URL.</p>
            )}
          </Field>

          {/* Method + Auth */}
          <div style={styleRow2}>
            <Field label="Method">
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
                style={styleInput}
              >
                <option value="POST">POST</option>
                <option value="GET">GET</option>
              </select>
            </Field>

            <Field label="Authentication">
              <select
                value={authType}
                onChange={(e) => setAuthType(e.target.value as AuthType)}
                style={styleInput}
              >
                <option value="none">None</option>
                <option value="bearer">Bearer</option>
                <option value="basic">Basic</option>
              </select>
            </Field>
          </div>

          {/* Auth token (conditional) */}
          {authType !== 'none' && (
            <Field
              label={authType === 'bearer' ? 'Bearer token' : 'Basic auth value'}
              required
            >
              <input
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder={authType === 'bearer' ? 'eyJhbGc…' : 'base64(user:pass)'}
                style={styleInput}
                spellCheck={false}
              />
            </Field>
          )}

          {/* Custom headers disclosure */}
          <details
            style={styleDisclosure}
            open={showHeaders}
            onToggle={(e) => setShowHeaders((e.target as HTMLDetailsElement).open)}
          >
            <summary style={styleDisclosureSummary}>Custom headers (optional)</summary>
            <Field label='Headers as JSON, e.g. {"X-Tenant": "acme"}'>
              <textarea
                value={headersJson}
                onChange={(e) => setHeadersJson(e.target.value)}
                placeholder='{"X-Tenant": "acme"}'
                style={{ ...styleInput, minHeight: 72, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 }}
                spellCheck={false}
              />
              {headersError && <p style={styleFieldError}>{headersError}</p>}
            </Field>
          </details>

          {/* Advanced disclosure */}
          <details
            style={styleDisclosure}
            open={showAdvanced}
            onToggle={(e) => setShowAdvanced((e.target as HTMLDetailsElement).open)}
          >
            <summary style={styleDisclosureSummary}>Advanced</summary>
            <Field label="Description (optional)">
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Production inference for European tenants"
                style={styleInput}
              />
            </Field>
          </details>

          {/* "Test connection" placeholder — wired in CE-3 of the bigger plan */}
          <div style={styleTestPlaceholder}>
            <span style={styleTestDot} />
            Test connection coming soon — for now we trust that your endpoint responds.
          </div>

          {errorMessage && (
            <div style={styleErrorBanner}>
              <strong>Could not connect endpoint:</strong> {errorMessage}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={c.cvFooter}>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            style={saving ? { ...styleCancelBtn, ...styleBtnDisabled } : styleCancelBtn}
          >
            Cancel
          </button>
          <button
            type="button"
            className={c.cvNextBtn}
            onClick={handleSave}
            disabled={!canSave}
            style={canSave ? undefined : styleBtnDisabled}
          >
            {saving ? 'Connecting…' : 'Create version'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}


function Field({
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


function isProbablyValidUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}


function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  );
}


// ── Styles ───────────────────────────────────────────────────────────


const styleCard: React.CSSProperties = {
  width: 'min(560px, 92vw)',
  maxHeight: '88vh',
};

const styleBody: React.CSSProperties = {
  padding: '18px 24px 8px',
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  overflowY: 'auto',
};

const styleField: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const styleFieldLabel: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ws-text)',
};

const styleRequired: React.CSSProperties = {
  color: 'var(--ws-accent-error)',
};

const styleFieldError: React.CSSProperties = {
  margin: '4px 0 0',
  fontSize: 11.5,
  color: 'var(--ws-accent-error)',
};

const styleInput: React.CSSProperties = {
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

const styleDisclosure: React.CSSProperties = {
  borderTop: '1px solid var(--ws-bg-subtle)',
  paddingTop: 12,
};

const styleDisclosureSummary: React.CSSProperties = {
  cursor: 'pointer',
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ws-text-secondary)',
  userSelect: 'none',
  marginBottom: 8,
};

const styleTestPlaceholder: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 12,
  color: 'var(--ws-text-tertiary)',
  fontStyle: 'italic',
};

const styleTestDot: React.CSSProperties = {
  width: 6,
  height: 6,
  borderRadius: '50%',
  background: 'var(--ws-border-light)',
};

const styleErrorBanner: React.CSSProperties = {
  padding: '10px 14px',
  background: 'var(--ws-accent-error-soft)',
  border: '1px solid var(--ws-accent-error-border)',
  borderRadius: 4,
  fontSize: 12.5,
  color: 'var(--ws-accent-error)',
  lineHeight: 1.5,
};

const styleCancelBtn: React.CSSProperties = {
  padding: '7px 14px',
  borderRadius: 4,
  border: '1px solid var(--ws-border-strong)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleBtnDisabled: React.CSSProperties = {
  opacity: 0.5,
  cursor: 'not-allowed',
};
