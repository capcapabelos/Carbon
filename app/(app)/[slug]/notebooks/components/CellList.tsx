// app/(app)/[slug]/notebooks/components/CellList.tsx
'use client';

import type { NotebookCell } from '../types';
import NotebookCellItem from './NotebookCellItem';
import styles from '../notebooks.module.css';

interface CellListProps {
  cells: NotebookCell[];
  onChangeCell: (id: string, patch: Partial<NotebookCell>) => void;
  onDeleteCell: (id: string) => void;
  onMoveCell: (id: string, direction: 'up' | 'down') => void;
  onToggleCollapsed: (id: string) => void;
}

export default function CellList({ cells, onChangeCell, onDeleteCell, onMoveCell, onToggleCollapsed }: CellListProps) {
  return (
    <div className={styles.cellList}>
      {cells.map((cell, index) => (
        <NotebookCellItem
          key={cell.id}
          cell={cell}
          onChange={(patch) => onChangeCell(cell.id, patch)}
          onDelete={() => onDeleteCell(cell.id)}
          onMove={(direction) => onMoveCell(cell.id, direction)}
          onToggleCollapsed={() => onToggleCollapsed(cell.id)}
          canMoveUp={index > 0}
          canMoveDown={index < cells.length - 1}
        />
      ))}
    </div>
  );
}
