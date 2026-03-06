// components/workspace/tabs/twin/TwinStyleEditor.tsx
// ═══════════════════════════════════════════════════════════════════
// Neo4j Explore-style style editor popup
// Opens when clicking a category dot in the sidebar
// Tabs: Color | Size | Icon (for nodes) — Color | Size (for rels)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect } from 'react';
import type { NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import styles from './twin.module.css';

// ── Preset palettes ──

const NODE_PALETTE = [
  '#f0d080', '#e8a868', '#f0a0a8', '#f0a0d0', '#e8a8f0',
  '#c8b0f0', '#b8a9e8', '#8b9dc3', '#7ecce6', '#7ec8b8',
  '#8ecda2', '#c4d888', '#f0c987', '#e0c878', '#b0bec5',
  '#a0a8b0', '#90989e',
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

// ── SVG Icon factory — creates data:image/svg+xml URIs for NVL ──

function svgIcon(pathD: string, vb = '0 0 24 24'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${pathD}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const ICONS: { key: string; label: string; uri: string; preview: string }[] = [
  { key: '', label: 'No icon', uri: '', preview: '✕' },
  { key: 'person', label: 'Person', uri: svgIcon('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0112 0v1"/>'), preview: '👤' },
  { key: 'group', label: 'Group', uri: svgIcon('<circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="8" r="2.5"/><path d="M2 21v-1a5 5 0 0110 0v1"/><path d="M14 21v-1a4 4 0 014-4"/>'), preview: '👥' },
  { key: 'home', label: 'Home', uri: svgIcon('<path d="M3 12l9-8 9 8"/><path d="M5 10v9a1 1 0 001 1h4v-5h4v5h4a1 1 0 001-1v-9"/>'), preview: '🏠' },
  { key: 'building', label: 'Building', uri: svgIcon('<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>'), preview: '🏢' },
  { key: 'location', label: 'Location', uri: svgIcon('<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5"/>'), preview: '📍' },
  { key: 'database', label: 'Database', uri: svgIcon('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>'), preview: '🗄' },
  { key: 'folder', label: 'Folder', uri: svgIcon('<path d="M3 6a1 1 0 011-1h5l2 2h8a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V6z"/>'), preview: '📁' },
  { key: 'document', label: 'Document', uri: svgIcon('<path d="M14 2H6a1 1 0 00-1 1v18a1 1 0 001 1h12a1 1 0 001-1V7l-5-5z"/><path d="M14 2v5h5"/><path d="M9 13h6M9 17h4"/>'), preview: '📄' },
  { key: 'chart', label: 'Chart', uri: svgIcon('<rect x="3" y="12" width="4" height="8" rx="0.5"/><rect x="10" y="8" width="4" height="12" rx="0.5"/><rect x="17" y="4" width="4" height="16" rx="0.5"/>'), preview: '📊' },
  { key: 'link', label: 'Link', uri: svgIcon('<path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/>'), preview: '🔗' },
  { key: 'settings', label: 'Settings', uri: svgIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/>'), preview: '⚙' },
  { key: 'cloud', label: 'Cloud', uri: svgIcon('<path d="M18 10h-1.26A8 8 0 109 20h9a5 5 0 000-10z"/>'), preview: '☁' },
  { key: 'wifi', label: 'Wifi', uri: svgIcon('<path d="M5 12.55a11 11 0 0114.08 0M1.42 9a16 16 0 0121.16 0M8.53 16.11a6 6 0 016.95 0"/><circle cx="12" cy="20" r="1" fill="white"/>'), preview: '📶' },
  { key: 'alert', label: 'Alert', uri: svgIcon('<path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><path d="M12 9v4M12 17h.01"/>'), preview: '⚠' },
  { key: 'check', label: 'Check', uri: svgIcon('<circle cx="12" cy="12" r="10"/><path d="M9 12l2 2 4-4"/>'), preview: '✓' },
  { key: 'mail', label: 'Mail', uri: svgIcon('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 4l-10 8L2 4"/>'), preview: '✉' },
  { key: 'dollar', label: 'Dollar', uri: svgIcon('<path d="M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/>'), preview: '$' },
  { key: 'lab', label: 'Lab', uri: svgIcon('<path d="M9 3h6M10 3v7.4L4 20h16l-6-9.6V3"/><circle cx="13" cy="16" r="1" fill="white"/><circle cx="10" cy="18" r="0.7" fill="white"/>'), preview: '🧪' },
  { key: 'bug', label: 'Bug', uri: svgIcon('<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M6 10H2M22 10h-4M6 18H2M22 18h-4M8 2l2 4M16 2l-2 4"/>'), preview: '🐛' },
  { key: 'calendar', label: 'Calendar', uri: svgIcon('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>'), preview: '📅' },
  { key: 'globe', label: 'Globe', uri: svgIcon('<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 014 10 15 15 0 01-4 10 15 15 0 01-4-10A15 15 0 0112 2z"/>'), preview: '🌐' },
  { key: 'star', label: 'Star', uri: svgIcon('<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>'), preview: '⭐' },
  { key: 'zap', label: 'Zap', uri: svgIcon('<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>'), preview: '⚡' },
];

const ICON_GRID = ICONS;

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
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [onClose]);

  // Position to the left of the sidebar
  const popupStyle: React.CSSProperties = {
    position: 'fixed',
    right: anchorRect ? window.innerWidth - anchorRect.left + 8 : 240,
    top: anchorRect ? Math.min(anchorRect.top - 20, window.innerHeight - 380) : 100,
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.styleEditor} style={popupStyle}>
      {/* Tabs */}
      <div className={styles.styleEditorTabs}>
        <button className={tab === 'color' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('color')}>Color</button>
        <button className={tab === 'size' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('size')}>Size</button>
        <button className={tab === 'icon' ? styles.styleEditorTabActive : styles.styleEditorTab} onClick={() => setTab('icon')}>Icon</button>
      </div>

      {/* Color tab */}
      {tab === 'color' && (
        <div className={styles.styleEditorBody}>
          <div className={styles.colorGrid}>
            {NODE_PALETTE.map((c) => (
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

      {/* Icon tab */}
      {tab === 'icon' && (
        <div className={styles.styleEditorBody}>
          <div className={styles.iconGrid}>
            {ICON_GRID.map((item) => (
              <button key={item.key || '__none'}
                className={`${styles.iconOption} ${currentStyle.icon === item.uri ? styles.iconOptionActive : ''}`}
                onClick={() => onApply({ icon: item.uri || undefined })}
                title={item.label}>
                <span className={styles.iconChar}>{item.preview}</span>
              </button>
            ))}
          </div>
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