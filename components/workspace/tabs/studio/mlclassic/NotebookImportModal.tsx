'use client';

// ─────────────────────────────────────────────────────────────────────
// NotebookImportModal — kind-aware headless import orchestrator.
//
// State machine (single `phase` + a layered `submitting` flag):
//
//   • picking          — FileBrowserModal(scanContent='adapter'). The
//                         picker stamps the scanned kind onto the picked
//                         BrowsedItem so we branch without a round-trip.
//   • external-config  — the picked notebook's adapter is EXTERNAL:
//                         ExternalConfigPanel collects the operator's
//                         endpoint config; we POST { notebookId,
//                         externalConfig }.
//   • model-missing    — UPLOAD adapter whose <alias>_model.pkl isn't on
//                         disk yet (404). Unchanged recovery panel.
//
// Kind branch (handlePicked): upload → POST { notebookId } directly;
// external → external-config (no POST until the operator confirms the
// endpoint); undefined-but-ready → one synchronous re-scan, then branch,
// so an external adapter never lands in the misleading 'save your .pkl'
// panel.
//
// Error routing: operator-fixable config errors render INLINE in the
// external panel (which stays mounted with values + token intact for an
// immediate retry); contract / infra errors toast. unsafe_external_url
// is ALWAYS rendered via code-mapped friendly copy — never the raw
// message, which can echo a credential in the URL.
//
// On success (either kind): invalidate the version list and toast a
// 'Deploy v{n} →' action so the flow doesn't dead-end at register.
// ─────────────────────────────────────────────────────────────────────

import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import FileBrowserModal, {
  type BrowsedItem,
} from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { keys } from '@/lib/query/keys';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import ExternalConfigPanel, { type ExternalConfigPayload } from './ExternalConfigPanel';
import s from './mlModelWizard.module.css';


interface Props {
  userId: string;
  modelName: string;
  modelNameOrId: string;
  onClose: () => void;
  /** When provided, the success toast surfaces a 'Deploy v{n} →' action
   *  that switches MLModelDetail to the Live deployment panel. Without
   *  it the toast stays informational. */
  onNavigateToLiveDeployment?: () => void;
}


type ImportPhase =
  | { kind: 'picking' }
  | { kind: 'external-config'; notebookId: string; notebookName: string; adapterClass: string }
  | { kind: 'model-missing'; notebookId: string; notebookName: string; modelFileName: string; adapterClass: string };


// Code-mapped friendly copy for unsafe_external_url. The 400 body's
// message is `${code}: ${detail}` and the detail can echo user:password@
// from the URL, so we NEVER render it raw — only this static map keyed by
// the leading code (codes from lib/ml/registry/external-url-guard.ts).
const UNSAFE_URL_COPY: Record<string, string> = {
  USERINFO_PRESENT: 'Remove user:password@ from the URL — enter credentials in Authentication instead.',
  PRIVATE_IP: "That address points to a private/internal host and can't be reached.",
  METADATA_HOST: "That address points to an internal metadata host and can't be used.",
  RESERVED_TLD: 'Use a publicly resolvable domain (no .local / .internal / .test).',
  NON_HTTP_SCHEME: 'The URL must start with http:// or https://.',
  MALFORMED_URL: "That doesn't look like a valid URL.",
  EMPTY_HOST: "That doesn't look like a valid URL.",
  DNS_FAILURE: "Couldn't resolve that host — check the domain.",
};

function friendlyConfigError(errCode: string, message: string): string {
  if (errCode === 'invalid_external_config') {
    // Validator messages never contain the URL or token — safe to show.
    return message || 'The endpoint configuration is invalid.';
  }
  // unsafe_external_url — map by leading code, never the raw (credential-bearing) message.
  const code = message.split(': ')[0] ?? '';
  return UNSAFE_URL_COPY[code]
    ?? 'That URL was rejected for safety. Use a public https:// endpoint and put credentials in Authentication.';
}


export default function NotebookImportModal({
  modelName, modelNameOrId, userId, onClose, onNavigateToLiveDeployment,
}: Props) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<ImportPhase>({ kind: 'picking' });
  const [submitting, setSubmitting] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  // Re-entry guard for the pick handler. Covers the async re-scan window
  // (where `submitting` isn't yet true) so a double-click can't fire two
  // imports / two re-scans before the button's disabled state catches up.
  const pickBusy = useRef(false);

  // Fire the import POST. externalConfig present ⇒ external branch; absent
  // ⇒ upload branch (route discriminates on `externalConfig !== undefined`).
  const runImport = useCallback(async (
    notebookId: string,
    notebookName: string,
    externalConfig?: ExternalConfigPayload,
  ) => {
    const isExternal = externalConfig !== undefined;
    setSubmitting(true);
    setExternalError(null);
    const toastId = toast.loading('Importing model from notebook…', {
      description: `Reading the adapter and registering a new version of ${modelName}.`,
    });

    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/import-from-notebook`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(isExternal ? { notebookId, externalConfig } : { notebookId }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({} as Record<string, unknown>));
        const errCode = typeof body?.error === 'string' ? body.error : '';

        // External operator-config error → fixable in place. Keep the
        // panel mounted (values + token intact) and surface inline.
        if (isExternal && res.status === 400
          && (errCode === 'invalid_external_config' || errCode === 'unsafe_external_url')) {
          toast.dismiss(toastId);
          setExternalError(friendlyConfigError(errCode, typeof body.message === 'string' ? body.message : ''));
          setSubmitting(false);
          return;
        }

        // Contract violation on an external adapter — the fix lives in the
        // notebook (edit + re-scan), so Retry would fail identically. Show
        // inline; the panel's Back is the real recovery.
        if (isExternal && errCode === 'adapter_contract') {
          toast.dismiss(toastId);
          const code = typeof body.code === 'string' ? body.code : 'CONTRACT_ERROR';
          const detail = typeof body.message === 'string' ? body.message : 'contract violation';
          setExternalError(`Adapter contract (${code}): ${detail}. Fix the adapter in the notebook, then go Back and re-pick.`);
          setSubmitting(false);
          return;
        }

        // Upload: the fitted model isn't saved to disk yet → recovery panel.
        if (!isExternal && res.status === 404 && errCode === 'model_file_missing') {
          toast.dismiss(toastId);
          const expected = body.expected as { modelFileName?: string; adapterClass?: string } | undefined;
          setPhase({
            kind: 'model-missing',
            notebookId,
            notebookName,
            modelFileName: expected?.modelFileName ?? 'model.pkl',
            adapterClass: expected?.adapterClass ?? 'YourAdapter',
          });
          setSubmitting(false);
          return;
        }

        // Everything else toasts. Phase is unchanged, so an external panel
        // stays mounted (values intact) for a retry on transient failures.
        const message = typeof body.message === 'string' ? body.message
          : errCode ? errCode
          : `Import failed (${res.status})`;
        throw new Error(message);
      }

      const data = await res.json() as { version: { version: number; status?: string } };
      qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
      const vnum = data.version.version;
      toast.success(`Imported v${vnum}`, {
        id: toastId,
        description: `New version of ${modelName} is ${data.version.status ?? 'ready'} in Studio.`,
        duration: 6000,
        ...(onNavigateToLiveDeployment ? {
          action: { label: `Deploy v${vnum} →`, onClick: () => onNavigateToLiveDeployment() },
        } : {}),
      });
      onClose();
    } catch (err) {
      toast.error('Import failed', {
        id: toastId,
        description: err instanceof Error ? err.message : String(err),
        duration: 8000,
      });
      setSubmitting(false);
    }
  }, [modelName, modelNameOrId, qc, onClose, onNavigateToLiveDeployment]);

  const handlePicked = useCallback(async (items: BrowsedItem[]) => {
    const picked = items[0];
    if (!picked || pickBusy.current) return;
    pickBusy.current = true;
    try {
      const notebookName = picked.displayName ?? picked.name;

      let kind = picked.kind;
      let adapterClass = picked.adapterClass;
      // Stale/undefined cached kind → one synchronous re-scan (DB-first,
      // O(1) when adapter_kind is populated) so we branch deterministically.
      if (!kind) {
        try {
          const r = await fetch(`/api/ml/notebooks/${encodeURIComponent(picked.id)}/scan`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
          });
          const d = r.ok ? await r.json() : null;
          if (d?.kind === 'external' || d?.kind === 'upload') kind = d.kind;
          if (typeof d?.adapterClass === 'string') adapterClass = d.adapterClass;
        } catch {
          // Network blip → fall through to the upload default.
        }
      }

      if (kind === 'external') {
        setExternalError(null);
        setPhase({
          kind: 'external-config',
          notebookId: picked.id,
          notebookName,
          adapterClass: adapterClass ?? 'external adapter',
        });
        return;
      }
      await runImport(picked.id, notebookName);
    } finally {
      pickBusy.current = false;
    }
  }, [runImport]);

  // ── External-config state ────────────────────────────────────
  if (phase.kind === 'external-config') {
    return (
      <ExternalConfigPanel
        notebookName={phase.notebookName}
        adapterClass={phase.adapterClass}
        modelName={modelName}
        working={submitting}
        errorMessage={externalError}
        onSubmit={(cfg) => runImport(phase.notebookId, phase.notebookName, cfg)}
        onBack={() => { setExternalError(null); setPhase({ kind: 'picking' }); }}
        onCancel={onClose}
      />
    );
  }

  // ── Model-missing recovery (upload) ──────────────────────────
  if (phase.kind === 'model-missing') {
    return (
      <ModelMissingPanel
        notebookName={phase.notebookName}
        modelFileName={phase.modelFileName}
        adapterClass={phase.adapterClass}
        working={submitting}
        onRetry={() => runImport(phase.notebookId, phase.notebookName)}
        onCancel={onClose}
      />
    );
  }

  // ── Picking ──────────────────────────────────────────────────
  return (
    <FileBrowserModal
      userId={userId}
      mode="single"
      title="Pick a notebook to import from"
      confirmLabel={submitting ? 'Importing…' : 'Import'}
      disabled={submitting}
      selectableTypes={['notebook']}
      scanContent="adapter"
      onConfirm={handlePicked}
      onClose={onClose}
    />
  );
}


// ─────────────────────────────────────────────────────────────────────
// ModelMissingPanel — clear inline recovery when the user has an UPLOAD
// adapter set up but hasn't saved their trained model yet.
// ─────────────────────────────────────────────────────────────────────

function ModelMissingPanel({
  notebookName,
  modelFileName,
  adapterClass,
  working,
  onRetry,
  onCancel,
}: {
  notebookName: string;
  modelFileName: string;
  adapterClass: string;
  working: boolean;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const snippet = [
    'import joblib',
    '',
    '# Save your fitted model so Studio can import it.',
    `joblib.dump(trained_model, ${JSON.stringify(modelFileName)})`,
    `print("Saved ${modelFileName}")`,
  ].join('\n');

  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API can fail in insecure contexts; the user can
      // still copy from the visible code block.
    }
  };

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
              {renderIconByName('learning', 22, 'var(--ws-accent-amber)')}
              <h3 className={s.addVersionModalTitle}>Save your model first</h3>
            </div>
            <p className={s.addVersionModalDesc}>
              <strong>{notebookName}</strong> has the <code>{adapterClass}</code> adapter
              ready, but the fitted model isn&apos;t saved to disk yet. Studio reads
              <code> {modelFileName}</code> from the notebook server — once it exists,
              the import lands as a new version.
            </p>
            <p className={s.addVersionModalDesc} style={{ marginTop: 8 }}>
              Run the snippet on the right in your notebook, then come back and
              click <strong>Retry import</strong>.
            </p>
            <p className={s.addVersionModalDesc} style={{ marginTop: 8, fontSize: 12 }}>
              Wrapping a hosted endpoint instead? Re-create the adapter as an
              <strong> External API</strong> in the notebook ML panel — external
              adapters import without a saved model.
            </p>
          </div>

          {/* Right column — snippet + actions */}
          <div className={s.addVersionModalRight}>
            <div className={s.nbImportSelected}>
              <div className={s.nbImportSnippetLabel} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Run this in your notebook</span>
                <button
                  type="button"
                  className={s.nbImportChangeBtn}
                  onClick={handleCopy}
                  disabled={working}
                >
                  {copied ? '✓ Copied' : 'Copy'}
                </button>
              </div>
              <pre className={s.nbImportSnippet}>
                <code>{snippet}</code>
              </pre>
              <p className={s.addVersionModalDesc} style={{ marginTop: 12, fontSize: 12 }}>
                Replace <code>trained_model</code> with whichever variable holds
                your fitted model.
              </p>
            </div>
          </div>
        </div>

        <div className={s.reviewModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onCancel}
            disabled={working}
          >
            Cancel
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={onRetry}
            disabled={working}
          >
            {working ? 'Retrying…' : 'Retry import'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
