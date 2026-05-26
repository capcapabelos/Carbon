'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// AddModelVersionModal — opens from the "Add model version" CTA on the
// model detail page. The menu is conceptually IMPORT: the user has a
// trained model somewhere (notebook kernel, Docker image) and wants
// to bring it into Node as a new version.
//
// Two sources today:
//   • notebook  — load the fitted model in a workspace notebook and
//                 register it as a version. The SDK auto-detects
//                 framework type (sklearn / XGBoost / PyTorch) and
//                 wraps in the built-in adapter — no user-written
//                 adapter code required for the common case.
//   • container — push a Docker image that contains the model + a
//                 predict server, then attach it as a version.
//
// Cancel closes; Next hands the chosen source up to the parent, which
// opens NotebookImportModal (notebook) or routes into the container
// 3-step guide.
// ─────────────────────────────────────────────────────────────────────

export type ModelVersionSource = 'notebook' | 'container';

function NotebookIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z" />
      <path d="M8 4v16" />
      <path d="M12 9h4M12 13h4M12 17h2" />
    </svg>
  );
}

function ContainerIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {/* Box / shipping-container outline: top + body + center divider */}
      <path d="M3 7l9-4 9 4" />
      <rect x="3" y="7" width="18" height="13" rx="1" />
      <line x1="12" y1="7" x2="12" y2="20" />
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
    description: 'Pick a workspace notebook with a fitted model and import it as a new version. Works with scikit-learn, XGBoost, PyTorch, or a custom BaseAdapter subclass.',
    icon: <NotebookIcon />,
  },
  {
    id: 'container',
    title: 'Import a containerized model',
    description: 'Push a Docker image with your model and predict server, then attach it as a new version.',
    icon: <ContainerIcon />,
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
              {renderIconByName('learning', 22, '#8B5CF6')}
              <h3 id="add-version-modal-title" className={s.addVersionModalTitle}>New Node model</h3>
            </div>
            <p className={s.addVersionModalDesc}>
              A Node model is a standard interface that can be evaluated, reviewed, and deployed into batch pipelines and interactive live environments. Choose how you want to bring your model into Node, or create your own.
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
