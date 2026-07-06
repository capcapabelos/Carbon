// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/ColorGroupEditor.tsx
// Floating Color Group panel — top-right corner of the graph canvas.
// Visible when data-lineage mode is active on any node.
// Lets users create named color groups, pick colors, and "paint"
// nodes / object types / lineage artifacts on the canvas.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './graph.module.css';
import ColorEditorPanel, { PALETTE } from './ColorEditorPanel';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ── Public types ──

export interface ColorGroup {
  id: string;
  name: string;
  color: string;
  /** IDs of graph nodes or lineage artifacts assigned to this group */
  nodeIds: string[];
  /** Pipeline canvas only — when true the group's member nodes are
   *  hidden behind a single collapsed card on the canvas. */
  collapsed?: boolean;
  /** Pipeline canvas only — each member's offset from the collapsed
   *  card's anchor, captured at collapse time so expand restores the
   *  block's relative layout (edge bends + inter-node distances) even
   *  if the collapsed card was moved. */
  collapsedLayout?: { offsets: Record<string, { x: number; y: number }> };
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

let _nextId = 1;
function uid() { return `cg-${Date.now()}-${_nextId++}`; }

// ── Main Component ──

type EditorTarget = { mode: 'create' } | { mode: 'edit'; id: string };

export default function ColorGroupEditor({ groups, onChange, activeGroupId, onActivatePaint }: Props) {
  const [editorOpen, setEditorOpen] = useState(true);
  const [colorEditor, setColorEditor] = useState<EditorTarget | null>(null);
  // Bounding rect of the swatch / button the popover is anchored to (the "cuadradito")
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelNodeRef = useRef<HTMLDivElement | null>(null);

  const closeEditor = useCallback(() => { setColorEditor(null); setAnchorRect(null); }, []);

  const openEditor = useCallback((target: EditorTarget, e: React.MouseEvent) => {
    setAnchorRect(e.currentTarget.getBoundingClientRect());
    setColorEditor(target);
  }, []);

  const removeGroup = useCallback((id: string) => {
    if (activeGroupId === id) onActivatePaint(null);
    onChange(groups.filter(g => g.id !== id));
  }, [groups, onChange, activeGroupId, onActivatePaint]);

  const updateGroup = useCallback((id: string, patch: Partial<ColorGroup>) => {
    onChange(groups.map(g => g.id === id ? { ...g, ...patch } : g));
  }, [groups, onChange]);

  const handleSave = useCallback((name: string, color: string) => {
    if (colorEditor?.mode === 'edit') {
      updateGroup(colorEditor.id, { name, color });
    } else {
      onChange([...groups, { id: uid(), name, color, nodeIds: [] }]);
    }
    closeEditor();
  }, [colorEditor, groups, onChange, updateGroup, closeEditor]);

  // Close on outside click (delayed so the opening click doesn't immediately close it)
  useEffect(() => {
    if (!colorEditor) return;
    const h = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) closeEditor();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 50);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [colorEditor, closeEditor]);

  // Over the menu, the wheel scrolls the list — not the canvas (zoom) or shell (page).
  const handleWheel = useCallback((e: WheelEvent) => {
    e.stopPropagation();
    const body = bodyRef.current;
    if (!body) return;
    e.preventDefault();
    const factor = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? body.clientHeight : 1;
    body.scrollTop += e.deltaY * factor;
  }, []);

  // Callback ref: (re)binds the native wheel listener to the live panel node on
  // every mount, surviving remounts / fast-refresh better than an effect.
  const setPanelRef = useCallback((node: HTMLDivElement | null) => {
    if (panelNodeRef.current) panelNodeRef.current.removeEventListener('wheel', handleWheel);
    panelNodeRef.current = node;
    if (node) node.addEventListener('wheel', handleWheel, { passive: false });
  }, [handleWheel]);

  // ── Popover geometry — anchored beside the swatch with a caret pointing at it ──
  const POP_W = 212, POP_H = 400, GAP = 12;
  const editing = colorEditor?.mode === 'edit' ? groups.find(g => g.id === colorEditor.id) : null;
  let placeLeft = true, popLeft = 0, popTop = 0, caretTop = 0;
  if (anchorRect) {
    const vw = window.innerWidth, vh = window.innerHeight;
    placeLeft = anchorRect.left - POP_W - GAP >= 8;
    popLeft = placeLeft ? anchorRect.left - POP_W - GAP : Math.min(anchorRect.right + GAP, vw - POP_W - 8);
    const cy = anchorRect.top + anchorRect.height / 2;
    popTop = Math.min(Math.max(8, cy - 28), Math.max(8, vh - POP_H - 8));
    caretTop = Math.max(14, Math.min(cy - popTop, POP_H - 14));
  }

  return (
    <div ref={setPanelRef} className={styles.colorGroupPanel}>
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
        <div ref={bodyRef} className={styles.colorGroupEditorBody}>
          {groups.map(g => (
            <div key={g.id} className={styles.colorGroupRow}>
              {/* Color swatch — click to open the color editor anchored here */}
              <div className={styles.colorGroupRowSwatch}
                style={{ background: g.color }}
                onClick={e => openEditor({ mode: 'edit', id: g.id }, e)}
                title="Edit color"
              />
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
        </div>
      )}

      {/* ── Add color group — pinned footer, outside the scroll, always visible ── */}
      {editorOpen && (
        <div className={styles.colorGroupAddFooter}>
          <button className={styles.colorGroupAddBtn} onClick={e => openEditor({ mode: 'create' }, e)}>
            {renderIconByName('add', 15, 'currentColor')}
            Add color group
          </button>
        </div>
      )}

      {/* ── Color editor popover — anchored to the swatch with a caret ── */}
      {colorEditor && anchorRect && typeof document !== 'undefined' && createPortal(
        <div ref={popoverRef} className={styles.colorEditorPopover} style={{ left: popLeft, top: popTop, width: POP_W }}>
          <span
            className={`${styles.colorEditorCaret} ${placeLeft ? styles.colorEditorCaretRight : styles.colorEditorCaretLeft}`}
            style={{ top: caretTop }}
          />
          <ColorEditorPanel
            mode={colorEditor.mode}
            initialName={editing ? editing.name : 'New color'}
            initialColor={editing ? editing.color : PALETTE[groups.length % PALETTE.length]}
            onSave={handleSave}
            onCancel={closeEditor}
            onDelete={colorEditor.mode === 'edit'
              ? () => { removeGroup(colorEditor.id); closeEditor(); }
              : undefined}
          />
        </div>,
        document.body
      )}
    </div>
  );
}
