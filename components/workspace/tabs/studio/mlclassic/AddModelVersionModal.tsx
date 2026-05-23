'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// AddModelVersionModal — opens from the "Add model version" CTA on the
// model detail page. Lets the user choose where the next version's
// bytes come from.
//
// Two sources:
//   • upload   — user uploads a serialized artifact (.joblib/.pkl/.onnx)
//   • external — proxy an externally hosted model endpoint (Phase 4+)
//
// Cancel closes; Next hands the chosen source up to the parent.
// ─────────────────────────────────────────────────────────────────────

export type ModelVersionSource = 'external' | 'upload';

function CylinderIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5" />
      <path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6" />
    </svg>
  );
}

function PackageIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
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
    id: 'upload',
    title: 'Upload model artifact',
    description: 'Upload a serialized model file (.joblib, .pkl, .onnx)',
    icon: <PackageIcon />,
  },
  {
    id: 'external',
    title: 'Connect an externally hosted model',
    description: 'Create a Node Model to proxy an externally hosted model',
    icon: <CylinderIcon />,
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
  initialSource = 'upload',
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
