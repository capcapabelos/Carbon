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

// ── Camouflage pattern → circular SVG data URI ──

interface CamoPreset {
  name: string;
  colors: [string, string, string, string]; // dark, mid-dark, mid-light, light
  base: string; // fallback solid color for the node
}

const CAMO_PRESETS: CamoPreset[] = [
  { name: 'Navy',    colors: ['#0d2147', '#1e3a6e', '#4a7ab5', '#8bb8e0'], base: '#0d2147' },
  { name: 'Ocean',   colors: ['#0c2d48', '#145374', '#2e86ab', '#7ec8e3'], base: '#0c2d48' },
  { name: 'Arctic',  colors: ['#142840', '#2b4570', '#4682b4', '#87ceeb'], base: '#142840' },
  { name: 'Forest',  colors: ['#1a2e1a', '#2d5a27', '#4a8c3f', '#7ab86e'], base: '#1a2e1a' },
  { name: 'Desert',  colors: ['#3d2e1a', '#5c4a32', '#8b7355', '#c4a776'], base: '#3d2e1a' },
  { name: 'Shadow',  colors: ['#12121e', '#1a1a2e', '#2d2d44', '#4a4a6a'], base: '#12121e' },
];

function generateCamoSvg(colors: [string, string, string, string]): string {
  const [c1, c2, c3, c4] = colors;
  // High-res organic camo blobs in 256×256 circle — sharp edges, no blur
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" shape-rendering="crispEdges">
<defs><clipPath id="c"><circle cx="128" cy="128" r="128"/></clipPath></defs>
<g clip-path="url(#c)">
<rect width="256" height="256" fill="${c2}"/>
<path d="M32 20c24-12 48 8 64 32s40 16 64 0 56 12 64 40-8 56-32 64-48-4-72-24-32 12-56 32-56-4-56-40 0-48 24-64z" fill="${c1}"/>
<path d="M160 8c20 8 32 32 24 56s8 40 32 48 16 40-8 56-40 8-56-8-8-40-24-56 8-32 0-56 12-48 32-40z" fill="${c3}"/>
<path d="M20 120c16-20 48-16 64 0s40 8 48-16 32-8 40 16 0 48-16 64-40 16-64 8-32-24-48-40 16-48 32-56z" fill="${c1}"/>
<path d="M80 72c12-8 32 0 40 16s24 12 40 4 32 16 24 32-16 24-32 20-24-16-40-24-16 8-32 16-24-12-16-32 4-24 16-32z" fill="${c4}"/>
<path d="M180 140c16 8 20 32 8 48s4 32 20 40-4 24-20 20-24-16-32-32-4-32 8-48 0-36 16-28z" fill="${c3}"/>
<path d="M8 192c20-8 40 4 48 24s32 16 48 8 32 12 24 32-24 24-48 16-32-16-48-32-16-24-24-48z" fill="${c4}"/>
<path d="M112 168c12-12 32-4 40 12s24 8 32-8 24 4 20 20-12 28-28 28-24-8-32-20-8-20 0-32z" fill="${c1}"/>
<path d="M200 48c12 4 20 20 12 32s0 24 12 28 8 20-4 24-20 0-24-12-4-24 0-36 0-20 4-36z" fill="${c2}"/>
<path d="M48 40c8-4 20 4 24 16s16 8 24-2 20 6 16 18-8 20-20 18-16-6-24-16-8 6-18 12-16-6-10-20 2-18 8-26z" fill="${c3}"/>
<path d="M140 100c10-6 24 2 28 14s18 10 28 2 22 10 16 24-12 18-24 14-18-10-28-18-10 8-22 14-18-8-12-22 4-18 14-28z" fill="${c4}"/>
<path d="M60 140c14-6 28 6 32 22s20 14 34 6 26 10 20 28-16 22-32 18-22-10-32-24-10 10-24 18-22-8-16-26 6-24 18-42z" fill="${c2}"/>
<path d="M170 200c10 4 14 18 8 28s2 18 12 22-2 14-12 12-14-8-18-18-2-18 4-28 0-20 6-16z" fill="${c1}"/>
<path d="M4 80c10-8 26-4 32 8s18 10 28 4 22 6 18 18-6 20-18 20-18-2-26-12-8 8-18 14-18-4-18-16 0-20 2-36z" fill="${c4}"/>
<path d="M220 110c8 6 10 20 4 30s4 16 14 18-2 14-12 14-14-4-18-14-2-16 2-24 2-16 10-24z" fill="${c3}"/>
<path d="M96 8c10-2 22 6 24 18s14 10 24 6 18 8 14 20-10 16-22 14-16-6-24-14-6 8-16 14-16-4-14-16 4-14 14-42z" fill="${c1}"/>
</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Pre-generate camo SVG URIs (memoized at module level)
const CAMO_SVGS = new Map<string, string>();
for (const p of CAMO_PRESETS) {
  CAMO_SVGS.set(p.name, generateCamoSvg(p.colors));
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
              <button key={c} className={`${styles.colorSwatch} ${currentStyle.color === c && !currentStyle.icon?.includes('clipPath') ? styles.colorSwatchActive : ''}`}
                style={{ backgroundColor: c }} onClick={() => onApply({ color: c, icon: undefined, pattern: false })} />
            ))}
          </div>
          {/* Camo patterns */}
          <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--ws-border, rgba(49,50,68,0.5))' }}>
            <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ws-text-tertiary, #6c7086)', marginBottom: 6 }}>
              Camouflage
            </div>
            <div className={styles.colorGrid}>
              {CAMO_PRESETS.map((p) => {
                const isActive = currentStyle.color === p.base && currentStyle.pattern === true;
                return (
                  <button
                    key={p.name}
                    className={`${styles.colorSwatch} ${isActive ? styles.colorSwatchActive : ''}`}
                    style={{
                      backgroundImage: `url("${CAMO_SVGS.get(p.name)}")`,
                      backgroundSize: 'cover',
                      backgroundColor: p.base,
                    }}
                    onClick={() => onApply({ color: p.base, icon: CAMO_SVGS.get(p.name), pattern: true })}
                    title={p.name}
                  />
                );
              })}
            </div>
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
            onClick={() => onApply({ icon: undefined, pattern: false })}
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
                    onClick={() => onApply({ icon: bpIconToSvgUri(iconName), pattern: false })}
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
