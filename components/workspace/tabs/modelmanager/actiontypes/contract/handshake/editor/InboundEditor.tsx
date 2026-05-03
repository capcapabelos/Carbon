// ═══════════════════════════════════════════════════════════════════
// editor/InboundEditor.tsx — Fase 5.7
//
// Editor de inbound bindings (service response → OT property). Cada
// row es una `InboundBinding` rich con:
//
//   serviceField (input o pick del schema snapshot)
//   → otProperty (pick del OT) + otDataType (auto-inferred del native)
//   → normalization opcional (5+ operators)
//
// `fallback` (BindingSource) está OCULTO en v1 — se preserva en data
// si llega pero no se expone editable. Backend lo acepta; el resolver
// runtime no lo consume aún (Fase 4.5 backend pending).
//
// Schema snapshot integration: si se pasa `schemaFields`, el
// serviceField se vuelve un dropdown con las opciones disponibles.
// Si no, queda como input libre. Esto permite que el editor funcione
// antes (Fase 5.7) y después (Fase 5.9) de tener locator pickers.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo } from 'react';
import { Plus, X, AlertCircle, ArrowRight } from 'lucide-react';
import s from './BindingSourceEditor.module.css';
import OtPropertyPicker from './widgets/OtPropertyPicker';
import CanonicalTypePicker from './widgets/CanonicalTypePicker';
import NormalizationPicker from './widgets/NormalizationPicker';
import {
  type InferOtDataTypeFn,
  addInboundBinding,
  errorsByRowId,
  removeInboundBinding,
  setNormalization,
  updateInboundBinding,
  updateServiceFieldWithAutoType,
  validateInboundBindings,
} from './InboundEditor.helpers';
import type { OtPropertyView } from '../HandshakePanel';
import type {
  CanonicalDataType,
  HandshakeDraftInboundBinding as InboundBinding,
} from '../types';

// ──────────────────────────────────────────────────────────────────
// Schema field shape — el adapter lo provee (Fase 5.9 lo populará).
// ──────────────────────────────────────────────────────────────────
//
// Soporta los static fields del adapter (`['id', 'createdTime']` para
// Airtable) + los fields descubiertos at sign-time del schema snapshot.
//
export interface InboundSchemaField {
  serviceField: string;
  serviceNativeType: string;
  /** Si true, el field se sugiere por defecto en el dropdown sin que el user lo busque. */
  isStatic?: boolean;
  description?: string;
}

export interface InboundEditorProps {
  bindings: InboundBinding[];
  onChange: (next: InboundBinding[]) => void;
  /** OT properties (target del binding). */
  otProperties:     OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:     string | null;
  /**
   * Fields disponibles del response del servicio. Si se pasa, el
   * serviceField se convierte en dropdown; si no, input libre.
   */
  schemaFields?: InboundSchemaField[];
  /** Callback opcional para mapear nativeType → canonical (del UI adapter). */
  inferOtDataType?: InferOtDataTypeFn;
  disabled?: boolean;
}

export default function InboundEditor({
  bindings, onChange,
  otProperties, primaryKeyColumn, titleColumn,
  schemaFields, inferOtDataType,
  disabled = false,
}: InboundEditorProps) {
  const errors = useMemo(() => validateInboundBindings(bindings), [bindings]);
  const errorByRow = useMemo(() => errorsByRowId(errors), [errors]);

  const handleAdd = useCallback(() => {
    onChange(addInboundBinding(bindings));
  }, [bindings, onChange]);

  const handleRemove = useCallback((id: string) => {
    onChange(removeInboundBinding(bindings, id));
  }, [bindings, onChange]);

  const handleUpdate = useCallback((id: string, partial: Partial<InboundBinding>) => {
    onChange(updateInboundBinding(bindings, id, partial));
  }, [bindings, onChange]);

  const handleServiceFieldChange = useCallback((id: string, field: string, nativeType: string) => {
    onChange(updateServiceFieldWithAutoType(bindings, id, field, nativeType, inferOtDataType));
  }, [bindings, onChange, inferOtDataType]);

  return (
    <div className={s.computedInputs} style={{ gap: 10 }}>
      {bindings.length === 0 && (
        <span className={s.help}>
          No inbound bindings declared. Click + to add one.
        </span>
      )}

      {bindings.map((b) => {
        const rowError = b.id ? errorByRow.get(b.id) : undefined;
        return (
          <InboundBindingRow
            key={b.id ?? `_${b.serviceField}`}
            binding={b}
            error={rowError}
            otProperties={otProperties}
            primaryKeyColumn={primaryKeyColumn}
            titleColumn={titleColumn}
            schemaFields={schemaFields}
            onServiceFieldChange={(field, nativeType) =>
              b.id && handleServiceFieldChange(b.id, field, nativeType)
            }
            onUpdate={(partial) => b.id && handleUpdate(b.id, partial)}
            onRemove={() => b.id && handleRemove(b.id)}
            disabled={disabled}
          />
        );
      })}

      <button
        type="button"
        className={s.addInputBtn}
        onClick={handleAdd}
        disabled={disabled}
        aria-label="Add inbound binding"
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

function InboundBindingRow({
  binding, error,
  otProperties, primaryKeyColumn, titleColumn, schemaFields,
  onServiceFieldChange, onUpdate, onRemove, disabled,
}: {
  binding: InboundBinding;
  error?:  string;
  otProperties:    OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:    string | null;
  schemaFields?:   InboundSchemaField[];
  onServiceFieldChange: (field: string, nativeType: string) => void;
  onUpdate: (partial: Partial<InboundBinding>) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const useDropdown = Array.isArray(schemaFields) && schemaFields.length > 0;

  return (
    <div className={s.computedInputRow} style={{ gap: 6 }}>
      {/* Header: serviceField → otProperty + remove */}
      <div className={s.computedInputNameRow}>
        {/* Service field — dropdown (si hay schema) o input libre */}
        {useDropdown ? (
          <select
            className={s.input}
            value={binding.serviceField}
            onChange={(e) => {
              const f = schemaFields!.find((x) => x.serviceField === e.target.value);
              onServiceFieldChange(e.target.value, f?.serviceNativeType ?? '');
            }}
            disabled={disabled}
            style={{ flex: 1 }}
            aria-label="Service field"
          >
            <option value="">— pick service field —</option>
            {schemaFields!.map((f) => (
              <option key={f.serviceField} value={f.serviceField}>
                {f.serviceField}{f.isStatic ? ' · static' : ''}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="text"
            className={s.input}
            value={binding.serviceField}
            onChange={(e) => onServiceFieldChange(e.target.value, binding.serviceNativeType)}
            placeholder="service field name…"
            disabled={disabled}
            style={{ flex: 1 }}
            aria-label="Service field name"
          />
        )}

        <span style={{ display: 'inline-flex', color: 'var(--ws-text-quaternary, #b0b8c4)' }}>
          <ArrowRight size={12} />
        </span>

        <OtPropertyPicker
          value={binding.otProperty}
          onChange={(otProperty) => onUpdate({ otProperty })}
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          titleColumn={titleColumn}
          disabled={disabled}
        />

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

      {/* otDataType (auto-inferred, override-able) + normalization */}
      <div className={s.staticRow}>
        <div>
          <span className={s.help} style={{ marginRight: 6 }}>OT type:</span>
          <CanonicalTypePicker
            value={binding.otDataType as CanonicalDataType}
            onChange={(otDataType) => onUpdate({ otDataType })}
            disabled={disabled}
          />
        </div>
        <NormalizationPicker
          value={binding.normalization?.operator ?? null}
          onChange={(op) => onUpdate(setNormalization(binding, op))}
          disabled={disabled}
        />
      </div>

      {/* Native type read-only badge (si está populated) */}
      {binding.serviceNativeType && (
        <code
          className={s.dollarPrefix}
          title="Service native type (frozen at sign-time from schema snapshot)"
          style={{ fontSize: 10, alignSelf: 'flex-start', padding: '2px 4px' }}
        >
          {binding.serviceNativeType}
        </code>
      )}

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
