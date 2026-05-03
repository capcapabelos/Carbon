// ═══════════════════════════════════════════════════════════════════
// editor/widgets/OtPropertyPicker.tsx — Fase 5.4
// Picker simple de columnas del OT. Reusable en editors.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { OtPropertyView } from '../../HandshakePanel';

export interface OtPropertyPickerProps {
  value:        string;
  onChange:     (next: string) => void;
  otProperties: OtPropertyView[];
  /** Marca PK / title columns con un sufijo. */
  primaryKeyColumn?: string | null;
  titleColumn?:     string | null;
  /** Placeholder del option vacío. */
  placeholder?: string;
  disabled?:    boolean;
}

export default function OtPropertyPicker({
  value, onChange, otProperties,
  primaryKeyColumn, titleColumn,
  placeholder = '— pick OT property —',
  disabled = false,
}: OtPropertyPickerProps) {
  return (
    <select
      className={s.select}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    >
      <option value="">{placeholder}</option>
      {otProperties.map((p) => {
        const suffix = p.column_name === primaryKeyColumn ? ' · PK'
                     : p.column_name === titleColumn      ? ' · title'
                     : '';
        return (
          <option key={p.column_name} value={p.column_name}>
            {(p.display_name || p.column_name) + suffix}
          </option>
        );
      })}
    </select>
  );
}
