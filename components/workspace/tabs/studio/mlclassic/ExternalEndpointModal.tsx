'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type {
  ExternalAuthType,
  ExternalConfig,
  ModelVersion,
} from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// ExternalEndpointModal — form that registers an external HTTP
// endpoint as a new model version (source_type='external'). Companion
// of the upload flow's dropzone — same outcome (a version row in the
// registry), different bytes.
//
// On submit:
//   POST /api/ml/models/:nameOrId/versions/external
//     body: { externalConfig: {url, method, headers, authType, authToken}, description }
//   → 201 { version }   ← status: 'validating' (worker pings the URL)
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
  onClose: () => void;
  onRegistered?: (version: ModelVersion) => void;
}

interface HeaderRow {
  /** Local row id so React doesn't re-key on key edits. */
  id: string;
  key: string;
  value: string;
}

const AUTH_OPTIONS: Array<{ id: ExternalAuthType; label: string; hint: string }> = [
  { id: 'none',   label: 'None',    hint: 'No auth header added to predict calls.' },
  { id: 'bearer', label: 'Bearer',  hint: 'Sends `Authorization: Bearer <token>`.' },
  { id: 'basic',  label: 'Basic',   hint: 'Sends `Authorization: Basic <token>`. Token must be the pre-encoded value (base64(user:pass)).' },
];

function newRowId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function isValidUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function ExternalEndpointModal({
  modelNameOrId, onClose, onRegistered,
}: Props) {
  const qc = useQueryClient();

  // Form state
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<'POST' | 'GET'>('POST');
  const [authType, setAuthType] = useState<ExternalAuthType>('none');
  const [authToken, setAuthToken] = useState('');
  const [headers, setHeaders] = useState<HeaderRow[]>([]);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  // Validation surfaced inline as the user types — no toast on every key.
  const urlError = url && !isValidUrl(url) ? 'Must be a valid http(s) URL.' : null;
  const tokenError =
    authType !== 'none' && !authToken.trim()
      ? `Auth token required when type is ${authType}.`
      : null;
  const headersError = useMemo(() => {
    for (const h of headers) {
      if (!h.key.trim() && h.value.trim()) {
        return 'A header value has no key.';
      }
      if (h.key.trim() && !/^[A-Za-z0-9_!#$%&'*+\-.^`|~]+$/.test(h.key.trim())) {
        return `Invalid header name: "${h.key}"`;
      }
    }
    return null;
  }, [headers]);

  const canSubmit =
    !!url && !urlError && !tokenError && !headersError && !saving;

  const handleAddHeader = useCallback(() => {
    setHeaders((h) => [...h, { id: newRowId(), key: '', value: '' }]);
  }, []);

  const handleRemoveHeader = useCallback((id: string) => {
    setHeaders((h) => h.filter((row) => row.id !== id));
  }, []);

  const handleHeaderChange = useCallback((id: string, field: 'key' | 'value', value: string) => {
    setHeaders((h) => h.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSaving(true);

    const headersObj = headers.reduce<Record<string, string>>((acc, h) => {
      const k = h.key.trim();
      if (k) acc[k] = h.value;
      return acc;
    }, {});

    const externalConfig: ExternalConfig = {
      url: url.trim(),
      method,
      ...(Object.keys(headersObj).length > 0 ? { headers: headersObj } : {}),
      authType,
      ...(authType !== 'none' ? { authToken: authToken.trim() } : {}),
    };

    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/external`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            externalConfig,
            description: description.trim() || undefined,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `register failed (${res.status})`);
      }
      const { version } = await res.json();
      await qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
      toast.success(`v${version.version} registered`, {
        description: 'Validating endpoint reachability…',
        duration: 4000,
      });
      onRegistered?.(version);
      onClose();
    } catch (err) {
      toast.error('Could not register external endpoint', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setSaving(false);
    }
  }, [canSubmit, modelNameOrId, url, method, headers, authType, authToken, description, qc, onRegistered, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div className={s.externalModalCard} role="dialog" aria-modal="true" aria-labelledby="external-modal-title">

        <div className={s.promoteModalHeader}>
          <h3 id="external-modal-title" className={s.promoteModalTitle}>
            Connect external endpoint
          </h3>
          <button
            type="button"
            className={s.promoteModalCloseBtn}
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className={s.externalModalBody}>
          <p className={s.externalModalLead}>
            Register an HTTP endpoint as a model version. Our predict route will proxy
            calls to it with any auth headers you configure.
          </p>

          {/* URL + method */}
          <div className={s.externalField}>
            <label className={s.externalFieldLabel}>Endpoint URL</label>
            <div className={s.externalUrlRow}>
              <select
                className={s.externalMethodSelect}
                value={method}
                onChange={(e) => setMethod(e.target.value as 'POST' | 'GET')}
                disabled={saving}
              >
                <option value="POST">POST</option>
                <option value="GET">GET</option>
              </select>
              <input
                type="url"
                className={`${s.externalUrlInput} ${urlError ? s.externalFieldInvalid : ''}`}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://api.example.com/predict"
                disabled={saving}
                autoFocus
              />
            </div>
            {urlError && <div className={s.externalFieldError}>{urlError}</div>}
          </div>

          {/* Auth */}
          <div className={s.externalField}>
            <label className={s.externalFieldLabel}>Authentication</label>
            <div className={s.externalAuthRow}>
              {AUTH_OPTIONS.map((opt) => (
                <label
                  key={opt.id}
                  className={`${s.externalAuthChoice} ${authType === opt.id ? s.externalAuthChoiceActive : ''}`}
                  title={opt.hint}
                >
                  <input
                    type="radio"
                    name="authType"
                    value={opt.id}
                    checked={authType === opt.id}
                    onChange={() => setAuthType(opt.id)}
                    disabled={saving}
                    className={s.externalAuthRadio}
                  />
                  {opt.label}
                </label>
              ))}
            </div>
            {authType !== 'none' && (
              <>
                <input
                  type="password"
                  className={`${s.externalUrlInput} ${tokenError ? s.externalFieldInvalid : ''}`}
                  style={{ marginTop: 6 }}
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                  placeholder={authType === 'bearer' ? 'sk-... or your bearer token' : 'base64(user:pass)'}
                  disabled={saving}
                  autoComplete="off"
                />
                {tokenError && <div className={s.externalFieldError}>{tokenError}</div>}
                <div className={s.externalFieldHint}>
                  Stored in the version row (encrypted at rest by Supabase). Pre-prod: rotate from
                  the version detail when secrets management lands.
                </div>
              </>
            )}
          </div>

          {/* Custom headers (optional) */}
          <div className={s.externalField}>
            <div className={s.externalHeadersHeader}>
              <label className={s.externalFieldLabel}>
                Custom headers <span className={s.externalFieldOptional}>(optional)</span>
              </label>
              <button
                type="button"
                className={s.externalAddHeaderBtn}
                onClick={handleAddHeader}
                disabled={saving}
              >
                + Add header
              </button>
            </div>
            {headers.length === 0 ? (
              <div className={s.externalFieldHint}>
                Static headers attached to every predict call (e.g. <code>X-Tenant-Id</code>).
              </div>
            ) : (
              <div className={s.externalHeadersList}>
                {headers.map((h) => (
                  <div key={h.id} className={s.externalHeaderRow}>
                    <input
                      type="text"
                      className={s.externalHeaderKeyInput}
                      placeholder="Header-Name"
                      value={h.key}
                      onChange={(e) => handleHeaderChange(h.id, 'key', e.target.value)}
                      disabled={saving}
                    />
                    <span className={s.externalHeaderColon}>:</span>
                    <input
                      type="text"
                      className={s.externalHeaderValueInput}
                      placeholder="value"
                      value={h.value}
                      onChange={(e) => handleHeaderChange(h.id, 'value', e.target.value)}
                      disabled={saving}
                    />
                    <button
                      type="button"
                      className={s.externalHeaderRemoveBtn}
                      onClick={() => handleRemoveHeader(h.id)}
                      disabled={saving}
                      aria-label="Remove header"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            {headersError && <div className={s.externalFieldError}>{headersError}</div>}
          </div>

          {/* Description (optional) */}
          <div className={s.externalField}>
            <label className={s.externalFieldLabel}>
              Description <span className={s.externalFieldOptional}>(optional)</span>
            </label>
            <textarea
              className={s.externalDescTextarea}
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 500))}
              placeholder="What this endpoint serves, who owns it, expected request shape, etc."
              rows={2}
              disabled={saving}
            />
          </div>
        </div>

        <div className={s.promoteModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={handleSubmit}
            disabled={!canSubmit}
          >
            {saving ? 'Registering…' : 'Register endpoint'}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
