// app/(app)/[slug]/dataprep/components/MakeGroupStage.tsx
// The "Make group" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'join-make-group' now carries
// empty sections, same pattern as every other custom-stage operator). Two
// column pickers — the second can't repeat whatever the first one picked —
// each with its base type tagged alongside it.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Dropdown, Tag } from '@carbon/react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

export default function MakeGroupStage({ value, onChange }: CustomStageProps) {
  const [column1, setColumn1] = useState<string | null>(() => (value?.column1 as string) ?? null);
  const [column2, setColumn2] = useState<string | null>(() => (value?.column2 as string) ?? null);

  useEffect(() => {
    onChange?.({ column1, column2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [column1, column2]);

  const type1 = MOCK_COLUMNS.find((c) => c.name === column1)?.type;
  const type2 = MOCK_COLUMNS.find((c) => c.name === column2)?.type;

  const items1 = MOCK_COLUMNS.map((c) => c.name).filter((name) => name !== column2);
  const items2 = MOCK_COLUMNS.map((c) => c.name).filter((name) => name !== column1);

  return (
    <div className={styles.makeGroupStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column to make group</span>
        </div>
        <div className={styles.makeGroupFieldRow}>
          <Dropdown
            id="make-group-column-1"
            size="md"
            titleText=""
            hideLabel
            label="Select a column"
            items={items1}
            selectedItem={column1}
            onChange={(d: { selectedItem: string | null }) => setColumn1(d.selectedItem)}
          />
          {type1 && <Tag type={TYPE_TAG[type1]} size="sm">{TYPE_LABEL[type1]}</Tag>}
        </div>
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>2nd column to make group</span>
        </div>
        <div className={styles.makeGroupFieldRow}>
          <Dropdown
            id="make-group-column-2"
            size="md"
            titleText=""
            hideLabel
            label="Select a column"
            items={items2}
            selectedItem={column2}
            onChange={(d: { selectedItem: string | null }) => setColumn2(d.selectedItem)}
          />
          {type2 && <Tag type={TYPE_TAG[type2]} size="sm">{TYPE_LABEL[type2]}</Tag>}
        </div>
      </div>
    </div>
  );
}
