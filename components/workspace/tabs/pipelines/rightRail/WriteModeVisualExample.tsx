'use client';

// components/workspace/tabs/pipelines/rightRail/WriteModeVisualExample.tsx
// Foundry-style diagram for a write-mode entry: three tables (Previous
// output → New data → New output) connected by two arrows whose
// labels describe the operation between them (Merge, Drop duplicate,
// Append, …). The output table highlights the rows the mode just
// produced so the user can read the result at a glance.

import { ArrowRight, ArrowLeftRight } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import { PK_GOLD } from '../../modelmanager/objecttype/PropertyRoleBadges';
import type { VisualExample } from '@/lib/pipelines/writeMode';
import styles from './writeModeVisualExample.module.css';

interface Props {
  example: VisualExample;
}

export function WriteModeVisualExample({ example }: Props) {
  return (
    <div className={styles.diagram}>
      <DiagramTable table={example.previous} />
      <DiagramArrowCell kind={example.arrows[0].kind} label={example.arrows[0].label} />
      <DiagramTable table={example.newData} />
      <DiagramArrowCell kind={example.arrows[1].kind} label={example.arrows[1].label} />
      <DiagramTable table={example.output} highlightAll />
    </div>
  );
}

function DiagramTable({
  table,
  highlightAll,
}: {
  table: VisualExample['previous'];
  /** Apply the blue tint to every row of this table regardless of
   *  `highlightedRows`. The output column of MERGE_EXAMPLE wants
   *  every row blue (all 3 rows are "new" from the mode's point of
   *  view); other modes opt in row-by-row via `highlightedRows`. */
  highlightAll?: boolean;
}) {
  return (
    <div className={styles.tableCol}>
      <div className={styles.tableTitle}>{table.title}</div>
      <table className={styles.table}>
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th key={c.name} className={styles.th}>
                <span className={styles.thName}>{c.name}</span>
                {c.isPrimaryKey && (
                  <span className={styles.pkIcon} aria-label="Primary key">
                    {renderIconByName('key', 11, PK_GOLD)}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rIdx) => {
            const highlighted = highlightAll
              || table.highlightedRows?.includes(rIdx);
            return (
              <tr
                key={rIdx}
                className={highlighted ? styles.trHighlighted : undefined}
              >
                {row.map((cell, cIdx) => (
                  <td key={cIdx} className={styles.td}>{cell}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DiagramArrowCell({
  kind,
  label,
}: {
  kind: 'merge' | 'flow';
  label: string;
}) {
  return (
    <div className={styles.arrowCell}>
      <span className={styles.arrowSymbol}>
        {kind === 'merge'
          ? <ArrowLeftRight size={16} />
          : <ArrowRight size={16} />}
      </span>
      <span className={styles.arrowLabel}>{label}</span>
    </div>
  );
}
