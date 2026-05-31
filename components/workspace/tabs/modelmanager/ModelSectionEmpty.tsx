// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/ModelSectionEmpty.tsx
// Generic empty-state list section for the Model Manager. Renders the
// standard toolbar + column header + centered "could not find" empty
// body. Used by Shared properties, Properties and Functions until those
// sections get real data backing them.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import s from './modelsection.module.css';
import { renderIconByName } from './objecttype/IconColorPicker';

interface Props {
  title: string;
  newLabel: string;
  emptyText: string;
  count?: number;
  onNew?: () => void;
}

export default function ModelSectionEmpty({ title, newLabel, emptyText, count = 0, onNew }: Props) {
  return (
    <div className={s.container}>
      {/* ── Toolbar ── */}
      <div className={s.toolbar}>
        <div className={s.toolbarLeft}>
          <input type="checkbox" className={s.checkAll} />
          <span className={s.title}>{title}</span>
          <span className={s.count}>{count}</span>
        </div>

        <div className={s.toolbarRight}>
          <button className={s.newBtn} onClick={onNew}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
            </svg>
            {newLabel}
          </button>

          <button className={s.iconBtn} title="Search">
            {renderIconByName('search', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>

          <button className={s.iconBtn} title="Filter">
            {renderIconByName('filter', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>
        </div>
      </div>

      {/* ── Column header ── */}
      <div className={s.colHeader}>
        <span className={s.colName}>Name</span>
        <span className={s.colVisibility}>Visibility</span>
        <span className={s.colGear}>{renderIconByName('settings', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
      </div>

      {/* ── Empty body ── */}
      <div className={s.body}>
        <div className={s.empty}>
          <span className={s.emptyIcon}>{renderIconByName('search', 56, 'var(--ws-text-quaternary, #c4ccd4)')}</span>
          <span className={s.emptyText}>{emptyText}</span>
        </div>
      </div>
    </div>
  );
}
