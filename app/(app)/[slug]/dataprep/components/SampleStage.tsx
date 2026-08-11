// app/(app)/[slug]/dataprep/components/SampleStage.tsx
// The "Sample" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'prep-sample' now carries empty
// sections, same pattern as prep-row-id/prep-rank). Two sections: which
// sample method to use, and an optional group-by. All six sample methods
// share one N value (the input right below the checks) — their labels are
// templated with it live, so picking "1 of every N rows" and then changing
// N from 100 to 50 re-labels that check to "1 of every 50 rows".
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useState } from 'react';
import { Checkbox, TextInput, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS, TYPE_LABEL, TYPE_TAG } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type SampleMethod = 'firstN' | 'lastN' | 'skipFirstN' | 'oneOfEveryN' | 'firstNPercent' | 'oneInNChance';

const N_MAX_LENGTH = 16;

export default function SampleStage({ value, onChange }: CustomStageProps) {
  // Shared N value for every sample method below — a text input (not
  // NumberInput) since it's just capped at 16 characters, not a numeric
  // range.
  const [n, setN] = useState(() => (value?.n as string) ?? '100');

  const sampleMethods: { id: SampleMethod; label: string }[] = [
    { id: 'firstN', label: `First ${n} rows` },
    { id: 'lastN', label: `Last ${n} rows` },
    { id: 'skipFirstN', label: `Skip first ${n} rows` },
    { id: 'oneOfEveryN', label: `1 of every ${n} rows` },
    { id: 'firstNPercent', label: `First ${n}% of rows` },
    { id: 'oneInNChance', label: `1 in ${n} chance to include each row` },
  ];

  const [sampleMethod, setSampleMethod] = useState<SampleMethod>(() => (value?.sampleMethod as SampleMethod) ?? 'oneInNChance');

  // Columns to group by (optional)
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [groupBy, setGroupBy] = useState<Set<string>>(() => new Set(Array.isArray(value?.groupBy) ? (value.groupBy as string[]) : []));
  const allGroupBySelected = MOCK_COLUMNS.length > 0 && groupBy.size === MOCK_COLUMNS.length;
  const someGroupBySelected = groupBy.size > 0 && !allGroupBySelected;
  const toggleGroupByColumn = (name: string) => {
    setGroupBy((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleGroupByAll = () => {
    setGroupBy(allGroupBySelected ? new Set() : new Set(MOCK_COLUMNS.map((c) => c.name)));
  };

  useEffect(() => {
    onChange?.({ n, sampleMethod, groupBy: Array.from(groupBy) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, sampleMethod, groupBy]);

  return (
    <div className={styles.sampleStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Sample method</span>
        <div className={styles.checkboxStack}>
          {sampleMethods.map((m) => (
            <Checkbox
              key={m.id}
              id={`sample-method-${m.id}`}
              labelText={m.label}
              checked={sampleMethod === m.id}
              onChange={(_e, { checked }) => checked && setSampleMethod(m.id)}
            />
          ))}
        </div>

        <div className={styles.sampleNField}>
          <span className={styles.sampleNPrefix}>N=</span>
          <TextInput
            id="sample-n-value"
            hideLabel
            labelText="N="
            value={n}
            maxLength={N_MAX_LENGTH}
            onChange={(e) => setN(e.target.value)}
            className={styles.sampleNInput}
          />
        </div>
        <p className={styles.stageHint}>Enter up to 16 characters.</p>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to group by (optional)</span>

        <button type="button" className={styles.autoColumnsSummary} onClick={() => setGroupByOpen((v) => !v)}>
          <span>{groupBy.size} of {MOCK_COLUMNS.length} selected</span>
          {groupByOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {groupByOpen && (
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id="sample-group-by-select-all"
                labelText="Select all columns"
                checked={allGroupBySelected}
                indeterminate={someGroupBySelected}
                onChange={toggleGroupByAll}
              />
            </div>

            <div className={styles.autoColumnsScroll}>
              {MOCK_COLUMNS.map((col) => (
                <div key={col.name} className={styles.autoColumnsRow}>
                  <Checkbox
                    id={`sample-group-by-${col.name}`}
                    labelText={col.name}
                    checked={groupBy.has(col.name)}
                    onChange={() => toggleGroupByColumn(col.name)}
                  />
                  <Tag type={TYPE_TAG[col.type]} size="sm">{TYPE_LABEL[col.type]}</Tag>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
