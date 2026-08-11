// app/(app)/[slug]/dataprep/components/LimitStage.tsx
// The "Limit" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-limit' now carries empty
// sections, same pattern as every other custom-stage operator). Dictated
// as a single field: "Limit" restricts the row count, a NumberInput
// defaulting to 1000 — the same shape as a plain SQL `LIMIT n` clause, no
// "starting from"/offset variant the way the old generic form's dropped
// "Starting from" (Top/Bottom/Random sample) implied.
//
// Reference implementation for CustomStageProps.value/onChange (types.ts)
// — the smallest possible stage (one field), so it's the clearest example
// of the shape every other custom stage should eventually follow to get a
// working Cancel/Apply footer: seed local state from `value` once via a
// lazy useState initializer (falls back to the same default a fresh node
// always had), then report the stage's own full current state back up
// through a `useEffect` keyed on that state. ArtifactInspector does the
// rest (diffing against node.customState, remounting this component via a
// key bump on Cancel, persisting into node.customState on Apply) — nothing
// here needs to know about dirty tracking, snapshotting, or remounting.
//
// UI only, same scope as every other artifact stage so far: nothing here
// references MOCK_COLUMNS (a row-count limit doesn't touch columns).

'use client';

import { useEffect, useState } from 'react';
import { NumberInput } from '@carbon/react';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

export default function LimitStage({ value, onChange }: CustomStageProps) {
  const [limit, setLimit] = useState(() => (typeof value?.limit === 'number' ? value.limit : 1000));

  useEffect(() => {
    onChange?.({ limit });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report on `limit` changes only; onChange's identity isn't meant to retrigger this
  }, [limit]);

  return (
    <div className={styles.limitStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Limit</span>
        </div>
        <NumberInput
          id="limit-row-count"
          hideLabel
          label="Limit"
          value={limit}
          min={0}
          step={1}
          onChange={(_e, { value: v }) => setLimit(Number(v) || 0)}
        />
      </div>
    </div>
  );
}
