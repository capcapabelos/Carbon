// components/workspace/tabs/objectexplorer/AddChartModal.tsx
// ═══════════════════════════════════════════════════════════════════
// "Select a property to add a chart" — the property picker that opens
// from the Explore canvas's New chart placeholder. A modal shell around
// the shared PropertyPicker (which is also reused inline in the
// exploration header's property search).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Search, X, HelpCircle } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { EASE, type Tokens } from './tokens';
import PropertyPicker, { type PropertyPickerHandle, type Prop, type TypeRef } from './PropertyPicker';

export type { TypeRef, Prop } from './PropertyPicker';

export interface AddChartModalProps {
  t: Tokens;
  darkMode: boolean;
  objectTypeId: string;
  name: string;
  icon: string;
  color: string;
  links: any[];
  onClose: () => void;
  onSelectProperty: (type: TypeRef, prop: Prop) => void;
}

export default function AddChartModal({
  t, darkMode, objectTypeId, name, icon, color, links, onClose, onSelectProperty,
}: AddChartModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<PropertyPickerHandle>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { onClose(); return; }
    pickerRef.current?.handleKeyDown(e);
  };

  return (
    <div onMouseDown={onClose} style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(17,20,24,0.45)', backdropFilter: 'blur(1.5px)',
    }}>
      <div onMouseDown={e => e.stopPropagation()} onKeyDown={onKeyDown} style={{
        width: 'min(1120px, 94vw)', height: 'min(460px, 82vh)', display: 'flex', flexDirection: 'column',
        borderRadius: 4, overflow: 'hidden', background: t.surface, color: t.text,
        border: `1px solid ${t.border}`,
        boxShadow: darkMode ? '0 24px 70px rgba(0,0,0,0.55)' : '0 24px 70px rgba(17,20,24,0.22)',
      }}>
        {/* ── Header ── */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10, padding: '13px 16px',
          background: t.surfaceAlt, borderBottom: `1px solid ${t.border}`,
        }}>
          <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName('grouped-bar-chart', 17, t.textMuted)}</span>
          <span style={{ flex: 1, fontSize: 14, fontWeight: 650, letterSpacing: '-0.01em' }}>Select a property to add a chart</span>
          <IconBtn t={t} label="Close" onClick={onClose}><X size={16} /></IconBtn>
        </div>

        {/* ── Search ── */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.borderSoft}` }}>
          <div style={{
            flex: 1, display: 'flex', alignItems: 'center', gap: 9, height: 36, padding: '0 12px',
            borderRadius: 4, background: t.surfaceAlt, border: `1px solid ${t.border}`,
          }}>
            <Search size={15} style={{ color: t.textFaint, flexShrink: 0 }} />
            <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search properties…" spellCheck={false}
              style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 13, color: t.text, fontFamily: 'inherit' }} />
          </div>
          <IconBtn t={t} label="Help"><HelpCircle size={17} /></IconBtn>
        </div>

        {/* ── Body ── */}
        <PropertyPicker
          ref={pickerRef}
          t={t} objectTypeId={objectTypeId} name={name} icon={icon} color={color} links={links}
          query={query} onSelect={onSelectProperty}
        />
      </div>
    </div>
  );
}

// ============================================================================
// PIECES
// ============================================================================

function IconBtn({ t, onClick, label, children }: {
  t: Tokens; onClick?: () => void; label: string; children: React.ReactNode;
}) {
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} aria-label={label} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, flexShrink: 0,
      borderRadius: 5, border: 'none', background: h ? t.hover : 'transparent', cursor: 'pointer', color: t.textMuted,
      transition: `background 0.12s ${EASE}`,
    }}>{children}</button>
  );
}
