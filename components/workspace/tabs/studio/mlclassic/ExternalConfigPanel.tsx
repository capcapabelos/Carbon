'use client';

// ─────────────────────────────────────────────────────────────────────
// ExternalConfigPanel — the 'external-config' state of NotebookImportModal.
//
// When the picked notebook's adapter is EXTERNAL (an ExternalAdapter),
// the operator confirms the hosted endpoint here before we import. The
// adapter's extract_config() URL is a NON-authoritative suggestion the
// backend deliberately withholds — there is nothing to autofill; the
// operator types and confirms the production endpoint themselves.
//
// Presentational + validation only: it owns the field state (so the
// plaintext token dies on Back/unmount) and hands the parent a camelCase
// externalConfig. The parent owns the POST + error routing.
// ─────────────────────────────────────────────────────────────────────

import React, { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import ExternalEndpointFields, {
  type EndpointFields,
  EMPTY_ENDPOINT_FIELDS,
  validateEndpointFields,
} from './ExternalEndpointFields';
import s from './mlModelWizard.module.css';

/** camelCase shape the import route forwards to validateOperatorExternalConfig
 *  (the server-side authority for SSRF / header floor / auth encryption). */
export interface ExternalConfigPayload {
  url: string;
  method: 'POST' | 'GET';
  authType?: 'bearer' | 'basic';
  authToken?: string;
  headers?: Record<string, string>;
}

interface Props {
  notebookName: string;
  adapterClass: string;
  modelName: string;
  /** Parent's submit-in-flight flag (the POST lives in the parent). */
  working: boolean;
  /** Operator-fixable error surfaced inline; the panel stays open with
   *  field values (incl. token) intact so the operator can correct + retry. */
  errorMessage: string | null;
  onSubmit: (externalConfig: ExternalConfigPayload) => void;
  onBack: () => void;
  onCancel: () => void;
}

export default function ExternalConfigPanel({
  notebookName, adapterClass, modelName, working, errorMessage, onSubmit, onBack, onCancel,
}: Props) {
  const [fields, setFields] = useState<EndpointFields>(EMPTY_ENDPOINT_FIELDS);
  const v = validateEndpointFields(fields);
  const canConnect = v.allValid && !working;

  const handleConnect = useCallback(() => {
    if (!canConnect) return;
    const payload: ExternalConfigPayload = {
      url: v.trimmedUrl,
      method: fields.method,
      ...(fields.authType !== 'none'
        ? { authType: fields.authType, authToken: fields.authToken.trim() }
        : {}),
      ...(v.parsedHeaders ? { headers: v.parsedHeaders } : {}),
    };
    onSubmit(payload);
  }, [canConnect, v.trimmedUrl, v.parsedHeaders, fields, onSubmit]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !working) onCancel(); }}
    >
      <div className={s.addVersionModalCard} role="dialog" aria-modal="true">
        <div className={s.addVersionModalBody}>

          {/* Left column — explainer */}
          <div className={s.addVersionModalLeft}>
            <div className={s.addVersionModalIdentity}>
              {renderIconByName('learning', 22, 'var(--ws-accent, #8B5CF6)')}
              <h3 className={s.addVersionModalTitle}>Connect the external endpoint</h3>
            </div>
            <p className={s.addVersionModalDesc}>
              <strong>{notebookName}</strong> has the <code>{adapterClass}</code> external
              adapter. Confirm the hosted endpoint it should call, and we&apos;ll register it
              as a new version of <strong>{modelName}</strong>.
            </p>
            <p className={s.addVersionModalDesc} style={{ marginTop: 8 }}>
              The credential is attached server-side at request time — it never reaches the
              adapter runtime. Your adapter&apos;s <code>extract_config()</code> may suggest a
              URL, but for security you must type and confirm the production endpoint here.
            </p>
          </div>

          {/* Right column — endpoint fields */}
          <div className={s.addVersionModalRight}>
            <div style={styleFieldsWrap}>
              <ExternalEndpointFields value={fields} onChange={setFields} disabled={working} />

              <div style={styleTestPlaceholder}>
                <span style={styleTestDot} />
                Test connection coming soon — the endpoint is only contacted at your first prediction.
              </div>

              {errorMessage && (
                <div style={styleErrorBanner}>
                  <strong>Couldn&apos;t connect endpoint:</strong> {errorMessage}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className={s.reviewModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onBack}
            disabled={working}
          >
            Back
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={handleConnect}
            disabled={!canConnect}
          >
            {working ? 'Connecting…' : 'Connect & import'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}


// ── Styles (local; the wizard chrome comes from mlModelWizard.module.css) ──

const styleFieldsWrap: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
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
