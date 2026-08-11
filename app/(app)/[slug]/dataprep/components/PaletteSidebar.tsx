// app/(app)/[slug]/dataprep/components/PaletteSidebar.tsx
// Left operator palette. Search filters across all categories; each row is
// the drag source for adding a node to the canvas (pointer-based drag —
// PrepCanvas.tsx explains why native HTML5 DnD was skipped in favour of
// pointer events for the whole shell).

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, Search } from '@carbon/react';
import { ChevronDown, ChevronLeft, ChevronRight } from '@carbon/icons-react';
import { OPERATORS, CATEGORY_LABEL, CATEGORY_ORDER } from '../operators';
import { CATEGORY_SHAPE, type CategoryShape } from '../categoryShape';
import type { Operator, OperatorCategory } from '../types';
import OperatorHoverPreview from './OperatorHoverPreview';
import styles from '../dataprep.module.css';

// This row's own (28px) shape classes, keyed by the shared category→shape
// kind in categoryShape.ts — PrepCanvas and ArtifactInspector each have
// their own differently-sized set for the same kinds.
const SHAPE_CLASS: Record<CategoryShape, string> = {
  circle: styles.shapeCircle,
  diamond: styles.shapeDiamond,
  tag: styles.shapeTag,
  flag: styles.shapeFlag,
};
const CATEGORY_SHAPE_CLASS: Partial<Record<OperatorCategory, string>> = Object.fromEntries(
  Object.entries(CATEGORY_SHAPE).map(([cat, shape]) => [cat, SHAPE_CLASS[shape]]),
);

interface PaletteSidebarProps {
  onOperatorPointerDown: (operatorId: string, e: React.PointerEvent) => void;
  /** Whether a palette-item drag is currently in flight (DataPrepClient's
   *  own `ghost !== null`). While true, hover previews neither open nor
   *  stay open — without this, the pointer sweeping across other rows
   *  during the drag keeps firing mouseenter and re-opening a different
   *  row's tooltip on top of the drag ghost. */
  isDragging?: boolean;
}

export default function PaletteSidebar({ onOperatorPointerDown, isDragging }: PaletteSidebarProps) {
  const [query, setQuery] = useState('');
  // Icons-only rail, not a full unmount — dropping/hovering an operator has
  // to keep working while collapsed (see the render below), and the width
  // needs to animate rather than cut, which only works if the same element
  // stays mounted across both states (see .palette's transition).
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<OperatorCategory>>(new Set());
  const [hover, setHover] = useState<{ operator: Operator; x: number; y: number } | null>(null);
  const hoverInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Same 350ms in / 120ms out timing as the Warehouse tree's hover preview
  // (WarehouseTreeSidebar.tsx) — a quick brush past the list shouldn't pop
  // a card open, but pausing on a row should feel immediate to leave.
  const scheduleHover = (e: React.MouseEvent, operator: Operator) => {
    if (isDragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    hoverInTimer.current = setTimeout(() => setHover({ operator, x: rect.right, y: rect.top + rect.height / 2 }), 350);
  };
  const cancelHover = () => {
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    hoverOutTimer.current = setTimeout(() => setHover(null), 120);
  };

  // Drop whatever's showing (or about to show) the instant a drag starts —
  // a tooltip has no business floating over the drag ghost.
  useEffect(() => {
    if (!isDragging) return;
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    setHover(null);
  }, [isDragging]);
  // WCAG 1.4.13 (Content on Hover or Focus): anything that appears on mouse
  // hover must also reach keyboard users via focus, without the mouse-only
  // delay, and must be dismissible. Rows are already focusable
  // (role="button" + tabIndex=0) for drag, so wire focus/blur/Escape too.
  const showHoverOnFocus = (e: React.FocusEvent, operator: Operator) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    setHover({ operator, x: rect.right, y: rect.top + rect.height / 2 });
  };
  const dismissHover = () => {
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    setHover(null);
  };

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? OPERATORS.filter((op) => op.title.toLowerCase().includes(q) || op.description.toLowerCase().includes(q)) : OPERATORS),
    [q],
  );

  const toggleCategory = (cat: OperatorCategory) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  return (
    <aside className={`${styles.palette} ${railCollapsed ? styles.paletteRailCollapsed : ''}`}>
      <div className={styles.paletteSearch}>
        {!railCollapsed && (
          <div className={styles.paletteSearchField}>
            <Search
              size="md"
              labelText="Search operators"
              placeholder="Search for an operator…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        <IconButton
          kind="ghost"
          size="sm"
          label={railCollapsed ? 'Expand operators' : 'Collapse operators'}
          align={railCollapsed ? 'right' : 'left'}
          onClick={() => setRailCollapsed((v) => !v)}
        >
          {railCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </IconButton>
      </div>

      <div className={styles.paletteList}>
        {CATEGORY_ORDER.map((cat) => {
          const items = filtered.filter((op) => op.category === cat);
          if (items.length === 0) return null;
          // Per-category collapsing only makes sense once there's a label to
          // click — while the rail itself is icons-only, every category
          // stays flat open (grouped visually by shape/color, no header row).
          const isCollapsed = !railCollapsed && collapsed.has(cat) && !q;
          return (
            <div key={cat} className={styles.paletteGroup}>
              {!railCollapsed && (
                <button type="button" className={styles.paletteGroupHeader} onClick={() => toggleCategory(cat)}>
                  {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <span>{CATEGORY_LABEL[cat]}</span>
                </button>
              )}
              {!isCollapsed && (
                <div className={styles.paletteGroupBody}>
                  {items.map((op) => (
                    <div
                      key={op.id}
                      className={styles.paletteItem}
                      onPointerDown={(e) => onOperatorPointerDown(op.id, e)}
                      onMouseEnter={(e) => scheduleHover(e, op)}
                      onMouseLeave={cancelHover}
                      onFocus={(e) => showHoverOnFocus(e, op)}
                      onBlur={dismissHover}
                      onKeyDown={(e) => { if (e.key === 'Escape') dismissHover(); }}
                      role="button"
                      tabIndex={0}
                      aria-describedby={hover?.operator.id === op.id ? `operator-hover-${op.id}` : undefined}
                    >
                      <span className={styles.paletteItemIcon}>
                        <span
                          className={`${styles.paletteItemIconShape} ${CATEGORY_SHAPE_CLASS[op.category] ?? ''}`}
                          style={op.plainIcon ? undefined : { background: op.color }}
                        >
                          <op.icon size={op.plainIcon ? 22 : 16} />
                        </span>
                      </span>
                      {!railCollapsed && <span className={styles.paletteItemTitle}>{op.title}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && !railCollapsed && <p className={styles.paletteEmpty}>No operators match &ldquo;{query}&rdquo;.</p>}
      </div>

      {hover && (
        <OperatorHoverPreview
          x={hover.x}
          y={hover.y}
          operator={hover.operator}
          onMouseEnter={() => {
            if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
          }}
          onMouseLeave={cancelHover}
        />
      )}
    </aside>
  );
}
