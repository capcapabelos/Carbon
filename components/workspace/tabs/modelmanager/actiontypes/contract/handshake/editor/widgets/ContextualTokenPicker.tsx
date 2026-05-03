// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ContextualTokenPicker.tsx — Fase 5.4
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { ContextualToken } from '@/lib/handshake/types';
import { CONTEXTUAL_TOKENS } from '../BindingSourceEditor.helpers';

export interface ContextualTokenPickerProps {
  value:    ContextualToken;
  onChange: (next: ContextualToken) => void;
  disabled?: boolean;
}

const TOKEN_LABELS: Record<ContextualToken, string> = {
  'user.id':      'User ID',
  'user.email':   'User email',
  'workspace.id': 'Workspace ID',
  'now':          'Current timestamp (ISO)',
  'today':        'Current date (YYYY-MM-DD)',
  'execution.id': 'Execution ID',
};

export default function ContextualTokenPicker({
  value, onChange, disabled = false,
}: ContextualTokenPickerProps) {
  return (
    <select
      className={s.select}
      value={value}
      onChange={(e) => onChange(e.target.value as ContextualToken)}
      disabled={disabled}
    >
      {CONTEXTUAL_TOKENS.map((tok) => (
        <option key={tok} value={tok}>
          {tok} — {TOKEN_LABELS[tok]}
        </option>
      ))}
    </select>
  );
}
