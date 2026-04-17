// ═══════════════════════════════════════════════════════════════════
// ObjectTypeSelector.tsx
// Reusable OT picker used across the action-type wizard.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import s from './actionwizard.module.css';
import { renderIconByName } from '../objecttype/IconColorPicker';
import type { SelectedObjectType } from './mapping/types';

interface Props {
  value: SelectedObjectType | null;
  onChange: (ot: SelectedObjectType | null) => void;
  style?: React.CSSProperties;
}

export default function ObjectTypeSelector({ value, onChange, style }: Props) {
  const [otList, setOtList] = useState<SelectedObjectType[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch('/api/model')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        const list: SelectedObjectType[] = (data.objectTypes || []).map((ot: any) => ({
          id: ot.id,
          name: ot.name,
          color: ot.color || '#2d72d2',
          icon: ot.icon || 'cube',
          status: ot.status || 'active',
          primaryKeyColumn: ot.primary_key_column || null,
        }));
        setOtList(list);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const handleSelect = useCallback((ot: SelectedObjectType) => {
    onChange(ot);
    setOpen(false);
  }, [onChange]);

  const handleClear = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(null);
  }, [onChange]);

  return (
    <div className={s.otSelector} ref={ref} style={style}>
      <button
        type="button"
        className={[s.otBtn, open ? s.otBtnOpen : ''].join(' ')}
        onClick={() => setOpen(o => !o)}
      >
        {value ? (
          <>
            <span className={s.otBtnIcon}>{renderIconByName(value.icon, 16, value.color)}</span>
            <span className={s.otBtnName}>{value.name}</span>
            {value.status === 'draft' && (
              <span className={s.otBadge}>
                {renderIconByName('lab-test', 11, '#B86E00')}
                Experimental
              </span>
            )}
            <span className={s.otBtnClear} onClick={handleClear} title="Clear">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </span>
          </>
        ) : (
          <span className={s.otBtnPlaceholder}>Select an object type…</span>
        )}
        <span className={s.otBtnCaret}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
        </span>
      </button>

      {open && (
        <div className={s.otDropdown}>
          {loading ? (
            <div className={s.otEmpty}>Loading…</div>
          ) : otList.length === 0 ? (
            <div className={s.otEmpty}>No object types available</div>
          ) : (
            otList.map(ot => (
              <div key={ot.id} className={s.otItem} onClick={() => handleSelect(ot)}>
                <span className={s.otBtnIcon}>{renderIconByName(ot.icon, 16, ot.color)}</span>
                <span className={s.otItemName}>{ot.name}</span>
                {ot.status === 'draft' && (
                  <span className={s.otBadge}>
                    {renderIconByName('lab-test', 11, '#B86E00')}
                    Experimental
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
