'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import c from './containerImages.module.css';

// ─────────────────────────────────────────────────────────────────────
// CreateModelVersionModal — opens from the "+ Create model version"
// CTA on the Container images tab. Two-step wizard skeleton:
//   1. Define model        → pick an existing version + image(s)
//   2. Model version info  → naming / description (built out later)
//
// Empty-state only: until an image is pushed there's nothing to
// configure, so Step 1 renders the "No images pushed yet" placeholder
// and Next stays disabled.
// ─────────────────────────────────────────────────────────────────────

type Step = 1 | 2;

interface Props {
  onClose: () => void;
}

export default function CreateModelVersionModal({ onClose }: Props) {
  const [step] = useState<Step>(1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleNext = useCallback(() => {
    // Disabled until an image is selected — wired with the registry pipeline.
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={c.cvOverlay}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={c.cvCard} role="dialog" aria-modal="true" aria-labelledby="cv-modal-title">

        {/* Header */}
        <div className={c.cvHeader}>
          <h2 id="cv-modal-title" className={c.cvTitle}>Create new version</h2>
          <button
            type="button"
            className={c.cvClose}
            aria-label="Close"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        {/* Body: steps sidebar + content */}
        <div className={c.cvBody}>

          <aside className={c.cvSteps}>
            <StepRow num={1} label="Define model" active={step === 1} />
            <StepRow num={2} label="Model version info" active={false} muted />
          </aside>

          <section className={c.cvContent}>
            <h3 className={c.cvContentTitle}>Model details</h3>
            <p className={c.cvContentDesc}>
              You can configure this version from scratch or select an existing
              version to start with.
            </p>

            <div className={c.cvSelect} aria-disabled="true">
              <span className={c.cvSelectPlaceholder}>Select model version...</span>
              <ChevronDown />
            </div>

            <p className={c.cvSubDesc}>Select model image(s) to configure.</p>

            <div className={c.cvEmpty}>
              <EmptyFileIcon />
              <span className={c.cvEmptyLabel}>No images pushed yet</span>
            </div>
          </section>

        </div>

        {/* Footer */}
        <div className={c.cvFooter}>
          <button
            type="button"
            className={c.cvNextBtn}
            onClick={handleNext}
            disabled
          >
            Next
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}


// ─────────────────────────────────────────────────────────────────────
// Step pill
// ─────────────────────────────────────────────────────────────────────

function StepRow({
  num,
  label,
  active,
  muted,
}: {
  num: number;
  label: string;
  active?: boolean;
  muted?: boolean;
}) {
  const cls = [
    c.cvStepRow,
    active ? c.cvStepRowActive : '',
    muted ? c.cvStepRowMuted : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls}>
      <span className={c.cvStepBadge}>{num}</span>
      <span className={c.cvStepLabel}>{label}</span>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function EmptyFileIcon() {
  return (
    <svg width="42" height="52" viewBox="0 0 42 52" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3h22l10 10v34a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M27 3v10h10" />
    </svg>
  );
}
