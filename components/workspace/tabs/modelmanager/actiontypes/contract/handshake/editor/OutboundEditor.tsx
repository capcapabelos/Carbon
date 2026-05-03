// ═══════════════════════════════════════════════════════════════════
// editor/OutboundEditor.tsx — Fase 5.6
//
// Editor de outbound bindings (OT → service request fields). Cada
// row es una `OutboundBinding` rich con:
//
//   serviceField input + <BindingSourceEditor source> + required toggle
//   + serviceNativeType read-only (del schema snapshot, future Fase 5.9)
//
// El user añade/elimina rows libremente. Ya no es "1 row por OT
// property" como en Fase 5.1 — ahora es una lista arbitraria con
// cualquier source kind.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo } from 'react';
import { Plus, X, AlertCircle } from 'lucide-react';
import s from './BindingSourceEditor.module.css';
import BindingSourceEditor from './BindingSourceEditor';
import ServiceFieldPicker from './widgets/ServiceFieldPicker';
import NativeTypePicker from './widgets/NativeTypePicker';
import {
  candidatesForCanonical,
  canonicalForNativeType,
  type NativeTypeCandidate,
} from './widgets/NativeTypePicker.helpers';
import type { ServiceFieldDescriptor } from './widgets/ServiceFieldPicker.helpers';
import {
  addOutboundBinding,
  errorsByRowId,
  removeOutboundBinding,
  updateOutboundBinding,
  validateOutboundBindings,
} from './OutboundEditor.helpers';
import type { OtPropertyView } from '../HandshakePanel';
import type {
  HandshakeDraftOutboundBinding as OutboundBinding,
} from '../types';
import type { HandshakeServiceAdapter } from '@/lib/handshake/adapters/types';

export interface OutboundEditorProps {
  bindings: OutboundBinding[];
  onChange: (next: OutboundBinding[]) => void;
  /** OT properties (passthrough al BindingSourceEditor recursivo). */
  otProperties:     OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:     string | null;
  disabled?:        boolean;
  /**
   * Fields del snapshot service-discovered (Fase 6.6). Si está
   * presente, el ServiceFieldPicker hace autocomplete contra ellos.
   * Vacío/undefined → input free-text fallback (legacy behavior).
   */
  availableServiceFields?: ReadonlyArray<ServiceFieldDescriptor>;
  /**
   * Adapter del servicio (Fase 6.6). Cuando está presente y el
   * canonical de la binding tiene >1 nativeType writable, se
   * renderiza un dropdown disambiguator (Array → multipleSelects |
   * multipleRecordLinks | multipleCollaborators, etc.).
   */
  adapter?: HandshakeServiceAdapter<any>;
}

export default function OutboundEditor({
  bindings, onChange,
  otProperties, primaryKeyColumn, titleColumn,
  disabled = false,
  availableServiceFields,
  adapter,
}: OutboundEditorProps) {
  const errors = useMemo(() => validateOutboundBindings(bindings), [bindings]);
  const errorByRow = useMemo(() => errorsByRowId(errors), [errors]);
  const fields: ReadonlyArray<ServiceFieldDescriptor> = availableServiceFields ?? [];

  const handleAdd = useCallback(() => {
    onChange(addOutboundBinding(bindings));
  }, [bindings, onChange]);

  const handleRemove = useCallback((id: string) => {
    onChange(removeOutboundBinding(bindings, id));
  }, [bindings, onChange]);

  const handleUpdate = useCallback((id: string, partial: Partial<OutboundBinding>) => {
    onChange(updateOutboundBinding(bindings, id, partial));
  }, [bindings, onChange]);

  return (
    <div className={s.computedInputs} style={{ gap: 10 }}>
      {bindings.length === 0 && (
        <span className={s.help}>
          No outbound bindings declared. Click + to add one.
        </span>
      )}

      {bindings.map((b) => {
        const rowError = b.id ? errorByRow.get(b.id) : undefined;
        return (
          <OutboundBindingRow
            key={b.id ?? `_${b.serviceField}`}
            binding={b}
            error={rowError}
            onUpdate={(partial) => b.id && handleUpdate(b.id, partial)}
            onRemove={() => b.id && handleRemove(b.id)}
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            disabled={disabled}
            availableServiceFields={fields}
            adapter={adapter}
          />
        );
      })}

      <button
        type="button"
        className={s.addInputBtn}
        onClick={handleAdd}
        disabled={disabled}
        aria-label="Add outbound binding"
        style={{ alignSelf: 'flex-start', padding: '4px 10px' }}
      >
        <Plus size={12} /> Add binding
      </button>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Row component
// ──────────────────────────────────────────────────────────────────

function OutboundBindingRow({
  binding, error, onUpdate, onRemove,
  otProperties, primaryKeyColumn, titleColumn, disabled,
  availableServiceFields, adapter,
}: {
  binding:       OutboundBinding;
  error?:        string;
  onUpdate:      (partial: Partial<OutboundBinding>) => void;
  onRemove:      () => void;
  otProperties:  OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:    string | null;
  disabled?: boolean;
  availableServiceFields: ReadonlyArray<ServiceFieldDescriptor>;
  adapter?: HandshakeServiceAdapter<any>;
}) {
  // Candidates para el NativeTypePicker: derivados del canonical de
  // la binding actual. Si el adapter tiene 2+ writable nativeTypes
  // para ese canonical → dropdown disambiguator. 0/1 candidato →
  // chip readonly (legacy behavior).
  const nativeCandidates: ReadonlyArray<NativeTypeCandidate> = useMemo(() => {
    if (!adapter) return [];
    const canonical = binding.serviceNativeType
      ? canonicalForNativeType(adapter, binding.serviceNativeType)
      : null;
    if (!canonical) return [];
    return candidatesForCanonical(adapter, canonical);
  }, [adapter, binding.serviceNativeType]);

  const handleServiceFieldChange = (next: string, nativeTypeHint?: string) => {
    // Cuando el user pickea un known field, popular nativeType automáticamente.
    if (nativeTypeHint && nativeTypeHint !== binding.serviceNativeType) {
      onUpdate({ serviceField: next, serviceNativeType: nativeTypeHint });
    } else {
      onUpdate({ serviceField: next });
    }
  };

  return (
    <div className={s.computedInputRow} style={{ gap: 8 }}>
      {/* Header row: serviceField + nativeType + required + remove */}
      <div className={s.computedInputNameRow}>
        <ServiceFieldPicker
          value={binding.serviceField}
          onChange={handleServiceFieldChange}
          availableFields={availableServiceFields}
          disabled={disabled}
        />

        {binding.serviceNativeType || nativeCandidates.length > 0 ? (
          <NativeTypePicker
            value={binding.serviceNativeType}
            onChange={(next) => onUpdate({ serviceNativeType: next })}
            candidates={nativeCandidates}
            disabled={disabled}
          />
        ) : null}

        <label
          className={s.help}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
          title="Required: this binding must produce a value at execution time"
        >
          <input
            type="checkbox"
            checked={binding.required}
            onChange={(e) => onUpdate({ required: e.target.checked })}
            disabled={disabled}
          />
          required
        </label>

        <button
          type="button"
          className={s.removeBtn}
          onClick={onRemove}
          disabled={disabled}
          aria-label="Remove binding"
        >
          <X size={12} />
        </button>
      </div>

      {/* Source editor (recursivo) */}
      <BindingSourceEditor
        value={binding.source}
        onChange={(source) => onUpdate({ source })}
        otProperties={otProperties}
        primaryKeyColumn={primaryKeyColumn}
        titleColumn={titleColumn}
        depth={0}
        disabled={disabled}
      />

      {/* Inline error */}
      {error && (
        <div
          className={s.help}
          style={{
            color: 'var(--ws-error, #cf222e)',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontStyle: 'normal',
          }}
        >
          <AlertCircle size={11} />
          {error}
        </div>
      )}
    </div>
  );
}
