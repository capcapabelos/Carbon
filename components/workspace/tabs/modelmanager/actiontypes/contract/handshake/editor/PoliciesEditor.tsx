// ═══════════════════════════════════════════════════════════════════
// editor/PoliciesEditor.tsx — Fase 5.8
//
// Editor de `HandshakePolicies`. Tres dropdowns:
//
//   conflictResolution — service-wins | ot-wins
//                       (last-write-wins / manual filtrados v1)
//   onMissingRequired  — fail | skip-row | use-default
//   onTypeMismatch     — coerce | fail | warn
//
// Defaults: service-wins / fail / coerce. El UI persiste el value
// seleccionado explícitamente (no `undefined`) — los dropdowns siempre
// muestran un value concreto. Más predecible para el user.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from './BindingSourceEditor.module.css';
import {
  type ConflictResolution,
  type OnMissingRequired,
  type OnTypeMismatch,
  CONFLICT_RESOLUTION_LABELS,
  ON_MISSING_REQUIRED_LABELS,
  ON_TYPE_MISMATCH_LABELS,
  UI_CONFLICT_RESOLUTION_OPTIONS,
  UI_ON_MISSING_REQUIRED_OPTIONS,
  UI_ON_TYPE_MISMATCH_OPTIONS,
  effectivePolicies,
  setConflictResolution,
  setOnMissingRequired,
  setOnTypeMismatch,
} from './PoliciesEditor.helpers';
import type { HandshakePolicies } from '../types';

export interface PoliciesEditorProps {
  value:    HandshakePolicies | undefined;
  onChange: (next: HandshakePolicies) => void;
  disabled?: boolean;
}

export default function PoliciesEditor({
  value, onChange, disabled = false,
}: PoliciesEditorProps) {
  const eff = effectivePolicies(value);

  return (
    <div className={s.computedInputs} style={{ gap: 8 }}>
      <PolicyRow
        label="Conflict resolution"
        hint="What happens when an OT row already exists for the same identity"
      >
        <select
          className={s.select}
          value={eff.conflictResolution}
          onChange={(e) =>
            onChange(setConflictResolution(value, e.target.value as ConflictResolution))
          }
          disabled={disabled}
        >
          {UI_CONFLICT_RESOLUTION_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>{CONFLICT_RESOLUTION_LABELS[opt]}</option>
          ))}
        </select>
      </PolicyRow>

      <PolicyRow
        label="On missing required"
        hint="What to do when a required outbound binding cannot resolve a value"
      >
        <select
          className={s.select}
          value={eff.onMissingRequired}
          onChange={(e) =>
            onChange(setOnMissingRequired(value, e.target.value as OnMissingRequired))
          }
          disabled={disabled}
        >
          {UI_ON_MISSING_REQUIRED_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>{ON_MISSING_REQUIRED_LABELS[opt]}</option>
          ))}
        </select>
      </PolicyRow>

      <PolicyRow
        label="On type mismatch"
        hint="What to do when a runtime value does not match the declared OT type"
      >
        <select
          className={s.select}
          value={eff.onTypeMismatch}
          onChange={(e) =>
            onChange(setOnTypeMismatch(value, e.target.value as OnTypeMismatch))
          }
          disabled={disabled}
        >
          {UI_ON_TYPE_MISMATCH_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>{ON_TYPE_MISMATCH_LABELS[opt]}</option>
          ))}
        </select>
      </PolicyRow>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Layout helper
// ──────────────────────────────────────────────────────────────────

function PolicyRow({
  label, hint, children,
}: {
  label:    string;
  hint?:    string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div className={s.nestedLabel}>{label}</div>
      {children}
      {hint && (
        <span className={s.help} style={{ fontSize: 10 }}>{hint}</span>
      )}
    </div>
  );
}
