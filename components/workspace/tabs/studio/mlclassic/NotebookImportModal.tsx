'use client';

// ─────────────────────────────────────────────────────────────────────
// NotebookImportModal — server-side headless import orchestrator.
//
// Two visual states:
//
//   • 'picking'       — render the FileBrowserModal. User picks a
//                       notebook (gated to those with a registered
//                       adapter). On confirm we fire the import POST.
//
//   • 'model-missing' — when the import endpoint returns 404 because
//                       the user has a registered `_adapter.py` but
//                       hasn't saved their fitted model to the sibling
//                       `_model.pkl` file. We surface a clear inline
//                       panel with the exact snippet to run + a retry
//                       button — cleaner than a blink-and-miss toast
//                       error for the most common first-time mistake.
//
// All other outcomes (success, other errors) stay on toast.
// ─────────────────────────────────────────────────────────────────────

import React, { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import FileBrowserModal, {
  type BrowsedItem,
} from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { keys } from '@/lib/query/keys';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import s from './mlModelWizard.module.css';


interface Props {
  userId: string;
  modelName: string;
  modelNameOrId: string;
  onClose: () => void;
}


interface ModelMissingError {
  notebookId: string;
  notebookName: string;
  modelFileName: string;
  adapterClass: string;
}


export default function NotebookImportModal({
  modelName, modelNameOrId, userId, onClose,
}: Props) {
  const qc = useQueryClient();
  const [working, setWorking] = useState(false);
  const [modelMissing, setModelMissing] = useState<ModelMissingError | null>(null);

  // Fire the import POST. Pulled out as its own function so the
  // model-missing panel can re-invoke it on "Retry".
  const runImport = useCallback(async (notebookId: string, notebookName: string) => {
    setWorking(true);
    const toastId = toast.loading('Importing model from notebook…', {
      description: `Reading adapter + model and registering as a new version of ${modelName}.`,
    });

    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/import-from-notebook`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notebookId }),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({} as Record<string, unknown>));

        // Model-missing is the most common first-time mistake — kick
        // the user to a dedicated panel that walks them through it.
        if (res.status === 404 && body?.error === 'model_file_missing') {
          toast.dismiss(toastId);
          const expected = body.expected as { modelFileName?: string; adapterClass?: string } | undefined;
          setModelMissing({
            notebookId,
            notebookName,
            modelFileName: expected?.modelFileName ?? 'model.pkl',
            adapterClass: expected?.adapterClass ?? 'YourAdapter',
          });
          setWorking(false);
          return;
        }

        const message = typeof body.message === 'string' ? body.message
          : typeof body.error === 'string' ? body.error
          : `Import failed (${res.status})`;
        throw new Error(message);
      }

      const data = await res.json() as { version: { version: number } };
      qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
      toast.success(`Imported v${data.version.version}`, {
        id: toastId,
        description: `New version of ${modelName} is ready in Studio.`,
        duration: 5000,
      });
      onClose();
    } catch (err) {
      toast.error('Import failed', {
        id: toastId,
        description: err instanceof Error ? err.message : String(err),
        duration: 8000,
      });
      setWorking(false);
    }
  }, [modelName, modelNameOrId, qc, onClose]);

  const handlePicked = useCallback(async (items: BrowsedItem[]) => {
    const picked = items[0];
    if (!picked) return;
    await runImport(picked.id, picked.displayName ?? picked.name);
  }, [runImport]);

  // ── Model-missing recovery panel ─────────────────────────────
  if (modelMissing) {
    return (
      <ModelMissingPanel
        notebookName={modelMissing.notebookName}
        modelFileName={modelMissing.modelFileName}
        adapterClass={modelMissing.adapterClass}
        working={working}
        onRetry={() => runImport(modelMissing.notebookId, modelMissing.notebookName)}
        onCancel={onClose}
      />
    );
  }

  return (
    <FileBrowserModal
      userId={userId}
      mode="single"
      title="Pick a notebook to import from"
      confirmLabel={working ? 'Importing…' : 'Import'}
      selectableTypes={['notebook']}
      scanContent="adapter"
      onConfirm={handlePicked}
      onClose={onClose}
    />
  );
}


// ─────────────────────────────────────────────────────────────────────
// ModelMissingPanel — clear inline recovery when the user has an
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
