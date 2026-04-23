// ═══════════════════════════════════════════════════════════════════
// ContractModeHeader.tsx
//
// Fase 8.5.c — Banner inline que muestra el contract activo del
// action_type en lenguaje natural + link discreto para abrir el
// drawer de override.
//
// Diseño UX
// ─────────
// El usuario NO lee "Q1 reciprocal" — lee "HubSpot will sync data
// both ways with your Contact records." La sentencia se construye
// dinámicamente:
//
//   "[service] will [verb] [articulado según el contract]"
//
// El link "Change sync mode" vive en el header. El drawer se abre
// desde ahí pero el state de apertura vive en el padre (ConnectorMapping)
// para que el action summary header no se quede montado invisible.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import ContractBadge from '../detail/ContractBadge';
import {
  contractUiCopy,
  contractBehavior,
} from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';

interface Props {
  contract: Contract;
  /** Display name del service (p.ej. "HubSpot", "Airtable"). */
  serviceDisplayName: string;
  /** Display name del OT target si aplica. Compone la frase natural. */
  objectTypeName?: string | null;
  /** Abrir el drawer de override. Si no se pasa, el link no se renderiza. */
  onChangeRequest?: () => void;
}

// ── Composición de la frase natural ─────────────────────────────────
//
// Cada contract tiene su estructura propia:
//   reciprocal: "{service} will sync data both ways with your {OT} records"
//   inbound:    "{service} will pull data into your {OT} records"
//   outbound:   "Your {OT} records will trigger {service}"
//   stepped:    "{service} will run inside this workflow — no ontology binding"
//   governed:   "{service} runs as a governed action — fully audited, no ontology binding"
//
// Cuando no hay OT seleccionada todavía, caemos a frases genéricas.

function composeSentence(
  contract: Contract,
  serviceDisplayName: string,
  objectTypeName: string | null | undefined,
): string {
  const svc = serviceDisplayName;
  const ot  = objectTypeName && objectTypeName.trim().length > 0 ? objectTypeName : null;
  switch (contract) {
    case 'reciprocal':
      return ot
        ? `${svc} will sync data both ways with your ${ot} records.`
        : `${svc} will sync data both ways with your ontology.`;
    case 'inbound':
      return ot
        ? `${svc} will pull data into your ${ot} records.`
        : `${svc} will pull data into your ontology.`;
    case 'outbound':
      return ot
        ? `Your ${ot} records will trigger ${svc} actions.`
        : `Your model will trigger ${svc} actions.`;
    case 'stepped':
      return `${svc} will run inside this workflow — no ontology binding.`;
    case 'governed':
      return `${svc} runs as a governed action — fully audited and policy-gated, no ontology binding.`;
    default:
      return contractUiCopy(contract).description;
  }
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ContractModeHeader({
  contract,
  serviceDisplayName,
  objectTypeName,
  onChangeRequest,
}: Props) {
  const behavior = contractBehavior(contract);
  const sentence = composeSentence(contract, serviceDisplayName, objectTypeName);

  return (
    <div
      style={{
        display:      'flex',
        alignItems:   'center',
        justifyContent: 'space-between',
        gap:          12,
        padding:      '11px 14px',
        marginBottom: 16,
        borderRadius: 8,
        background:   'var(--ws-bg-subtle, #fafbfc)',
        border:       '1px solid var(--ws-border, rgba(0,0,0,0.08))',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
        <ContractBadge contract={contract} size="md" />
        <span
          style={{
            fontSize: 12.5,
            color:    'var(--ws-text-secondary, #57606a)',
            lineHeight: 1.5,
            flex:     1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {sentence}
        </span>
      </div>
      {onChangeRequest && (
        <button
          type="button"
          onClick={onChangeRequest}
          aria-label="Change sync mode"
          style={{
            background: 'transparent',
            border:     'none',
            padding:    '4px 8px',
            fontSize:   12,
            fontWeight: 500,
            color:      '#2d72d2',
            cursor:     'pointer',
            flexShrink: 0,
            borderRadius: 4,
            whiteSpace: 'nowrap',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(45,114,210,0.08)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
        >
          Change →
        </button>
      )}
    </div>
  );
}
