'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import s from './dropConfirm.module.css';

interface DropConfirmDialogProps {
  datasetName: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function DropConfirmDialog({ datasetName, onConfirm, onCancel }: DropConfirmDialogProps) {
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onCancel]);

  const handleDrop = () => {
    setDropping(true);
    onConfirm();
  };

  return createPortal(
    <div className={s.overlay} onClick={e => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className={s.dialog}>
        {/* Warning banner */}
        <div className={s.warningBanner}>
          <svg className={s.warningIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span className={s.warningText}>Destructive action</span>
        </div>

        {/* Header */}
        <div className={s.header}>
          You are about to <span className={s.headerBold}>permanently</span> drop this dataset and all its rows. References from object types, dashboards, or other modules will lose their data source.
        </div>

        {/* SQL preview */}
        <div className={s.sqlPreview}>
          <div className={s.sqlDot} />
          <span className={s.sqlText}>
            <span className={s.sqlKeyword}>DROP DATASET</span>{' '}
            <span className={s.sqlEntity}>&quot;public&quot;.&quot;{datasetName}&quot;</span>
          </span>
        </div>

        {/* Footer */}
        <div className={s.footer}>
          <button className={s.cancelBtn} onClick={onCancel} disabled={dropping}>Cancel</button>
          <button className={s.dropBtn} onClick={handleDrop} disabled={dropping}>
            {dropping ? 'Dropping…' : 'Drop dataset'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
