// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceFieldPicker.tsx — Fase 6.6
//
// Autocomplete de service fields contra el snapshot descubierto.
// Reemplaza el free-text input pre-Fase 6.6 que obligaba al ingeniero
// a memorizar los names exactos de Airtable / Notion / etc.
//
// Estados:
//
//   no-snapshot → fields=[] → input greyed-out con hint "Discover first"
//   ok          → datalist HTML5 nativo con todos los names; el user
//                 puede tipear / pickear / aceptar valor desconocido
//                 (free-text fallback para drift workflows)
//   drift       → user typed value no presente en snapshot → marca
//                 sutil opcional (border ámbar) — non-blocking
//
// Usa `<datalist>` en vez de un dropdown custom: zero JS, browser-native
// keyboard nav, screen-reader friendly.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useId } from 'react';
import { Search } from 'lucide-react';
import s from '../BindingSourceEditor.module.css';
import {
  isKnownServiceField,
  type ServiceFieldDescriptor,
} from './ServiceFieldPicker.helpers';

export interface ServiceFieldPickerProps {
  value:    string;
  onChange: (next: string, nativeTypeHint?: string) => void;
  /** Available fields del snapshot (vacío = no snapshot todavía). */
  availableFields: ReadonlyArray<ServiceFieldDescriptor>;
  placeholder?: string;
  disabled?:    boolean;
  /** Marca sutilmente cuando el value tipado no existe en availableFields. */
  showDriftWarning?: boolean;
  /** className override para el input. */
  className?: string;
  /** Forwarded a `<input>` para a11y. */
  ariaLabel?: string;
}

export default function ServiceFieldPicker({
  value, onChange, availableFields,
  placeholder, disabled = false,
  showDriftWarning = true,
  className,
  ariaLabel = 'Service field name',
}: ServiceFieldPickerProps) {
  const listId = useId();
  const hasSnapshot = availableFields.length > 0;
  const isDrift = showDriftWarning && hasSnapshot && value.length > 0
    && !isKnownServiceField(availableFields, value);

  const effectivePlaceholder =
    placeholder ?? (hasSnapshot ? 'service field…' : 'discover schema first');

  const handleChange = (next: string) => {
    if (!hasSnapshot) {
      onChange(next);
      return;
    }
    // Si el user pickea un known field, propaga su nativeType para
    // que el caller (OutboundEditor) pueda auto-popular el campo.
    for (const f of availableFields) {
      if (f.name === next) {
        onChange(next, f.nativeType || undefined);
        return;
      }
    }
    onChange(next);
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
      {hasSnapshot && (
        <Search
          size={11}
          aria-hidden="true"
          style={{ opacity: 0.5, flexShrink: 0 }}
        />
      )}
      <input
        type="text"
        list={hasSnapshot ? listId : undefined}
        className={className ?? s.input}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={effectivePlaceholder}
        disabled={disabled}
        aria-label={ariaLabel}
        style={{
          flex: 1,
          opacity: hasSnapshot ? 1 : 0.7,
          ...(isDrift ? { borderColor: '#b07a00' } : {}),
        }}
        title={
          isDrift
            ? `'${value}' is not in the discovered schema (drift). The binding may fail at runtime.`
            : undefined
        }
      />
      {hasSnapshot && (
        <datalist id={listId}>
          {availableFields.map((f) => (
            <option key={f.name} value={f.name}>
              {f.type ? `${f.type}` : ''}
            </option>
          ))}
        </datalist>
      )}
    </div>
  );
}
