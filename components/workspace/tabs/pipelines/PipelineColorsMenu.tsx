'use client';

// Colors menu — the legend-sibling button that sits to the LEFT of the
// Legend pill (top-right of the canvas). Opens a dropdown that lists
// every available colour group (scrollable when there are many) with a
// "Collapse all colors" action at the top. Design traced from the
// Legend panel (swatch + name rows, same chrome) so the two read as one
// family. Clicking a colour toggles that group collapsed/expanded on the
// canvas; the header collapses (or expands) every group at once.

import { useEffect, useRef, useState } from 'react';
import type { ColorGroup } from './PipelineLegend';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './pipelineColorsMenu.module.css';

interface Props {
  groups: ColorGroup[];
  /** Toggle collapse/expand for a single group. */
  onToggleCollapse: (groupId: string) => void;
  /** Collapse every group at once (or expand all when already collapsed). */
  onCollapseAll: () => void;
  /** True when every group with members is collapsed — flips the header
   *  action's label/intent to "Expand all colors". */
  allCollapsed: boolean;
}

export default function PipelineColorsMenu({ groups, onToggleCollapse, onCollapseAll, allCollapsed }: Props) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const collapseLabel = allCollapsed ? 'Expand all colors' : 'Collapse all colors';

  return (
    <div ref={anchorRef} className={styles.anchor}>
      <button
        type="button"
        className={`${styles.trigger} ${open ? styles.triggerActive : ''}`}
        aria-label="Colors"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Colors"
        onClick={() => setOpen((v) => !v)}
      >
        {renderIconByName('group-objects', 15, 'currentColor')}
      </button>

      {open && (
        <div className={styles.menu} role="menu">
          <span className={styles.caret} aria-hidden />

          <button type="button" className={styles.collapseRow} onClick={onCollapseAll}>
            <span className={styles.collapseIcon}>{renderIconByName('group-objects', 15, 'currentColor')}</span>
            <span className={styles.collapseLabel}>{collapseLabel}</span>
          </button>

          <div className={styles.list}>
            {groups.length === 0 ? (
              <p className={styles.empty}>No colors yet</p>
            ) : (
              groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`${styles.colorRow} ${g.collapsed ? styles.colorRowCollapsed : ''}`}
                  onClick={() => onToggleCollapse(g.id)}
                  title={g.collapsed ? 'Expand this color' : 'Collapse this color'}
                >
                  <span className={styles.swatch} style={{ background: g.color }} />
                  <span className={styles.colorName}>{g.name}</span>
                  <span className={styles.colorCount}>({g.nodeIds.length})</span>
                  <span className={styles.colorAction}>
                    {renderIconByName(g.collapsed ? 'maximize' : 'minimize', 12, 'currentColor')}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
