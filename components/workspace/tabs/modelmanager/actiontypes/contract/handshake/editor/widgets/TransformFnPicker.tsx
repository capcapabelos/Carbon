// ═══════════════════════════════════════════════════════════════════
// editor/widgets/TransformFnPicker.tsx — Fase 5.4
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { TransformFn } from '@/lib/handshake/types';
import { TRANSFORM_FNS } from '../BindingSourceEditor.helpers';

export interface TransformFnPickerProps {
  value:    TransformFn;
  onChange: (next: TransformFn) => void;
  disabled?: boolean;
}

const FN_LABELS: Record<TransformFn, string> = {
  lower:           'lower — toLowerCase',
  upper:           'upper — toUpperCase',
  trim:            'trim — strip whitespace',
  parse_date:      'parse_date — string/epoch → ISO',
  format_date:     'format_date — apply format param',
  to_string:       'to_string — coerce to string',
  to_number:       'to_number — coerce to number',
  to_boolean:      'to_boolean — coerce to boolean',
  json_parse:      'json_parse — parse JSON string',
  json_stringify:  'json_stringify — serialize as JSON',
};

export default function TransformFnPicker({
  value, onChange, disabled = false,
}: TransformFnPickerProps) {
  return (
    <select
      className={s.select}
      value={value}
      onChange={(e) => onChange(e.target.value as TransformFn)}
      disabled={disabled}
    >
      {TRANSFORM_FNS.map((fn) => (
        <option key={fn} value={fn}>{FN_LABELS[fn]}</option>
      ))}
    </select>
  );
}
