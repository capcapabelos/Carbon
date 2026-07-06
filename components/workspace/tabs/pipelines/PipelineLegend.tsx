'use client';

// Compact "Legend" panel for the pipeline canvas — collapsed pill / expanded
// color-group editor. Shares the ColorGroup data model and the full color
// picker (ColorEditorPanel) with the graph editor.

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, Plus } from 'lucide-react';
import type { ColorGroup } from '@/components/workspace/tabs/lineage/graph/ColorGroupEditor';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import ColorEditorPanel from '@/components/workspace/tabs/lineage/graph/ColorEditorPanel';
import graphStyles from '@/components/workspace/tabs/lineage/graph/graph.module.css';
import styles from './pipelineLegend.module.css';

export type { ColorGroup };

const LEGEND_PALETTE = [
  '#d9822b', '#2d72d2', '#15803d', '#8b5cf6',
  '#db2777', '#0891b2', '#ca8a04', '#dc2626',
];

interface Props {
  groups: ColorGroup[];
  onChange: (groups: ColorGroup[]) => void;
  activeGroupId: string | null;
  onActivatePaint: (groupId: string | null) => void;
  /** Read-only mode: fixed rows with derived counts (e.g. schedule roles).
   *  Hides the per-row edit + "Add color" affordances and disables painting. */
  readOnly?: boolean;
}

type PickerTarget = { mode: 'create' } | { mode: 'edit'; id: string };

export default function PipelineLegend({ groups, onChange, activeGroupId, onActivatePaint, readOnly = false }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const openPicker = (target: PickerTarget, e: React.MouseEvent) => {
    setAnchorRect(e.currentTarget.getBoundingClientRect());
    setPicker(target);
  };
  const closePicker = () => { setPicker(null); setAnchorRect(null); };

  const handleSave = (name: string, color: string) => {
    if (picker?.mode === 'edit') {
      onChange(groups.map((g) => (g.id === picker.id ? { ...g, name, color } : g)));
    } else {
      onChange([...groups, { id: `cg-${Date.now()}-${groups.length + 1}`, name, color, nodeIds: [] }]);
    }
    closePicker();
  };

  // Close the picker on an outside click (delayed so the opening click is ignored).
  useEffect(() => {
    if (!picker) return;
    const h = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) closePicker();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 50);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [picker]);

  // Popover geometry — anchored beside the trigger with a caret pointing at it.
  const POP_W = 212, POP_H = 400, GAP = 12;
  let placeLeft = true, popLeft = 0, popTop = 0, caretTop = 0;
  if (anchorRect) {
    const vw = window.innerWidth, vh = window.innerHeight;
    placeLeft = anchorRect.left - POP_W - GAP >= 8;
    popLeft = placeLeft ? anchorRect.left - POP_W - GAP : Math.min(anchorRect.right + GAP, vw - POP_W - 8);
    const cy = anchorRect.top + anchorRect.height / 2;
    popTop = Math.min(Math.max(8, cy - 28), Math.max(8, vh - POP_H - 8));
    caretTop = Math.max(14, Math.min(cy - popTop, POP_H - 14));
  }
  const editing = picker?.mode === 'edit' ? groups.find((g) => g.id === picker.id) : null;

  const pickerPopover = picker && anchorRect && typeof document !== 'undefined' && createPortal(
    <div ref={popoverRef} className={graphStyles.colorEditorPopover} style={{ left: popLeft, top: popTop, width: POP_W }}>
      <span
        className={`${graphStyles.colorEditorCaret} ${placeLeft ? graphStyles.colorEditorCaretRight : graphStyles.colorEditorCaretLeft}`}
        style={{ top: caretTop }}
      />
      <ColorEditorPanel
        mode={picker.mode}
        initialName={editing ? editing.name : 'New color'}
        initialColor={editing ? editing.color : LEGEND_PALETTE[groups.length % LEGEND_PALETTE.length]}
        onSave={handleSave}
        onCancel={closePicker}
        onDelete={picker.mode === 'edit'
          ? () => {
              if (activeGroupId === picker.id) onActivatePaint(null);
              onChange(groups.filter((g) => g.id !== picker.id));
              closePicker();
            }
          : undefined}
      />
    </div>,
    document.body,
  );

  if (!expanded) {
    return (
      <>
        <button type="button" className={styles.pill} onClick={() => setExpanded(true)}>
          <span className={styles.title}>Legend</span>
          <ChevronDown size={14} className={styles.caret} />
        </button>
        {pickerPopover}
      </>
    );
  }

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Legend</span>
        <button type="button" className={styles.collapseBtn} onClick={() => setExpanded(false)} aria-label="Collapse">
          <ChevronUp size={14} />
        </button>
      </div>
      <div className={styles.body}>
        {groups.map((g) => {
          const active = activeGroupId === g.id;
          // Read-only (schedule roles): static row, no paint/edit affordances.
          if (readOnly) {
            return (
              <div key={g.id} className={styles.chip}>
                <div className={styles.chipMain} style={{ cursor: 'default' }}>
                  <span className={styles.chipSwatch} style={{ background: g.color }} />
                  <span className={styles.chipName}>{g.name}</span>
                  <span className={styles.chipCount}>({g.nodeIds.length})</span>
                </div>
              </div>
            );
          }
          return (
            <div key={g.id} className={`${styles.chip} ${active ? styles.chipActive : ''}`}>
              <button
                type="button"
                className={styles.chipMain}
                onClick={() => onActivatePaint(active ? null : g.id)}
                title={active ? 'Stop painting' : 'Paint nodes with this color'}
              >
                <span className={styles.chipSwatch} style={{ background: g.color }} />
                <span className={styles.chipName}>{g.name}</span>
                <span className={styles.chipCount}>({g.nodeIds.length})</span>
              </button>
              <button
                type="button"
                className={styles.chipEdit}
                onClick={(e) => openPicker({ mode: 'edit', id: g.id }, e)}
                aria-label="Edit color"
                title="Edit color"
              >
                {renderIconByName('edit', 13, 'currentColor')}
              </button>
            </div>
          );
        })}
        {!readOnly && (
          <button type="button" className={styles.addBtn} onClick={(e) => openPicker({ mode: 'create' }, e)}>
            <Plus size={13} />
            <span>Add color</span>
          </button>
        )}
      </div>
      {pickerPopover}
    </div>
  );
}
