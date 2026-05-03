// ═══════════════════════════════════════════════════════════════════
// editor/widgets/CanonicalTypePicker.tsx — Fase 5.4
// Picker de los 27 tipos canónicos (agrupados por familia).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { CanonicalDataType } from '@/lib/handshake/types';

export interface CanonicalTypePickerProps {
  value:    CanonicalDataType;
  onChange: (next: CanonicalDataType) => void;
  disabled?: boolean;
}

// Agrupación visual de los 27 tipos por familia (mismo orden que
// lib/types/base-types.ts).
const TYPE_GROUPS: Array<{ label: string; types: CanonicalDataType[] }> = [
  { label: 'String',     types: ['String', 'Text', 'Enum'] },
  { label: 'Numeric',    types: ['Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal'] },
  { label: 'Boolean',    types: ['Boolean'] },
  { label: 'Date & Time', types: ['Date', 'Time', 'Timestamp'] },
  { label: 'Geo',        types: ['GeoPoint', 'Geohash', 'Geometry'] },
  { label: 'Structured', types: ['Object', 'Array', 'Vector'] },
  { label: 'Binary',     types: ['Binary', 'Attachment', 'Media'] },
  { label: 'Identity',   types: ['Email', 'URL', 'Phone', 'UUID'] },
  { label: 'Series',     types: ['TimeSeries'] },
];

export default function CanonicalTypePicker({
  value, onChange, disabled = false,
}: CanonicalTypePickerProps) {
  return (
    <select
      className={s.select}
      value={value}
      onChange={(e) => onChange(e.target.value as CanonicalDataType)}
      disabled={disabled}
    >
      {TYPE_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.types.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
