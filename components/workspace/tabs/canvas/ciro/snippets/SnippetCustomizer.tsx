// ═══════════════════════════════════════════════════════════════════
// ciro/snippets/SnippetCustomizer.tsx — Icon & Color Picker v1.0
//
// Popover for personalizing snippet appearance.
// Shows a name input, icon grid, and color palette.
//
// USAGE:
//   <SnippetCustomizer
//     name="Health check"
//     icon={null}
//     color={null}
//     position={{ x: 100, y: 200 }}
//     onSave={({ name, icon, color }) => updateItem(id, { name, icon, color })}
//     onClose={() => setCustomizing(null)}
//   />
//
// ICON SYSTEM:
//   Icons are SVG strings keyed by id. Organized in categories.
//   Snippets can have: shapes, objects, symbols, or activity icons.
//   Folders stay as folders — only snippets get this picker.
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import sx from './SnippetsExplorer.module.css';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface SnippetCustomizerProps {
  name: string;
  icon: string | null;
  color: string | null;
  position: { x: number; y: number };
  onSave: (updates: { name?: string; icon?: string | null; color?: string | null }) => void;
  onClose: () => void;
}

// ════════════════════════════════════════════════════════════════
// ICON CATALOG — SVG inline icons for snippets
//
// Each icon is a render function returning an SVG.
// Organized by semantic category so the grid is scannable.
// ════════════════════════════════════════════════════════════════

interface IconDef {
  id: string;
  label: string;
  category: string;
  render: (color: string) => React.ReactNode;
}

const ICON_CATALOG: IconDef[] = [
  // ── Documents ──
  { id: 'doc', label: 'Document', category: 'Documents', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M10 1.5H4.5A1.5 1.5 0 003 3v10a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0013 13V4.5L10 1.5z"/><path d="M10 1.5V5h3"/><path d="M6 7.5h4M6 10h2.5"/></svg> },
  { id: 'note', label: 'Note', category: 'Documents', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M5 5h6M5 8h4M5 11h2"/></svg> },
  { id: 'clipboard', label: 'Clipboard', category: 'Documents', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="3" y="3" width="10" height="11" rx="1.5"/><path d="M6 1.5h4a1 1 0 011 1V4H5V2.5a1 1 0 011-1z"/><path d="M6 7h4M6 9.5h3"/></svg> },
  { id: 'report', label: 'Report', category: 'Documents', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="2.5" y="1.5" width="11" height="13" rx="1.5"/><path d="M5 5h6M5 7.5h6M5 10h4"/><rect x="5" y="12" width="2" height="1" rx=".5" fill={c}/></svg> },

  // ── Analysis ──
  { id: 'chart', label: 'Chart', category: 'Analysis', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="2" y="9" width="2.5" height="4.5" rx=".5"/><rect x="6.75" y="5" width="2.5" height="8.5" rx=".5"/><rect x="11.5" y="2.5" width="2.5" height="11" rx=".5"/></svg> },
  { id: 'pulse', label: 'Pulse', category: 'Analysis', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round"><polyline points="1 8 4 8 6 3 8 13 10 6 12 8 15 8"/></svg> },
  { id: 'radar', label: 'Radar', category: 'Analysis', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="3"/><circle cx="8" cy="8" r="1" fill={c}/><path d="M8 2v2M8 12v2M2 8h2M12 8h2"/></svg> },
  { id: 'scope', label: 'Scope', category: 'Analysis', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="8" cy="8" r="5.5"/><path d="M8 1v3M8 12v3M1 8h3M12 8h3"/></svg> },

  // ── Process ──
  { id: 'bolt', label: 'Bolt', category: 'Process', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill={c} stroke="none"><path d="M9 1L4 9h4l-1 6 5-8H8l1-6z"/></svg> },
  { id: 'gear', label: 'Gear', category: 'Process', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="8" cy="8" r="2"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41"/></svg> },
  { id: 'workflow', label: 'Workflow', category: 'Process', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="1" y="6" width="4" height="4" rx="1"/><rect x="11" y="1" width="4" height="4" rx="1"/><rect x="11" y="11" width="4" height="4" rx="1"/><path d="M5 8h3l2-5h1M5 8h3l2 5h1"/></svg> },
  { id: 'refresh', label: 'Cycle', category: 'Process', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round"><path d="M2.5 8a5.5 5.5 0 019.5-3.5M13.5 8a5.5 5.5 0 01-9.5 3.5"/><path d="M12 1v4h-4M4 15v-4h4"/></svg> },

  // ── Data ──
  { id: 'database', label: 'Database', category: 'Data', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><ellipse cx="8" cy="4" rx="5.5" ry="2.5"/><path d="M2.5 4v8c0 1.38 2.46 2.5 5.5 2.5s5.5-1.12 5.5-2.5V4"/><path d="M2.5 8c0 1.38 2.46 2.5 5.5 2.5s5.5-1.12 5.5-2.5"/></svg> },
  { id: 'cube', label: 'Cube', category: 'Data', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M8 1.5l5.5 3v7L8 14.5 2.5 11.5v-7L8 1.5z"/><path d="M2.5 4.5L8 7.5l5.5-3"/><path d="M8 14.5V7.5"/></svg> },
  { id: 'grid', label: 'Grid', category: 'Data', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M2 6h12M2 10h12M6 2v12M10 2v12"/></svg> },
  { id: 'graph', label: 'Graph', category: 'Data', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="4" cy="8" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="12" cy="12" r="2"/><path d="M6 7l4-2M6 9l4 2"/></svg> },

  // ── Communication ──
  { id: 'chat', label: 'Chat', category: 'Comms', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M2 3.5A1.5 1.5 0 013.5 2h9A1.5 1.5 0 0114 3.5v7a1.5 1.5 0 01-1.5 1.5H6l-3 2.5V12H3.5A1.5 1.5 0 012 10.5v-7z"/><path d="M5.5 6h5M5.5 8.5h3"/></svg> },
  { id: 'mail', label: 'Mail', category: 'Comms', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><rect x="1.5" y="3" width="13" height="10" rx="1.5"/><path d="M1.5 4.5L8 9l6.5-4.5"/></svg> },
  { id: 'bell', label: 'Alert', category: 'Comms', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M4 6.5a4 4 0 018 0v3l1.5 2H2.5L4 9.5v-3z"/><path d="M6.5 13a1.5 1.5 0 003 0"/></svg> },
  { id: 'flag', label: 'Flag', category: 'Comms', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M3 14.5V2"/><path d="M3 2h9l-2 3.5 2 3.5H3" fill={c} fillOpacity=".15"/></svg> },

  // ── Shapes ──
  { id: 'circle', label: 'Circle', category: 'Shapes', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill={c} fillOpacity=".2" stroke={c} strokeWidth="1.2"><circle cx="8" cy="8" r="5.5"/></svg> },
  { id: 'diamond', label: 'Diamond', category: 'Shapes', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill={c} fillOpacity=".2" stroke={c} strokeWidth="1.2"><path d="M8 2l6 6-6 6-6-6z"/></svg> },
  { id: 'hexagon', label: 'Hexagon', category: 'Shapes', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill={c} fillOpacity=".2" stroke={c} strokeWidth="1.2"><path d="M8 1.5l5.5 3.25v6.5L8 14.5l-5.5-3.25v-6.5z"/></svg> },
  { id: 'star', label: 'Star', category: 'Shapes', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill={c} fillOpacity=".25" stroke={c} strokeWidth="1.1"><path d="M8 1.5l2 4.1 4.5.65-3.25 3.17.77 4.48L8 11.67l-4.02 2.23.77-4.48L1.5 6.25 6 5.6z"/></svg> },

  // ── Objects ──
  { id: 'flask', label: 'Flask', category: 'Objects', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M6 2h4M6 2v4l-3.5 6a1 1 0 00.87 1.5h9.26a1 1 0 00.87-1.5L10 6V2"/><path d="M4.5 10h7"/></svg> },
  { id: 'shield', label: 'Shield', category: 'Objects', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><path d="M8 1.5l5.5 2v5c0 3.5-5.5 6-5.5 6s-5.5-2.5-5.5-6v-5L8 1.5z"/></svg> },
  { id: 'key', label: 'Key', category: 'Objects', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="5.5" cy="5.5" r="3"/><path d="M8 8l5.5 5.5M11 11l2 0M11 11l0 2"/></svg> },
  { id: 'compass', label: 'Compass', category: 'Objects', render: (c) => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.2"><circle cx="8" cy="8" r="6"/><path d="M10.5 5.5l-6 2.5 1.5 2.5 6-2.5z" fill={c} fillOpacity=".15"/></svg> },
];

// ════════════════════════════════════════════════════════════════
// COLOR PALETTE
// ════════════════════════════════════════════════════════════════

const COLOR_PALETTE = [
  { id: 'default', value: null, label: 'Default' },
  { id: 'blue', value: '#3b82f6', label: 'Blue' },
  { id: 'cyan', value: '#06b6d4', label: 'Cyan' },
  { id: 'teal', value: '#14b8a6', label: 'Teal' },
  { id: 'green', value: '#22c55e', label: 'Green' },
  { id: 'lime', value: '#84cc16', label: 'Lime' },
  { id: 'yellow', value: '#eab308', label: 'Yellow' },
  { id: 'orange', value: '#f97316', label: 'Orange' },
  { id: 'red', value: '#ef4444', label: 'Red' },
  { id: 'pink', value: '#ec4899', label: 'Pink' },
  { id: 'violet', value: '#8b5cf6', label: 'Violet' },
  { id: 'slate', value: '#94a3b8', label: 'Slate' },
];

// Group icons by category
const ICON_CATEGORIES = Array.from(new Set(ICON_CATALOG.map(i => i.category)));

// ════════════════════════════════════════════════════════════════
// COMPONENT
// ════════════════════════════════════════════════════════════════

export default function SnippetCustomizer({
  name: initialName, icon: initialIcon, color: initialColor,
  position, onSave, onClose,
}: SnippetCustomizerProps) {

  const [name, setName] = useState(initialName);
  const [selectedIcon, setSelectedIcon] = useState<string | null>(initialIcon);
  const [selectedColor, setSelectedColor] = useState<string | null>(initialColor);
  const popoverRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // ── Close on outside click ──
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        handleSave();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, selectedIcon, selectedColor]);

  // ── Close on Escape ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  // ── Auto-focus name ──
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  const handleSave = useCallback(() => {
    const updates: { name?: string; icon?: string | null; color?: string | null } = {};
    if (name.trim() && name.trim() !== initialName) updates.name = name.trim();
    if (selectedIcon !== initialIcon) updates.icon = selectedIcon;
    if (selectedColor !== initialColor) updates.color = selectedColor;
    if (Object.keys(updates).length > 0) onSave(updates);
    onClose();
  }, [name, selectedIcon, selectedColor, initialName, initialIcon, initialColor, onSave, onClose]);

  const handleClearIcon = useCallback(() => {
    setSelectedIcon(null);
  }, []);

  // ── Clamp position ──
  const popWidth = 260;
  const popHeight = 380;
  const x = Math.min(position.x, window.innerWidth - popWidth - 8);
  const y = Math.min(position.y, window.innerHeight - popHeight - 8);

  const activeColor = selectedColor || '#8b8f98';

  return (
    <div
      ref={popoverRef}
      className={sx.customizer}
      style={{ left: x, top: y }}
    >
      {/* ── Name input ── */}
      <div className={sx.customizerSection}>
        <label className={sx.customizerLabel}>Name</label>
        <input
          ref={nameRef}
          className={sx.customizerNameInput}
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSave(); }}
          placeholder="Snippet name…"
          spellCheck={false}
        />
      </div>

      {/* ── Color palette ── */}
      <div className={sx.customizerSection}>
        <label className={sx.customizerLabel}>Color</label>
        <div className={sx.colorRow}>
          {COLOR_PALETTE.map(c => (
            <button
              key={c.id}
              className={`${sx.colorSwatch} ${(selectedColor === c.value || (!selectedColor && !c.value)) ? sx.colorSwatchActive : ''}`}
              style={{ background: c.value || 'var(--ws-text-tertiary, #5a5e68)' }}
              onClick={() => setSelectedColor(c.value)}
              title={c.label}
            />
          ))}
        </div>
      </div>

      {/* ── Icon grid ── */}
      <div className={sx.customizerSection}>
        <div className={sx.customizerLabelRow}>
          <label className={sx.customizerLabel}>Icon</label>
          {selectedIcon && (
            <button className={sx.customizerClearBtn} onClick={handleClearIcon}>
              Clear
            </button>
          )}
        </div>
        <div className={sx.iconScroll}>
          {ICON_CATEGORIES.map(cat => (
            <div key={cat} className={sx.iconCategory}>
              <div className={sx.iconCategoryLabel}>{cat}</div>
              <div className={sx.iconGrid}>
                {ICON_CATALOG.filter(i => i.category === cat).map(ico => (
                  <button
                    key={ico.id}
                    className={`${sx.iconCell} ${selectedIcon === ico.id ? sx.iconCellActive : ''}`}
                    onClick={() => setSelectedIcon(ico.id === selectedIcon ? null : ico.id)}
                    title={ico.label}
                  >
                    {ico.render(selectedIcon === ico.id ? activeColor : 'var(--ws-text-secondary, #8b8f98)')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Save button ── */}
      <div className={sx.customizerFooter}>
        <button className={sx.customizerSaveBtn} onClick={handleSave}>
          Done
        </button>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// EXPORTED HELPERS — Used by SnippetsExplorer to render icons
// ════════════════════════════════════════════════════════════════

/**
 * Render a snippet icon by its catalog ID and color.
 * Returns null if iconId is not found → caller falls back to default.
 */
export function renderSnippetIcon(iconId: string | null, color: string | null): React.ReactNode {
  if (!iconId) return null;
  const def = ICON_CATALOG.find(i => i.id === iconId);
  if (!def) return null;
  return def.render(color || 'currentColor');
}