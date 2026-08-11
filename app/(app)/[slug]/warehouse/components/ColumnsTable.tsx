// app/(app)/[slug]/warehouse/components/ColumnsTable.tsx
// Item Overview tab — the column grid. ItemSchemaColumn has no per-column
// tags/description field (unlike the /catalog mock's invented type), so
// this only ever shows Name/Type/Nullable/Key — no permanently-empty
// "Tags" column like legacy's SchemaTable had.
'use client';

import { Key } from '@carbon/icons-react';
import type { ItemSchemaColumn } from '../types';
import styles from '../warehouse.module.css';

interface ColumnsTableProps {
  columns: ItemSchemaColumn[];
}

export default function ColumnsTable({ columns }: ColumnsTableProps) {
  if (columns.length === 0) {
    return <p className={styles.emptyHint}>Loading schema…</p>;
  }

  return (
    <div className={styles.plainTableWrap}>
      <table className={styles.plainTable}>
        <thead>
          <tr>
            <th>Column</th>
            <th>Type</th>
            <th>Key</th>
            <th>Nullable</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((c) => (
            <tr key={c.name}>
              <td className={styles.plainTableEmph}>{c.name}</td>
              <td className={styles.plainTableMuted}>{c.type || 'string'}</td>
              <td>
                {c.isPrimaryKey && (
                  <span title="Primary key">
                    <Key size={14} aria-hidden="true" />
                  </span>
                )}
              </td>
              <td className={styles.plainTableMuted}>{c.nullable === false ? 'not null' : 'nullable'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
