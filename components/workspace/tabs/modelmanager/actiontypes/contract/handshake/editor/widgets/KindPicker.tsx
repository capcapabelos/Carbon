// ═══════════════════════════════════════════════════════════════════
// editor/widgets/KindPicker.tsx — Fase 5.4
// Discriminator del BindingSource. lookup excluido por default v1.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { BindingSource } from '@/lib/handshake/types';
import { UI_BINDING_KINDS } from '../BindingSourceEditor.helpers';

export interface KindPickerProps {
  value:    BindingSource['kind'];
  onChange: (next: BindingSource['kind']) => void;
  disabled?: boolean;
}

const KIND_LABELS: Record<BindingSource['kind'], string> = {
  property:   'OT property',
  static:     'Static value',
  contextual: 'Contextual token',
  transform:  'Transform',
  computed:   'Computed (JSONata)',
  lookup:     'Lookup (not supported)',
};

export default function KindPicker({
  value, onChange, disabled = false,
}: KindPickerProps) {
  // Si llega kind='lookup' (legacy/manual edit), lo mostramos en el
  // select para que el user vea el estado actual y pueda cambiarlo.
  // Pero NO lo ofrecemos como opción nueva en el dropdown.
  const showLookupOption = value === 'lookup';

  return (
    <select
      className={`${s.select} ${s.kindPicker}`}
      value={value}
      onChange={(e) => onChange(e.target.value as BindingSource['kind'])}
      disabled={disabled}
    >
      {UI_BINDING_KINDS.map((k) => (
        <option key={k} value={k}>{KIND_LABELS[k]}</option>
      ))}
      {showLookupOption && (
        <option value="lookup">{KIND_LABELS.lookup}</option>
      )}
    </select>
  );
}
