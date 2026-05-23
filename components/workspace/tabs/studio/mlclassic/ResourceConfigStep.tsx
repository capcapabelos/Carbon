'use client';

import React from 'react';
import type { MLPurpose } from './mlPurposes';
import { getPurpose } from './mlPurposes';
import { NumberInput, Toggle } from './wizardControls';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// Compute resources requested for the training job. Shared across all
// purposes — the worker reads this verbatim and maps to its scheduler
// (k8s pod limits, AWS Batch sizing, etc.) at submission time.
// ─────────────────────────────────────────────────────────────────────

export interface ResourceConfig {
  vcpuCores: number;
  memoryGb: number;
  enableGpu: boolean;
}

export const DEFAULT_RESOURCE_CONFIG: ResourceConfig = {
  vcpuCores: 1,
  memoryGb: 8,
  enableGpu: false,
};

const GPU_HELP_TEXT =
  'When enabled, the training job requests a GPU. Required for deep-learning ' +
  'models (DeepAR, TFT, PatchTST, NN_TORCH, FT_TRANSFORMER). Has no effect on ' +
  'pure tabular / classical training; leave off to save compute cost.';

// ─────────────────────────────────────────────────────────────────────
// Purpose banner (mirrors the one in TrainingConfigStep so step 3 carries
// the same identity. Kept local to avoid a cross-file dependency.)
// ─────────────────────────────────────────────────────────────────────

function PurposeBanner({ purpose }: { purpose: MLPurpose }) {
  const def = getPurpose(purpose);
  return (
    <div className={s.purposeBanner}>
      <span className={s.purposeBannerIcon} style={{ background: def.bgColor, color: def.color }}>
        {def.icon}
      </span>
      <div className={s.purposeBannerTextGroup}>
        <span className={s.purposeBannerTitle}>{def.title}</span>
        <span className={s.purposeBannerDesc}>{def.description}</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────

interface Props {
  purpose: MLPurpose;
  config: ResourceConfig;
  onConfigChange: (next: ResourceConfig) => void;
}

export default function ResourceConfigStep({ purpose, config, onConfigChange }: Props) {
  const set = <K extends keyof ResourceConfig>(k: K, v: ResourceConfig[K]) =>
    onConfigChange({ ...config, [k]: v });

  return (
    <>
      <PurposeBanner purpose={purpose} />

      <div className={wiz.wizCard}>
        <h4 className={wiz.wizCardHeading}>Resource configuration</h4>

        <div className={s.resourceGrid}>
          <div className={s.resourceField}>
            <span className={s.resourceFieldLabel}>
              vCPU <span className={s.resourceFieldRequired}>(required)</span>
            </span>
            <div className={s.resourceFieldInputRow}>
              <NumberInput
                value={config.vcpuCores}
                onChange={(v) => set('vcpuCores', v ?? 1)}
                min={1}
                step={1}
              />
              <span className={s.resourceFieldUnit}>cores</span>
            </div>
          </div>

          <div className={s.resourceField}>
            <span className={s.resourceFieldLabel}>
              Memory <span className={s.resourceFieldRequired}>(required)</span>
            </span>
            <div className={s.resourceFieldInputRow}>
              <NumberInput
                value={config.memoryGb}
                onChange={(v) => set('memoryGb', v ?? 1)}
                min={1}
                step={1}
              />
              <span className={s.resourceFieldUnit}>GB</span>
            </div>
          </div>
        </div>

        <div className={s.resourceGpuRow}>
          <Toggle
            value={config.enableGpu}
            onChange={(v) => set('enableGpu', v)}
            label="Enable GPU"
          />
          <span className={s.helpIcon} title={GPU_HELP_TEXT}>?</span>
        </div>
      </div>
    </>
  );
}
