// app/(app)/[slug]/dataprep/components/OperatorHoverPreview.tsx
// Portal-mounted hover card for a palette operator — same mechanism as the
// Warehouse tree's TreeHoverPreview (app/(app)/[slug]/warehouse/components/
// TreeHoverPreview.tsx): a Carbon Layer+Tile card mounted via portal near
// the cursor, timing owned by the caller. Stripped down for what an
// operator needs: no children/stats to preview and no copy/favorite
// actions — just its full name and description. PaletteSidebar's row shows
// only the title now; this card is the only place the description renders.
//
// Carbon-accurate surface: Tile alone ships with no shadow/border (it's a
// flat layer fill — see @carbon/styles tile mixin), which reads as
// unanchored once portaled above the canvas. `.operatorHoverWrap` borrows
// Popover's actual recipe instead of inventing one: `border-subtle` +
// Carbon's own elevation formula (`box-shadow: 0 2px 6px var(--cds-shadow)`,
// the literal output of the `box-shadow` utility mixin), Popover's 2px
// radius, and the z-index Carbon's own scale reserves for floating content
// (`z-indexes.floating` = 6000 — below modal/dropdown, above ordinary page
// content). Entrance motion uses Carbon's motion tokens directly (duration
// fast-02 / entrance-productive easing — @carbon/motion's own values,
// there's no `--cds-motion-*` custom property to reference at runtime).
'use client';

import { createPortal } from 'react-dom';
import { Layer, Tile } from '@carbon/react';
import type { Operator } from '../types';
import styles from '../dataprep.module.css';

const CARD_WIDTH = 260;
const CARD_MAX_HEIGHT = 200;

interface OperatorHoverPreviewProps {
  x: number;
  y: number;
  operator: Operator;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export default function OperatorHoverPreview({ x, y, operator, onMouseEnter, onMouseLeave }: OperatorHoverPreviewProps) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.min(x + 10, vw - CARD_WIDTH - 8);
  const top = Math.max(8, Math.min(y - 20, vh - CARD_MAX_HEIGHT - 8));

  const Icon = operator.icon;

  return createPortal(
    <div
      role="tooltip"
      id={`operator-hover-${operator.id}`}
      className={styles.operatorHoverWrap}
      style={{ position: 'fixed', left, top, width: CARD_WIDTH }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <Layer>
        <Tile className={styles.operatorHoverCard}>
          <div className={styles.operatorHoverHeader}>
            <span className={styles.operatorHoverIconPlate} style={operator.plainIcon ? undefined : { background: operator.color }}>
              <Icon size={16} />
            </span>
            <span className={styles.operatorHoverTitle}>{operator.title}</span>
          </div>
          <div className={styles.operatorHoverDesc}>{operator.description}</div>
        </Tile>
      </Layer>
    </div>,
    document.body,
  );
}
