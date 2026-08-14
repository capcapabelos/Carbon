// app/(app)/[slug]/warehouse/components/TreeHoverPreview.tsx
// Portal-mounted hover-preview card (Databricks/Foundry-style) — hovering
// a tree row shows its first children (catalog→schemas, schema→items) or
// its stats (a leaf item), without selecting it. Timing (350ms in / 120ms
// out) is owned by the caller (WarehouseTreeSidebar); this component only
// renders once a target is resolved. No native Carbon precedent fits a
// mini list+stats card (Tooltip/Popover are for short text), so this is
// built fresh with Carbon primitives (Layer, Tile, Tag) inside.
'use client';

import { createPortal } from 'react-dom';
import { Layer, Tile, IconButton } from '@carbon/react';
import { Star, StarFilled, Copy, Db2Database, DataViewAlt } from '@carbon/icons-react';
import type { TreeTarget } from '../types';
import { iconForItemKind as iconForKind, itemKindLabel as kindLabel } from './itemIcons';
import { fmtBytes, fmtDate, fmtNum } from './shared';
import styles from '../warehouse.module.css';

const CARD_WIDTH = 300;
const CARD_MAX_HEIGHT = 340;

interface TreeHoverPreviewProps {
  x: number;
  y: number;
  target: TreeTarget;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onCopyPath: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export default function TreeHoverPreview({
  x,
  y,
  target,
  isFavorite,
  onToggleFavorite,
  onCopyPath,
  onMouseEnter,
  onMouseLeave,
}: TreeHoverPreviewProps) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.min(x + 10, vw - CARD_WIDTH - 8);
  const top = Math.max(8, Math.min(y - 20, vh - CARD_MAX_HEIGHT - 8));

  let Icon = Db2Database;
  let title = '';
  let subtitle = '';
  let rows: { Icon: typeof Db2Database; label: string; meta: string }[] = [];
  let moreCount = 0;
  let stats: { label: string; value: string }[] | null = null;

  if (target.kind === 'catalog') {
    Icon = Db2Database;
    title = target.catalog.name;
    subtitle = `Database · ${target.catalog.schemas.length} schema${target.catalog.schemas.length === 1 ? '' : 's'}`;
    rows = target.catalog.schemas.slice(0, 5).map((s) => {
      const count = s.datasets.length + s.volumes.length + s.unstructuredDatasets.length + s.views.length;
      return { Icon: DataViewAlt, label: s.name, meta: `${count} item${count === 1 ? '' : 's'}` };
    });
    moreCount = Math.max(0, target.catalog.schemas.length - 5);
  } else if (target.kind === 'schema') {
    Icon = DataViewAlt;
    title = target.schema.name;
    const combined = [
      ...target.schema.views.map((item) => ({ item, kind: 'view' as const })),
      ...target.schema.datasets.map((item) => ({ item, kind: 'table' as const })),
      ...target.schema.volumes.map((item) => ({ item, kind: 'volume' as const })),
      ...target.schema.unstructuredDatasets.map((item) => ({ item, kind: 'unstructured' as const })),
    ];
    subtitle = `Schema · ${combined.length} item${combined.length === 1 ? '' : 's'}`;
    rows = combined.slice(0, 5).map(({ item, kind }) => ({
      Icon: iconForKind(kind),
      label: item.display_name || item.name,
      meta: kindLabel(kind, kind === 'table' ? item.tier : null),
    }));
    moreCount = Math.max(0, combined.length - 5);
  } else {
    Icon = iconForKind(target.itemKind);
    title = target.item.display_name || target.item.name;
    subtitle = kindLabel(target.itemKind, target.itemKind === 'table' ? target.item.tier : null);
    stats = [
      { label: 'Rows', value: fmtNum(target.item.row_count) },
      { label: 'Columns', value: fmtNum(target.item.column_count) },
      { label: 'Size', value: fmtBytes(target.item.size_bytes) },
      { label: 'Updated', value: fmtDate(target.item.updated_at) },
    ];
  }

  return createPortal(
    <div style={{ position: 'fixed', left, top, width: CARD_WIDTH, zIndex: 9000 }} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <Layer>
        <Tile className={styles.hoverCard}>
          <div className={styles.hoverHeader}>
            <span className={styles.hoverIconPlate}>
              <Icon size={16} aria-hidden="true" />
            </span>
            <div className={styles.hoverTitleCol}>
              <div className={styles.hoverTitle}>{title}</div>
              <div className={styles.hoverSubtitle}>{subtitle}</div>
            </div>
            <IconButton kind="ghost" size="sm" label="Copy path" onClick={onCopyPath}>
              <Copy size={14} />
            </IconButton>
            <IconButton kind="ghost" size="sm" label={isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={onToggleFavorite}>
              {isFavorite ? <StarFilled size={14} /> : <Star size={14} />}
            </IconButton>
          </div>

          {stats && (
            <div className={styles.hoverStats}>
              {stats.map((s) => (
                <div key={s.label} className={styles.hoverStatRow}>
                  <span className={styles.hoverStatLabel}>{s.label}</span>
                  <span className={styles.hoverStatValue}>{s.value}</span>
                </div>
              ))}
            </div>
          )}

          {!stats && rows.length > 0 && (
            <div className={styles.hoverRows}>
              {rows.map((r, i) => (
                <div key={i} className={styles.hoverRow}>
                  <r.Icon size={13} aria-hidden="true" />
                  <span className={styles.hoverRowLabel}>{r.label}</span>
                  <span className={styles.hoverRowMeta}>{r.meta}</span>
                </div>
              ))}
              {moreCount > 0 && <div className={styles.hoverMore}>+{moreCount} more</div>}
            </div>
          )}

          {!stats && rows.length === 0 && <div className={styles.hoverEmpty}>Empty</div>}
        </Tile>
      </Layer>
    </div>,
    document.body,
  );
}
