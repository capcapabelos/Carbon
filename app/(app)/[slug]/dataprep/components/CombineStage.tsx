// app/(app)/[slug]/dataprep/components/CombineStage.tsx
// The "Combine" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-combine' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// frame-by-frame from Downloads/union.png, a screenshot of exactly this
// operator's own config panel — its "AI description" line, "Merge data
// from two tables", matches operators.ts's own tx-combine description
// ("Merge data from two datasets") closely enough to confirm it's the
// right reference, not a different tool's Union.
//
// Two deliberate departures from the screenshot's literal pixels, both
// toward this app's own established vocabulary rather than a one-off
// custom control:
//   - The screenshot's Union/Intersect/Except is an icon-pill segmented
//     control. Built here with Carbon's own ContentSwitcher/Switch instead
//     of a bespoke SVG toggle — this app has never built a custom
//     segmented control, and Carbon ships this exact idiom already. Icons
//     are @carbon/icons-react's own ShapeUnite/ShapeIntersect/ShapeExcept
//     — a matching triplet from the same icon family, distinct from
//     operators.ts's ChartVennDiagram (already spent on join-union's own
//     palette icon, so reusing it here would read as the same operator
//     twice).
//   - The screenshot's Distinct/All are genuine radio circles, not
//     checkboxes-as-radios — built with RadioButtonGroup/RadioButton, same
//     precedent UnionStage already set for "Stack columns vertically
//     using" (its own header comment: "genuine radios ... not the
//     Checkbox-as-radio pattern used elsewhere"). Each option's helper
//     text stays visible under it permanently, not just the selected
//     one — the screenshot shows both descriptions at once.
//
// "Distinct" vs "All" is plain ANSI SQL/Trino: UNION vs UNION ALL,
// INTERSECT vs INTERSECT ALL, EXCEPT vs EXCEPT ALL — the same duplicate-
// removal toggle under all three modes, so it stays visible regardless of
// which is selected. A hint below the mode switcher (not in the
// screenshot, but consistent with every other Parse/Transform stage
// already grounding its own semantics) states in one line what each mode
// actually keeps.
//
// "Advanced" — Union by name / Allow missing columns — is a 1:1 match to
// Spark's own `unionByName(df, allowMissingColumns=True)` API, and only
// renders when Union is selected: Trino/Spark's INTERSECT/EXCEPT have no
// by-name or missing-column-reconciliation variant (both require the two
// inputs already line up positionally), so showing the toggle there would
// promise behavior no underlying engine actually has. "Allow missing
// columns" stays disabled until "Union by name" is checked — exactly the
// screenshot's own grayed-out state, since filling missing columns with
// NULL only means something once columns are being matched by name in the
// first place.
//
// UI only, same scope as every other artifact stage so far: this stage
// doesn't reference MOCK_COLUMNS at all — the screenshot's own fields
// never name a specific column, only global merge behavior — and every
// field here is local component state, not wired to the node's
// `properties`.

'use client';

import { useEffect, useState } from 'react';
import { ContentSwitcher, Switch, RadioButtonGroup, RadioButton, Checkbox } from '@carbon/react';
import { ShapeUnite, ShapeIntersect, ShapeExcept } from '@carbon/icons-react';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type CombineMode = 'union' | 'intersect' | 'except';
type MergeStrategy = 'distinct' | 'all';

const MODES: { id: CombineMode; label: string; icon: typeof ShapeUnite }[] = [
  { id: 'union', label: 'Union', icon: ShapeUnite },
  { id: 'intersect', label: 'Intersect', icon: ShapeIntersect },
  { id: 'except', label: 'Except', icon: ShapeExcept },
];

const MODE_HINT: Record<CombineMode, string> = {
  union: 'Includes every row from both inputs.',
  intersect: 'Includes only rows present in both inputs.',
  except: 'Includes rows present in the first input but not in the second.',
};

export default function CombineStage({ value, onChange }: CustomStageProps) {
  const [mode, setMode] = useState<CombineMode>(() => (value?.mode as CombineMode) ?? 'union');
  const [mergeStrategy, setMergeStrategy] = useState<MergeStrategy>(() => (value?.mergeStrategy as MergeStrategy) ?? 'distinct');
  const [unionByName, setUnionByName] = useState(() => Boolean(value?.unionByName));
  const [allowMissingColumns, setAllowMissingColumns] = useState(() => Boolean(value?.allowMissingColumns));

  useEffect(() => {
    onChange?.({ mode, mergeStrategy, unionByName, allowMissingColumns });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mergeStrategy, unionByName, allowMissingColumns]);

  return (
    <div className={styles.combineStage}>
      <div className={styles.configSection}>
        <ContentSwitcher
          selectedIndex={MODES.findIndex((m) => m.id === mode)}
          onChange={({ index }) => setMode(MODES[index as number].id)}
        >
          {MODES.map((m) => (
            <Switch key={m.id} name={m.id}>
              <span className={styles.combineModeSwitch}>
                <m.icon size={16} />
                {m.label}
              </span>
            </Switch>
          ))}
        </ContentSwitcher>
        <p className={styles.stageHint}>{MODE_HINT[mode]}</p>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Merge strategy</span>
        <RadioButtonGroup
          name="combine-merge-strategy"
          orientation="vertical"
          valueSelected={mergeStrategy}
          onChange={(value) => setMergeStrategy(value as MergeStrategy)}
        >
          <RadioButton id="combine-strategy-distinct" labelText="Distinct" value="distinct" />
          <RadioButton id="combine-strategy-all" labelText="All" value="all" />
        </RadioButtonGroup>
        <p className={styles.stageHint}>
          {mergeStrategy === 'distinct'
            ? 'The result will not contain duplicate rows.'
            : 'The result may contain duplicate rows.'}
        </p>
      </div>

      {mode === 'union' && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Advanced</span>

          <div>
            <Checkbox
              id="combine-union-by-name"
              labelText="Union by name"
              checked={unionByName}
              onChange={(_e, { checked }) => {
                setUnionByName(checked);
                if (!checked) setAllowMissingColumns(false);
              }}
            />
            <p className={styles.stageHint}>Match columns by name instead of position.</p>
          </div>

          <div>
            <Checkbox
              id="combine-allow-missing-columns"
              labelText="Allow missing columns"
              checked={allowMissingColumns}
              disabled={!unionByName}
              onChange={(_e, { checked }) => setAllowMissingColumns(checked)}
            />
            <p className={styles.stageHint}>Fill missing columns with NULL instead of failing.</p>
          </div>
        </div>
      )}
    </div>
  );
}
