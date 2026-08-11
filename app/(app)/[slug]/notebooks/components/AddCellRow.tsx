// app/(app)/[slug]/notebooks/components/AddCellRow.tsx
'use client';

import { Button } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import type { CellType } from '../types';
import styles from '../notebooks.module.css';

const ADD_CELL_ITEMS: { type: CellType; label: string }[] = [
  { type: 'python', label: 'Python' },
  { type: 'sql', label: 'SQL' },
  { type: 'markdown', label: 'Markdown' },
  { type: 'java', label: 'Java' },
];

interface AddCellRowProps {
  onAdd: (type: CellType) => void;
}

export default function AddCellRow({ onAdd }: AddCellRowProps) {
  return (
    <div className={styles.addCellRow}>
      {ADD_CELL_ITEMS.map((item) => (
        <Button key={item.type} kind="ghost" size="sm" renderIcon={Add} onClick={() => onAdd(item.type)}>
          {item.label}
        </Button>
      ))}
    </div>
  );
}
