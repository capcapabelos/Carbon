// ═══════════════════════════════════════════════════════════════════
// components/workspace/shared/warehouseTree.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared visual primitives for every Warehouse tree. First consumer:
// WarehouseCatalogSidebar. The WarehouseTab embedded tree is the intended
// next adopter — that's the whole point of pulling this out instead of
// hand-rolling the connectors twice.
//
// The ask this answers: today nesting is just `paddingLeft` numbers, so the
// sidebar reads as an indented list, not a tree. These primitives draw real
// connector guides (VS Code/Finder/Explorer-style) from each parent down to
// its children, so the hierarchy is visible, not inferred from indentation.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

export const TREE_ROW_H = 26;
export const GUIDE_W = 16;
const GUIDE_COLOR = 'color-mix(in srgb, var(--ws-text-secondary, #c9d1d9) 55%, transparent)';
const GUIDE_W_PX = 1.5;

/** One ancestor "slot" to the left of a row.
 *   line        — an ancestor branch still has siblings below it (runs straight through)
 *   blank       — that ancestor branch already closed above (nothing to draw)
 *   elbow-mid   — THIS row's own connector to its parent; more siblings follow it
 *   elbow-last  — THIS row's own connector to its parent; it's the last child
 */
export type GuideVariant = 'line' | 'blank' | 'elbow-mid' | 'elbow-last';

const GEOM: Record<GuideVariant, { top: boolean; bottom: boolean; stub: boolean }> = {
  line: { top: true, bottom: true, stub: false },
  blank: { top: false, bottom: false, stub: false },
  'elbow-mid': { top: true, bottom: true, stub: true },
  'elbow-last': { top: true, bottom: false, stub: true },
};

function GuideCell({ variant }: { variant: GuideVariant }) {
  const g = GEOM[variant];
  const x = GUIDE_W / 2;
  return (
    <span style={{ position: 'relative', width: GUIDE_W, flexShrink: 0, alignSelf: 'stretch' }}>
      {/* Un pass-through (top+bottom) se dibuja como UNA sola barra de 0 a 100% —
          partirla en dos <i> de 50%/50% deja una costura por redondeo de subpíxel
          justo en el punto medio de cada fila, que se ve como un corte en la línea. */}
      {g.top && g.bottom && <i style={{ position: 'absolute', left: x, top: 0, height: '100%', width: GUIDE_W_PX, background: GUIDE_COLOR }} />}
      {g.top && !g.bottom && <i style={{ position: 'absolute', left: x, top: 0, height: '50%', width: GUIDE_W_PX, background: GUIDE_COLOR }} />}
      {!g.top && g.bottom && <i style={{ position: 'absolute', left: x, top: '50%', height: '50%', width: GUIDE_W_PX, background: GUIDE_COLOR }} />}
      {g.stub && <i style={{ position: 'absolute', left: x, top: '50%', width: GUIDE_W - x, height: GUIDE_W_PX, background: GUIDE_COLOR }} />}
    </span>
  );
}

/** Renders one row's full connector run: ancestor guides + this row's own elbow. */
export function TreeGuides({ guides }: { guides: GuideVariant[] }) {
  if (!guides.length) return null;
  return <>{guides.map((v, i) => <GuideCell key={i} variant={v} />)}</>;
}

/** `ancestorContinues[i]` = does the ancestor at level i have more siblings
 * below it (so its line must run through this row)? `isLast` = is THIS row
 * the last among its own siblings (its own elbow stops vs. continues)? */
export function buildGuides(ancestorContinues: boolean[], isLast: boolean): GuideVariant[] {
  return [...ancestorContinues.map((c): GuideVariant => (c ? 'line' : 'blank')), isLast ? 'elbow-last' : 'elbow-mid'];
}

/** Pass-through-only guides for a row with no elbow of its own (e.g. an
 * "empty" placeholder row like "Sin schemas"). Ancestor branches that still
 * have siblings below MUST keep drawing their line THROUGH this row, or the
 * line reads as broken between the row above and the next real sibling. */
export function ancestorGuides(ancestorContinues: boolean[]): GuideVariant[] {
  return ancestorContinues.map((c): GuideVariant => (c ? 'line' : 'blank'));
}

/** Animated caret — rotates in place instead of swapping icon names, so
 * expand/collapse reads as motion. Purely decorative: the row itself is the
 * click target (avoids nesting a <button> inside a <button>). */
export function TreeChevron({ open, color }: { open: boolean; color?: string }) {
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 14, height: 14, flexShrink: 0,
        transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
        transition: 'transform 120ms ease',
      }}
    >
      {renderIconByName('chevron-right', 10, color || 'var(--ws-text-tertiary, #8b949e)')}
    </span>
  );
}

/** Matches TreeChevron's footprint on non-expandable (leaf) rows, so every
 * icon at the same depth lines up in one column regardless of expandability. */
export function TreeChevronSpacer() {
  return <span style={{ width: 14, height: 14, flexShrink: 0 }} />;
}

export function TreeIcon({ name, size = 14, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;
}

/** Selection treatment shared by every tree: flat tint + left accent bar
 * (edge-to-edge — a rounded pill would fight the connector lines running
 * through it). */
export function selectionStyle(accent: string): React.CSSProperties {
  return { background: `${accent}22`, color: 'var(--ws-text, #f5f5f7)', fontWeight: 600, boxShadow: `inset 2px 0 0 ${accent}` };
}

/** Shared hover tint — apply the `wtree-row` className to every row. */
export const TREE_ROW_CSS = `.wtree-row:hover { background: rgba(255,255,255,0.07); }`;
