// ═══════════════════════════════════════════════════════════════════
// editor/widgets/NormalizationPicker.tsx — Fase 5.7
//
// Picker de normalization operator. Una opción extra "—" significa
// "sin normalization" (deja el value tal cual viene del servicio).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { NormalizationRule } from '../../types';
import {
  NORMALIZATION_OPERATORS,
  NORMALIZATION_OPERATOR_LABELS,
} from '../InboundEditor.helpers';

export interface NormalizationPickerProps {
  /** null = no normalization (option "—"). */
  value:    NormalizationRule['operator'] | null;
  onChange: (next: NormalizationRule['operator'] | null) => void;
  disabled?: boolean;
}

export default function NormalizationPicker({
  value, onChange, disabled = false,
}: NormalizationPickerProps) {
  return (
    <select
      className={s.select}
      value={value ?? ''}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === '' ? null : (v as NormalizationRule['operator']));
      }}
      disabled={disabled}
    >
      <option value="">— no normalization —</option>
      {NORMALIZATION_OPERATORS.map((op) => (
        <option key={op} value={op}>{NORMALIZATION_OPERATOR_LABELS[op]}</option>
      ))}
    </select>
  );
}
