// ═══════════════════════════════════════════════════════════════════
// editor/widgets/NativeTypePicker.tsx — Fase 6.6
//
// Disambiguator para canonicals con múltiples native types writable.
//
//   1 candidato       → readonly chip con el nativeType (no decision)
//   2+ candidatos     → dropdown con todos los candidates
//   0 candidatos      → input free-text (fallback defensivo)
//
// Service-agnostic: el caller pasa los candidates pre-resueltos vía
// `candidatesForCanonical(adapter, canonical)`.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from '../BindingSourceEditor.module.css';
import type { NativeTypeCandidate } from './NativeTypePicker.helpers';
import { stripServicePrefix } from './NativeTypePicker.helpers';

export interface NativeTypePickerProps {
  value:      string;
  onChange:   (next: string) => void;
  candidates: ReadonlyArray<NativeTypeCandidate>;
  disabled?:  boolean;
}

export default function NativeTypePicker({
  value, onChange, candidates, disabled = false,
}: NativeTypePickerProps) {
  // Modo readonly chip: el adapter no expone candidates (canonical sin
  // native, o sin adapter) o solo expone uno → no hay nada que elegir.
  if (candidates.length === 0) {
    return (
      <code
        className={s.dollarPrefix}
        title="No candidate native types — pick a canonical with at least one writable native equivalent."
        style={{ fontSize: 10, padding: '2px 4px', opacity: 0.6 }}
      >
        {value || 'unknown'}
      </code>
    );
  }
  if (candidates.length === 1) {
    return (
      <code
        className={s.dollarPrefix}
        title={`Only candidate: ${candidates[0].nativeType}`}
        style={{ fontSize: 10, padding: '2px 4px' }}
      >
        {stripServicePrefix(value || candidates[0].nativeType)}
      </code>
    );
  }

  // 2+ candidatos → dropdown. Si el value actual no está entre los
  // candidates (drift), lo mostramos también para no perder el state
  // del user (caso típico: schema cambió, nativeType viejo persiste).
  const valueIsCandidate = candidates.some((c) => c.nativeType === value);

  return (
    <select
      className={s.select}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label="Service native type"
      title="Pick the native type for this binding (canonical has multiple writable variants)"
      style={{ minWidth: 110, fontSize: 10, padding: '2px 4px' }}
    >
      {candidates.map((c) => (
        <option key={c.nativeType} value={c.nativeType}>
          {c.label}
        </option>
      ))}
      {!valueIsCandidate && value && (
        <option value={value}>
          {stripServicePrefix(value)} (drift)
        </option>
      )}
    </select>
  );
}
