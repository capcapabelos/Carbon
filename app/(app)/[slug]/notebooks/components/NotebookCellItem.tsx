// app/(app)/[slug]/notebooks/components/NotebookCellItem.tsx
'use client';

import { IconButton, OverflowMenu, OverflowMenuItem, TextInput } from '@carbon/react';
import {
  MagicWand,
  PlayFilledAlt,
  Play,
  RowCollapse,
  RowExpand,
  TrashCan,
} from '@carbon/icons-react';
import type { NotebookCell } from '../types';
import CellTypeChip from './CellTypeChip';
import NotebookCellEditor from './NotebookCellEditor';
import styles from '../notebooks.module.css';

interface NotebookCellItemProps {
  cell: NotebookCell;
  onChange: (patch: Partial<NotebookCell>) => void;
  onDelete: () => void;
  onMove: (direction: 'up' | 'down') => void;
  onToggleCollapsed: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

export default function NotebookCellItem({
  cell,
  onChange,
  onDelete,
  onMove,
  onToggleCollapsed,
  canMoveUp,
  canMoveDown,
}: NotebookCellItemProps) {
  // Visual-only this pass: no backend to run a cell against yet (see
  // NotebooksClient.tsx header comment). Left as a real click target rather
  // than `disabled` so the cell reads as an active notebook, not a mockup.
  const handleRunRequested = () => {};

  return (
    <div className={styles.cell} id={`cell-anchor-${cell.id}`}>
      <div className={styles.cellHeader}>
        <CellTypeChip id={cell.id} type={cell.type} onChange={(type) => onChange({ type })} />
        <TextInput
          id={`cell-name-${cell.id}`}
          labelText="Cell name"
          hideLabel
          size="sm"
          placeholder="Add name..."
          value={cell.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className={styles.cellNameInput}
        />
        <div className={styles.cellActions}>
          <IconButton kind="ghost" size="sm" label="AI assist" disabled>
            <MagicWand size={16} />
          </IconButton>
          <IconButton kind="ghost" size="sm" label="Run and advance" onClick={handleRunRequested}>
            <PlayFilledAlt size={16} />
          </IconButton>
          <IconButton kind="ghost" size="sm" label="Run cell" onClick={handleRunRequested}>
            <Play size={16} />
          </IconButton>
          <IconButton
            kind="ghost"
            size="sm"
            label={cell.collapsed ? 'Expand cell' : 'Collapse cell'}
            onClick={onToggleCollapsed}
          >
            {cell.collapsed ? <RowExpand size={16} /> : <RowCollapse size={16} />}
          </IconButton>
          <IconButton kind="ghost" size="sm" label="Delete cell" onClick={onDelete}>
            <TrashCan size={16} />
          </IconButton>
          <OverflowMenu size="sm" aria-label="More cell actions">
            <OverflowMenuItem itemText="Move up" disabled={!canMoveUp} onClick={() => onMove('up')} />
            <OverflowMenuItem itemText="Move down" disabled={!canMoveDown} onClick={() => onMove('down')} />
          </OverflowMenu>
        </div>
      </div>

      {!cell.collapsed && (
        <NotebookCellEditor
          type={cell.type}
          value={cell.source}
          onChange={(source) => onChange({ source })}
          onRunRequested={handleRunRequested}
        />
      )}
    </div>
  );
}
