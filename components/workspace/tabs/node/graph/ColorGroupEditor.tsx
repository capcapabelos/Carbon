// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/ColorGroupEditor.tsx
// Floating Color Group panel — top-right corner of the graph canvas.
// Visible when data-lineage mode is active on any node.
// Lets users create named color groups, pick colors, and "paint"
// nodes / object types / lineage artifacts on the canvas.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './graph.module.css';

// ── Public types ──

export interface ColorGroup {
  id: string;
  name: string;
  color: string;
  /** IDs of graph nodes or lineage artifacts assigned to this group */
  nodeIds: string[];
}

interface Props {
  groups: ColorGroup[];
  onChange: (groups: ColorGroup[]) => void;
  /** Currently active paint group id (null = not painting) */
  activeGroupId: string | null;
  onActivatePaint: (groupId: string | null) => void;
  /** Currently highlighted group id for filtering view */
  highlightedGroupId: string | null;
  onHighlightGroup: (groupId: string | null) => void;
}

// ── Palette ──

const PALETTE = [
  '#2d72d2', '#2196f3', '#00bcd4', '#009688',
  '#4caf50', '#8bc34a', '#cddc39', '#ffc107',
  '#ff9800', '#ff5722', '#e91e63', '#9c27b0',
  '#673ab7', '#3f51b5', '#795548', '#607d8b',
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#8b5cf6', '#ec4899', '#1d1d1f',
];

let _nextId = 1;
function uid() { return `cg-${Date.now()}-${_nextId++}`; }

// ── Color Picker Popover ──

function ColorPicker({ currentColor, onPick, onClose }: {
  currentColor: string;
  onPick: (color: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);

  return (
    <div ref={ref} className={styles.colorPickerPopover}>
      {PALETTE.map(c => (
        <div key={c}
          className={`${styles.colorPickerSwatch} ${c === currentColor ? styles.colorPickerSwatchSelected : ''}`}
          style={{ background: c }}
          onClick={() => { onPick(c); onClose(); }}
        />
      ))}
    </div>
  );
}

// ── Main Component ──

export default function ColorGroupEditor({ groups, onChange, activeGroupId, onActivatePaint, highlightedGroupId, onHighlightGroup }: Props) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [pickingColorFor, setPickingColorFor] = useState<string | null>(null);
  const pickerAnchorRef = useRef<HTMLDivElement>(null);

  const addGroup = useCallback(() => {
    const idx = groups.length + 1;
    const color = PALETTE[(idx - 1) % PALETTE.length];
    const newGroup: ColorGroup = { id: uid(), name: `New color (${idx})`, color, nodeIds: [] };
    onChange([...groups, newGroup]);
    setEditorOpen(true);
  }, [groups, onChange]);

  const removeGroup = useCallback((id: string) => {
    if (activeGroupId === id) onActivatePaint(null);
    onChange(groups.filter(g => g.id !== id));
  }, [groups, onChange, activeGroupId, onActivatePaint]);

  const updateGroup = useCallback((id: string, patch: Partial<ColorGroup>) => {
    onChange(groups.map(g => g.id === id ? { ...g, ...patch } : g));
  }, [groups, onChange]);

  const handleChipClick = useCallback((groupId: string) => {
    // Single click = toggle highlight (filter view)
    // If already painting this group, stop painting
    if (activeGroupId === groupId) {
      onActivatePaint(null);
      return;
    }
    // Toggle highlight
    onHighlightGroup(highlightedGroupId === groupId ? null : groupId);
  }, [activeGroupId, onActivatePaint, highlightedGroupId, onHighlightGroup]);

  return (
    <div className={styles.colorGroupPanel}>
      {/* ── Chips row ── */}
      <div className={styles.colorGroupHeader}>
        {groups.map(g => {
          const isActive = activeGroupId === g.id || highlightedGroupId === g.id;
          const isDimmed = highlightedGroupId !== null && highlightedGroupId !== g.id;
          return (
            <button key={g.id}
              className={`${styles.colorGroupChip} ${isActive ? styles.colorGroupChipActive : ''}`}
              onClick={() => handleChipClick(g.id)}
              onDoubleClick={() => onActivatePaint(activeGroupId === g.id ? null : g.id)}
              title="Click to highlight · Double-click to paint"
              style={{ opacity: isDimmed ? 0.35 : 1, transition: 'opacity 0.2s' }}
            >
              <span className={styles.colorGroupSwatch} style={{ background: g.color }} />
              {g.name}
              <span className={styles.colorGroupCount}>({g.nodeIds.length})</span>
            </button>
          );
        })}
        {groups.length === 0 && (
          <button className={styles.colorGroupChip} onClick={addGroup} style={{ borderStyle: 'dashed' }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" />
            </svg>
            Add color
          </button>
        )}
      </div>

      {/* ── Toggle button ── */}
      <button className={styles.colorGroupToggle} onClick={() => setEditorOpen(!editorOpen)}>
        {editorOpen ? 'Hide' : 'Show'} Color Group Editor
        <svg className={`${styles.colorGroupToggleIcon} ${editorOpen ? styles.colorGroupToggleOpen : ''}`}
          viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M2 3.5l3 3 3-3" />
        </svg>
      </button>

      {/* ── Expanded editor ── */}
      {editorOpen && (
        <div className={styles.colorGroupEditorBody}>
          {groups.map(g => (
            <div key={g.id} className={styles.colorGroupRow} ref={pickingColorFor === g.id ? pickerAnchorRef : undefined}>
              {/* Color swatch — click to open picker */}
              <div className={styles.colorGroupRowSwatch}
                style={{ background: g.color }}
                onClick={() => setPickingColorFor(pickingColorFor === g.id ? null : g.id)}
              />
              {/* Inline color picker popover */}
              {pickingColorFor === g.id && (
                <div style={{ position: 'absolute', left: 44, zIndex: 100 }}>
                  <ColorPicker
                    currentColor={g.color}
                    onPick={(c) => updateGroup(g.id, { color: c })}
                    onClose={() => setPickingColorFor(null)}
                  />
                </div>
              )}
              {/* Editable name */}
              <input className={styles.colorGroupRowName}
                value={g.name}
                onChange={e => updateGroup(g.id, { name: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              />
              {/* Count */}
              <span className={styles.colorGroupRowCount}>{g.nodeIds.length}</span>
              {/* Delete */}
              <button className={styles.colorGroupRowDelete} onClick={() => removeGroup(g.id)} title="Remove color group">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M2 2l6 6M8 2l-6 6" />
                </svg>
              </button>
            </div>
          ))}
          {/* Add button */}
          <button className={styles.colorGroupAddBtn} onClick={addGroup}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M8 3v10M3 8h10" />
            </svg>
            Add color group
          </button>
        </div>
      )}
    </div>
  );
}
