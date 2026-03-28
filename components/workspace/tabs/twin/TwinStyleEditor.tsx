// components/workspace/tabs/twin/TwinStyleEditor.tsx
// Style editor popup — uses BP icon catalog + Model Manager color palette
'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import type { NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import styles from './twin.module.css';
import { renderIconByName, BP } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ── Color palette (from Model Manager IconColorPicker) ──

const COLOR_PALETTE = [
  '#2d72d2', '#1d4ed8', '#0891b2', '#059669', '#15803d',
  '#6d28d9', '#7c3aed', '#be185d', '#e11d48', '#dc2626',
  '#ea580c', '#d97706', '#ca8a04', '#92400e', '#78716c', '#52525b',
  // Pastel row for lighter nodes
  '#f0d080', '#e8a868', '#f0a0a8', '#f0a0d0', '#c8b0f0',
  '#8b9dc3', '#7ecce6', '#7ec8b8', '#8ecda2', '#c4d888',
];

const REL_PALETTE = [
  '#6366f1', '#3b82f6', '#06b6d4', '#14b8a6', '#22c55e',
  '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899',
  '#8b5cf6', '#64748b', '#94a3b8', '#475569',
];

const SIZE_OPTIONS = [
  { label: '0.5x', value: 15 },
  { label: '1x', value: 30 },
  { label: '1.5x', value: 45 },
  { label: '2x', value: 60 },
  { label: '3x', value: 90 },
];

const WIDTH_OPTIONS = [
  { label: 'Thin', value: 0.5 },
  { label: 'Normal', value: 1 },
  { label: 'Medium', value: 2 },
  { label: 'Thick', value: 3 },
  { label: 'Bold', value: 5 },
];

// ── BP Icon catalog (same structure as IconColorPicker) ──

interface IconCategory { name: string; icons: string[]; }

const ICON_CATALOG: IconCategory[] = [
  { name: 'data', icons: ['cube', 'database', 'th', 'th-list', 'array', 'variable', 'property', 'properties'] },
  { name: 'entities', icons: ['person', 'people', 'mugshot', 'team', 'group-objects', 'application', 'briefcase', 'office', 'shop', 'bank-account', 'id-number'] },
  { name: 'structure', icons: ['graph', 'diagram-tree', 'flow-linear', 'flow-branch', 'layout', 'layout-hierarchy', 'layers', 'link', 'merge-links', 'intersection'] },
  { name: 'analytics', icons: ['chart', 'pie-chart', 'scatter-plot', 'timeline-line-chart', 'trending-up', 'trending-down', 'pulse', 'heatmap'] },
  { name: 'status', icons: ['tick-circle', 'cross-circle', 'warning-sign', 'info-sign', 'flag', 'star', 'heart', 'lock', 'eye-on', 'high-priority'] },
  { name: 'location', icons: ['map', 'map-marker', 'globe', 'globe-network', 'geolocation', 'path', 'compass', 'home'] },
  { name: 'tech', icons: ['code', 'console', 'cloud', 'server', 'desktop', 'mobile-phone', 'key', 'cog', 'settings', 'wrench', 'bug'] },
  { name: 'documents', icons: ['document', 'folder-close', 'folder-open', 'clipboard', 'annotation', 'bookmark', 'book', 'label', 'tag'] },
  { name: 'communication', icons: ['envelope', 'phone', 'chat', 'comment', 'send-message', 'inbox', 'feed', 'antenna'] },
  { name: 'finance', icons: ['dollar', 'euro', 'credit-card', 'shopping-cart', 'percentage', 'calculator'] },
  { name: 'time', icons: ['time', 'calendar', 'history', 'stopwatch'] },
  { name: 'transport', icons: ['airplane', 'truck', 'cargo-ship', 'train', 'rocket'] },
];

// ── BP icon name → NVL-compatible data:image/svg+xml URI ──

function bpIconToSvgUri(iconName: string, color = 'white'): string {
  const paths = BP[iconName];
  if (!paths || paths.length === 0) return '';
  const pathsStr = paths.map(d => `<path d="${d}" fill="${color}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${pathsStr}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// ============================================================================
// NODE STYLE EDITOR
// ============================================================================

export function NodeStyleEditor({ label, currentStyle, onApply, onClose, anchorRect }: {
  label: string;
  currentStyle: NodeLabelStyle;
  onApply: (style: Partial<NodeLabelStyle>) => void;
  onClose: () => void;
  anchorRect: DOMRect | null;
}) {
  const [tab, setTab] = useState<'color' | 'size' | 'icon'>('color');
  const [iconSearch, setIconSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [onClose]);

  const filteredIcons = useMemo(() => {
    if (!iconSearch.trim()) return ICON_CATALOG;
    const q = iconSearch.toLowerCase();
    return ICON_CATALOG
      .map(cat => ({ ...cat, icons: cat.icons.filter(i => i.includes(q) || cat.name.includes(q)) }))
      .filter(cat => cat.icons.length > 0);
  }, [iconSearch]);

  // Resolve current icon name from URI
  const currentIconName = useMemo(() => {
    if (!currentStyle.icon) return '';
    for (const name of Object.keys(BP)) {
      if (currentStyle.icon === bpIconToSvgUri(name)) return name;
    }
    return '';
  }, [currentStyle.icon]);

  const popupStyle: React.CSSProperties = {
    position: 'fixed',
    right: anchorRect ? window.innerWidth - anchorRect.left + 8 : 240,
    top: anchorRect ? Math.min(anchorRect.top - 20, window.innerHeight - 420) : 100,
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.styleEditor} style={popupStyle}>
      <div className={styles.styleEditorTabs}>
        <button className={tab === 'color' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('color')}>Color</button>
        <button className={tab === 'size' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('size')}>Size</button>
        <button className={tab === 'icon' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('icon')}>Icon</button>
      </div>

      {/* Color tab */}
      {tab === 'color' && (
        <div className={styles.styleEditorBody}>
          <div className={styles.colorGrid}>
            {COLOR_PALETTE.map((c) => (
              <button key={c} className={`${styles.colorSwatch} ${currentStyle.color === c ? styles.colorSwatchActive : ''}`}
                style={{ backgroundColor: c }} onClick={() => onApply({ color: c })} />
            ))}
          </div>
        </div>
      )}

      {/* Size tab */}
      {tab === 'size' && (
        <div className={styles.styleEditorBody}>
          {SIZE_OPTIONS.map((opt) => (
            <button key={opt.value} className={`${styles.sizeOption} ${currentStyle.size === opt.value ? styles.sizeOptionActive : ''}`}
              onClick={() => onApply({ size: opt.value })}>
              <span className={styles.sizeOptionLabel}>{opt.label}</span>
              <div className={styles.sizeOptionPreview} style={{ width: opt.value * 0.6, height: opt.value * 0.6, backgroundColor: currentStyle.color }} />
            </button>
          ))}
        </div>
      )}

      {/* Icon tab — BP icon catalog with search */}
      {tab === 'icon' && (
        <div className={styles.styleEditorBody} style={{ maxHeight: 340, overflowY: 'auto' }}>
          {/* Search */}
          <input
            type="text"
            value={iconSearch}
            onChange={e => setIconSearch(e.target.value)}
            placeholder="Search icons..."
            style={{
              width: '100%', padding: '6px 10px', marginBottom: 8, borderRadius: 6,
              border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg, #fafbfc)',
              fontSize: 12, fontFamily: 'inherit', color: 'var(--ws-text, #1c2127)',
              outline: 'none',
            }}
          />

          {/* No icon option */}
          <button
            className={`${styles.iconOption} ${!currentStyle.icon ? styles.iconOptionActive : ''}`}
            onClick={() => onApply({ icon: undefined })}
            title="No icon"
            style={{ width: '100%', marginBottom: 8, justifyContent: 'center' }}
          >
            <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>No icon</span>
          </button>

          {/* Categorized icon grid */}
          {filteredIcons.map(cat => (
            <div key={cat.name} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4, padding: '0 2px' }}>
                {cat.name}
              </div>
              <div className={styles.iconGrid}>
                {cat.icons.map(iconName => (
                  <button
                    key={iconName}
                    className={`${styles.iconOption} ${currentIconName === iconName ? styles.iconOptionActive : ''}`}
                    onClick={() => onApply({ icon: bpIconToSvgUri(iconName) })}
                    title={iconName}
                  >
                    {renderIconByName(iconName, 16, currentIconName === iconName ? '#2d72d2' : 'var(--ws-text-secondary, #57606a)')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// RELATIONSHIP STYLE EDITOR
// ============================================================================

export function RelStyleEditor({ relType, currentStyle, onApply, onClose, anchorRect }: {
  relType: string;
  currentStyle: RelTypeStyle;
  onApply: (style: Partial<RelTypeStyle>) => void;
  onClose: () => void;
  anchorRect: DOMRect | null;
}) {
  const [tab, setTab] = useState<'color' | 'size'>('color');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [onClose]);

  const popupStyle: React.CSSProperties = {
    position: 'fixed',
    right: anchorRect ? window.innerWidth - anchorRect.left + 8 : 240,
    top: anchorRect ? Math.min(anchorRect.top - 20, window.innerHeight - 300) : 100,
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.styleEditor} style={popupStyle}>
      <div className={styles.styleEditorTabs}>
        <button className={tab === 'color' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('color')}>Color</button>
        <button className={tab === 'size' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('size')}>Size</button>
      </div>

      {tab === 'color' && (
        <div className={styles.styleEditorBody}>
          <div className={styles.colorGrid}>
            {REL_PALETTE.map((c) => (
              <button key={c} className={`${styles.colorSwatch} ${currentStyle.color === c ? styles.colorSwatchActive : ''}`}
                style={{ backgroundColor: c }} onClick={() => onApply({ color: c })} />
            ))}
          </div>
        </div>
      )}

      {tab === 'size' && (
        <div className={styles.styleEditorBody}>
          {WIDTH_OPTIONS.map((opt) => (
            <button key={opt.value} className={`${styles.sizeOption} ${currentStyle.width === opt.value ? styles.sizeOptionActive : ''}`}
              onClick={() => onApply({ width: opt.value })}>
              <span className={styles.sizeOptionLabel}>{opt.label}</span>
              <div className={styles.widthPreview}>
                <div className={styles.widthPreviewLine} style={{ height: opt.value, backgroundColor: currentStyle.color }} />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
