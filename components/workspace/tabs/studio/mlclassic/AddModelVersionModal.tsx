'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// AddModelVersionModal — opens from the "Add model version" CTA on the
// model detail page. The menu is strictly IMPORT-scoped: the user has
// an already-trained model somewhere and wants to bring it into Node
// as a new version. Training a fresh model lives in the wizard flow
// reached from the parent's "Train this configuration" path, NOT here.
//
// Two sources, two hosting models:
//   • notebook  — load the fitted model in a workspace notebook and
//                 register it as a version. The SDK auto-detects
//                 framework type (sklearn / XGBoost / PyTorch) and
//                 wraps it in the built-in adapter. NODE HOSTS THE
//                 ARTIFACT (joblib bytes stored in our bucket).
//   • container — point Node at the predict endpoint of a container
//                 the user already runs on their own infra (AWS,
//                 Railway, Modal, their laptop with a tunnel — wherever).
//                 THE USER RETAINS OWNERSHIP of the container; Node
//                 only proxies + orchestrates the registry / aliases /
//                 deployment-state side of things.
//
// The hosting boundary is the headline of the option cards on purpose —
// enterprise buyers want to know who owns the data plane up front.
//
// Cancel closes; Next hands the chosen source up to the parent, which
// opens NotebookImportModal (notebook) or routes into the container-
// endpoint flow (container).
// ─────────────────────────────────────────────────────────────────────

export type ModelVersionSource = 'notebook' | 'container';

function NotebookIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z" />
      <path d="M8 4v16" />
      <path d="M12 9h4M12 13h4M12 17h2" />
    </svg>
  );
}

function ContainerEndpointIcon() {
  // Link / chain glyph — emphasises "connect" (point at something the
  // user already runs), distinct from the old shipping-container box
  // which connoted "we host the image". The two-link motif mirrors
  // common "external connection" icons across enterprise consoles
  // (Snowflake, Databricks).
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}

const OPTIONS: Array<{
  id: ModelVersionSource;
  title: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'notebook',
    title: 'Import from a notebook',
    description: 'Pick a workspace notebook with a fitted model and import it as a new version. Works with scikit-learn, XGBoost, PyTorch, or a custom BaseAdapter subclass. Node hosts the artifact.',
    icon: <NotebookIcon />,
  },
  {
    id: 'container',
    title: 'Connect a containerized model',
    description: 'Point Node at the predict endpoint of a container you already host (your AWS, Railway, Modal, or any HTTPS endpoint). You retain ownership of the container; Node orchestrates everything else.',
    icon: <ContainerEndpointIcon />,
  },
];

interface Props {
  saving?: boolean;
  initialSource?: ModelVersionSource;
  onConfirm: (source: ModelVersionSource) => void;
  onCancel: () => void;
}

export default function AddModelVersionModal({
  saving,
  initialSource = 'notebook',
  onConfirm,
  onCancel,
}: Props) {
  const [selected, setSelected] = useState<ModelVersionSource>(initialSource);

  const handleNext = useCallback(() => {
    if (saving) return;
    onConfirm(selected);
  }, [saving, selected, onConfirm]);

  // Esc closes the modal (matches the rest of our modal patterns).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onCancel(); }}
    >
      <div className={s.addVersionModalCard} role="dialog" aria-modal="true" aria-labelledby="add-version-modal-title">

        {/* Body — two columns: descriptive left, options right */}
        <div className={s.addVersionModalBody}>

          {/* Left: model concept explainer */}
          <div className={s.addVersionModalLeft}>
            <div className={s.addVersionModalIdentity}>
              {renderIconByName('learning', 22, 'var(--ws-accent-info)')}
              <h3 id="add-version-modal-title" className={s.addVersionModalTitle}>New Node model version</h3>
            </div>
            <p className={s.addVersionModalDesc}>
              Bring an existing trained model into Node as a new version. To train a fresh model from this configuration, close this dialog and use the wizard from the model detail page.
            </p>
            <a
              className={s.addVersionModalLink}
              href="#"
              onClick={(e) => e.preventDefault()}
            >
              What is a Node model?
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 3 }}>
                <path d="M3 13L13 3M7 3h6v6" />
              </svg>
            </a>
          </div>

          {/* Right: option cards */}
          <div className={s.addVersionModalRight}>
            {OPTIONS.map((opt) => {
              const isActive = selected === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`${s.addVersionModalOption} ${isActive ? s.addVersionModalOptionActive : ''}`}
                  onClick={() => setSelected(opt.id)}
                >
                  <span className={s.addVersionModalOptionIcon}>{opt.icon}</span>
                  <div className={s.addVersionModalOptionText}>
                    <span className={s.addVersionModalOptionTitle}>{opt.title}</span>
                    <span className={s.addVersionModalOptionDesc}>{opt.description}</span>
                    <a
                      className={s.addVersionModalOptionLink}
                      href="#"
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    >
                      Learn more
                    </a>
                  </div>
                </button>
              );
            })}
          </div>

        </div>

        {/* Footer */}
        <div className={s.reviewModalFooter}>
          <button
            type="button"
            className={s.reviewModalCancelBtn}
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={s.reviewModalConfirmBtn}
            onClick={handleNext}
            disabled={saving}
          >
            Next
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}
