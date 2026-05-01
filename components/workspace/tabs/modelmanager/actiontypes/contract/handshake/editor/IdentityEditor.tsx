// ═══════════════════════════════════════════════════════════════════
// editor/IdentityEditor.tsx — Fase 5.5
//
// Editor de la sección Identity del handshake. Cubre los 5 kinds del
// backend canonical (`compound` filtrado del UI v1):
//
//   none        — placeholder (no editor)
//   externalId  — OT property picker + editable serviceField input
//   fieldMatch  — multi-pick de outbound bindings (referencia por id)
//   compound    — placeholder "not supported" (filtrado del kind picker)
//   insertOnly  — placeholder "batch ingest"
//
// El kind effective viene del `profile.identityKind` (matriz hardcoded
// per-service en actionProfile.ts → migrará al UI adapter en 5.10).
// El editor **no** muestra un kind picker — el user no elige el kind,
// lo determina la operation. El editor solo edita los detalles del
// kind activo.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import s from './BindingSourceEditor.module.css';
import OtPropertyPicker from './widgets/OtPropertyPicker';
import {
  addMergeKey,
  availableMergeFields,
  removeMergeKey,
  resolveMergeKeysForDisplay,
  updateExternalIdIdentity,
  updateFieldMatchIdentity,
} from './IdentityEditor.helpers';
import type { ActionProfile } from '../actionProfile';
import type { OtPropertyView } from '../HandshakePanel';
import type {
  HandshakeDraftOutboundBinding as OutboundBinding,
  Identity,
} from '../types';

export interface IdentityEditorProps {
  profile:          ActionProfile;
  identity:         Identity | null;
  onChange:         (next: Identity | null) => void;
  /** OT properties (para externalId picker). */
  otProperties:     OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:     string | null;
  /** Outbound bindings declarados (para fieldMatch multi-pick). */
  outbound:         OutboundBinding[];
  disabled?:        boolean;
}

export default function IdentityEditor({
  profile, identity, onChange,
  otProperties, primaryKeyColumn, titleColumn,
  outbound, disabled = false,
}: IdentityEditorProps) {
  switch (profile.identityKind) {
    case 'externalId':
      return (
        <ExternalIdIdentitySection
          identity={identity?.kind === 'externalId' ? identity : null}
          onChange={onChange}
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          titleColumn={titleColumn}
          disabled={disabled}
        />
      );

    case 'fieldMatch':
      return (
        <FieldMatchIdentitySection
          identity={identity?.kind === 'fieldMatch' ? identity : null}
          onChange={onChange}
          outbound={outbound}
          disabled={disabled}
        />
      );

    case 'insertOnly':
      return (
        <span className={s.help}>
          Batch ingest mode — every response item is inserted as a new OT row.
        </span>
      );

    case 'compound':
      // Filtrado del UI v1. Si llega (legacy/manual), placeholder error.
      return (
        <div className={s.lookupPlaceholder}>
          Compound identity (JSONata) is declared in the schema but not
          supported in this UI. Pick another operation or contact support.
        </div>
      );

    case 'none':
      // Placeholder cuando profile dice no-needsIdentity. Generalmente
      // el caller (HandshakePanel) ni siquiera renderiza la sección
      // — esto es defensa para cuando el profile cambia mid-edit.
      return (
        <span className={s.help}>
          No identity required for this operation.
        </span>
      );

    default: {
      const exhaustive: never = profile.identityKind;
      return <span className={s.help}>Unknown identity kind: {String(exhaustive)}</span>;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// externalId editor — Fase 5.5 extiende el de Fase 5.1 con
// serviceField input editable (antes hardcoded a 'id').
// ──────────────────────────────────────────────────────────────────

function ExternalIdIdentitySection({
  identity, onChange, otProperties, primaryKeyColumn, titleColumn, disabled,
}: {
  identity: Extract<Identity, { kind: 'externalId' }> | null;
  onChange: (next: Identity | null) => void;
  otProperties: OtPropertyView[];
  primaryKeyColumn: string | null;
  titleColumn?:    string | null;
  disabled?: boolean;
}) {
  // Auto-default al PK si no hay identity todavía y existe PK.
  const effectiveOtProp = identity?.otProperty ?? primaryKeyColumn ?? '';
  const effectiveServiceField = identity?.serviceField ?? 'id';

  const handleOtPropertyChange = useCallback((otProperty: string) => {
    if (!otProperty) { onChange(null); return; }
    const next: Extract<Identity, { kind: 'externalId' }> = identity
      ? updateExternalIdIdentity(identity, { otProperty })
      : { kind: 'externalId', otProperty, serviceField: effectiveServiceField };
    onChange(next);
  }, [identity, effectiveServiceField, onChange]);

  const handleServiceFieldChange = useCallback((serviceField: string) => {
    const next: Extract<Identity, { kind: 'externalId' }> = identity
      ? updateExternalIdIdentity(identity, { serviceField })
      : { kind: 'externalId', otProperty: effectiveOtProp, serviceField };
    onChange(next);
  }, [identity, effectiveOtProp, onChange]);

  return (
    <div className={s.transformBlock}>
      <div className={s.staticRow} style={{ gridTemplateColumns: '1fr 18px 1fr' }}>
        <input
          type="text"
          className={s.input}
          value={effectiveServiceField}
          onChange={(e) => handleServiceFieldChange(e.target.value)}
          placeholder="service field name"
          disabled={disabled}
          aria-label="Service field name"
        />
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <ArrowLeft size={12} />
        </span>
        <OtPropertyPicker
          value={effectiveOtProp}
          onChange={handleOtPropertyChange}
          otProperties={otProperties}
          primaryKeyColumn={primaryKeyColumn}
          titleColumn={titleColumn}
          disabled={disabled}
        />
      </div>
      <span className={s.help}>
        Service field that holds the record identifier ← OT property whose value drives it.
      </span>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// fieldMatch editor — multi-pick de outbound bindings por id
// ──────────────────────────────────────────────────────────────────

function FieldMatchIdentitySection({
  identity, onChange, outbound, disabled,
}: {
  identity: Extract<Identity, { kind: 'fieldMatch' }> | null;
  onChange: (next: Identity | null) => void;
  outbound: OutboundBinding[];
  disabled?: boolean;
}) {
  const mergeKeys = identity?.mergeKeys ?? [];

  const display = useMemo(
    () => resolveMergeKeysForDisplay(mergeKeys, outbound),
    [mergeKeys, outbound],
  );
  const available = useMemo(
    () => availableMergeFields(mergeKeys, outbound),
    [mergeKeys, outbound],
  );

  const handleAdd = useCallback((outboundBindingId: string) => {
    if (!outboundBindingId) return;
    const nextKeys = addMergeKey(mergeKeys, outboundBindingId);
    onChange(identity
      ? updateFieldMatchIdentity(identity, { mergeKeys: nextKeys })
      : { kind: 'fieldMatch', mergeKeys: nextKeys });
  }, [identity, mergeKeys, onChange]);

  const handleRemove = useCallback((outboundBindingId: string) => {
    const nextKeys = removeMergeKey(mergeKeys, outboundBindingId);
    if (nextKeys.length === 0) {
      onChange(null);
      return;
    }
    onChange(identity
      ? updateFieldMatchIdentity(identity, { mergeKeys: nextKeys })
      : { kind: 'fieldMatch', mergeKeys: nextKeys });
  }, [identity, mergeKeys, onChange]);

  return (
    <div className={s.transformBlock}>
      <div className={s.computedInputs}>
        {display.length === 0 && (
          <span className={s.help}>No match fields selected.</span>
        )}
        {display.map((d) => (
          <span
            key={d.outboundBindingId}
            className={s.computedInputNameRow}
            style={{ background: 'rgba(0,0,0,0.04)', padding: '4px 8px', borderRadius: 3 }}
          >
            <code style={{
              fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
              fontSize: 12,
              flex: 1,
            }}>
              #{d.priority + 1}: {d.serviceField}
            </code>
            <button
              type="button"
              className={s.removeBtn}
              onClick={() => handleRemove(d.outboundBindingId)}
              disabled={disabled}
              aria-label={`Remove ${d.serviceField}`}
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>

      {available.length > 0 && (
        <select
          className={s.select}
          value=""
          onChange={(e) => { handleAdd(e.target.value); }}
          disabled={disabled}
        >
          <option value="">+ Add match field…</option>
          {available.map((a) => (
            <option key={a.id} value={a.id}>{a.serviceField}</option>
          ))}
        </select>
      )}

      {available.length === 0 && display.length === 0 && (
        <span className={s.help}>
          Add outbound bindings first — match fields must be among the fields you send.
        </span>
      )}
    </div>
  );
}
