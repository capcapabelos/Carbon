// app/(app)/[slug]/dataprep/components/CreateSamplesStage.tsx
// The "Create samples" artifact's dedicated Stage content — row-allocation
// percentages for its two named outputs (Estimation, Validation — see
// operators.ts's `outputs` on this operator) plus a random seed, not the
// generic field-schema form (see nodeConfig.ts: 'prep-create-samples' now
// carries empty sections, same pattern as src-database/prep-auto-columns).
//
// Sample 1 and Sample 2 are percentages that must sum to 100 or less;
// whatever's left over is what lands on the third output port, Holdout —
// this view computes and shows that remainder live instead of leaving the
// user to do the subtraction themselves.
//
// UI only, same scope as every other artifact stage so far — the
// percentages/seed are local component state, not yet wired to the node's
// `properties` or to an actual sampling execution.

'use client';

import { useEffect, useState } from 'react';
import { NumberInput, InlineNotification } from '@carbon/react';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const DEFAULT_SAMPLE_1 = 32;
const DEFAULT_SAMPLE_2 = 33;
const DEFAULT_SEED = 1;

export default function CreateSamplesStage({ value, onChange }: CustomStageProps) {
  const [sample1, setSample1] = useState(() => (typeof value?.sample1 === 'number' ? value.sample1 : DEFAULT_SAMPLE_1));
  const [sample2, setSample2] = useState(() => (typeof value?.sample2 === 'number' ? value.sample2 : DEFAULT_SAMPLE_2));
  const [seed, setSeed] = useState(() => (typeof value?.seed === 'number' ? value.seed : DEFAULT_SEED));

  useEffect(() => {
    onChange?.({ sample1, sample2, seed });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sample1, sample2, seed]);

  const allocated = sample1 + sample2;
  const overAllocated = allocated > 100;
  const holdout = Math.max(0, 100 - allocated);

  return (
    <div className={styles.createSamples}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Row allocation</span>

        <InlineNotification
          kind={overAllocated ? 'error' : 'info'}
          lowContrast
          hideCloseButton
          title={
            overAllocated
              ? 'Sample 1 and Sample 2 add up to more than 100%.'
              : 'The sum of Sample 1 and Sample 2 must be less than or equal to 100.'
          }
          subtitle={
            overAllocated
              ? 'Lower one of the percentages below so the total is 100% or less.'
              : "Whatever percentage is left over becomes the output on the third anchor — Holdout."
          }
        />

        <div className={styles.fieldRow}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Sample 1</span>
          </div>
          <NumberInput
            id="create-samples-sample1"
            size="md"
            hideLabel
            label="Sample 1"
            value={sample1}
            min={0}
            max={100}
            step={1}
            invalid={overAllocated}
            invalidText="Sample 1 + Sample 2 exceed 100%"
            onChange={(_e, { value }) => setSample1(Number(value) || 0)}
          />
        </div>

        <div className={styles.fieldRow}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Sample 2</span>
          </div>
          <NumberInput
            id="create-samples-sample2"
            size="md"
            hideLabel
            label="Sample 2"
            value={sample2}
            min={0}
            max={100}
            step={1}
            invalid={overAllocated}
            invalidText="Sample 1 + Sample 2 exceed 100%"
            onChange={(_e, { value }) => setSample2(Number(value) || 0)}
          />
        </div>

        <div className={styles.createSamplesHoldout}>
          <span>Holdout</span>
          <span className={styles.createSamplesHoldoutValue}>{holdout}%</span>
        </div>
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Random seed</span>
        <p className={styles.stageHint}>Provides a starting point for generating random numbers.</p>
        <div className={styles.fieldRow}>
          <NumberInput
            id="create-samples-seed"
            size="md"
            hideLabel
            label="Random seed"
            value={seed}
            step={1}
            onChange={(_e, { value }) => setSeed(Number(value) || 0)}
          />
        </div>
      </div>
    </div>
  );
}
