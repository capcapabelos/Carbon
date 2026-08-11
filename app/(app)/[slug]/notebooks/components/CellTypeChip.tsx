// app/(app)/[slug]/notebooks/components/CellTypeChip.tsx
'use client';

import { Dropdown } from '@carbon/react';
import { Cafe, Code, DataBase, Document } from '@carbon/icons-react';
import type { CellType } from '../types';
import styles from '../notebooks.module.css';

interface CellTypeItem {
  id: CellType;
  label: string;
  icon: typeof Code;
}

// `Cafe` for Java — no Java logo in @carbon/icons-react, and a coffee cup
// is Java's own real-world mark, so it reads better than reusing `Code`
// (already Python's) or a generic glyph.
const CELL_TYPE_ITEMS: CellTypeItem[] = [
  { id: 'python', label: 'Python', icon: Code },
  { id: 'sql', label: 'SQL', icon: DataBase },
  { id: 'java', label: 'Java', icon: Cafe },
  { id: 'markdown', label: 'Markdown', icon: Document },
];

interface CellTypeChipProps {
  /** Unique per instance (e.g. the owning cell's id) — several cells can
   *  share the same `type`, and Dropdown's `id` becomes a DOM id. */
  id: string;
  type: CellType;
  onChange: (type: CellType) => void;
}

export default function CellTypeChip({ id, type, onChange }: CellTypeChipProps) {
  const selected = CELL_TYPE_ITEMS.find((item) => item.id === type) ?? CELL_TYPE_ITEMS[0];

  return (
    <Dropdown
      id={`cell-type-${id}`}
      size="sm"
      type="inline"
      titleText="Cell type"
      hideLabel
      label={selected.label}
      items={CELL_TYPE_ITEMS}
      itemToString={(item) => item?.label ?? ''}
      itemToElement={(item) =>
        item ? (
          <span className={styles.cellTypeItem}>
            <item.icon size={16} />
            {item.label}
          </span>
        ) : (
          <></>
        )
      }
      selectedItem={selected}
      onChange={({ selectedItem }) => selectedItem && onChange(selectedItem.id)}
      className={styles.cellTypeDropdown}
    />
  );
}
