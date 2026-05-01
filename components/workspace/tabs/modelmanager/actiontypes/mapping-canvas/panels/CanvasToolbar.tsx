// ═══════════════════════════════════════════════════════════════════
// CanvasToolbar.tsx — Top bar of the shell
//
// Shows the action identity (service icon + action display name),
// the current contract mode (clickable to open override drawer),
// and action buttons (Test · Validate · AI assist).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useState } from 'react';
import s from './CanvasToolbar.module.css';
import { getServiceIconUrl } from '@/lib/nodes/service-utils';

// ────────────────────────────────────────────────────────────────────
// Service icon (inline, tolerates missing svg)
// ────────────────────────────────────────────────────────────────────

function ServiceIcon({ service, size = 22 }: { service: string; size?: number }) {
  const [err, setErr] = useState(false);
  const url = useMemo(() => getServiceIconUrl(service), [service]);
  if (url && !err) {
    return (
      <img
        src={url}
        alt={service}
        width={size}
        height={size}
        onError={() => setErr(true)}
        style={{ objectFit: 'contain', borderRadius: 4 }}
      />
    );
  }
  return (
    <span
      className={s.fallbackIcon}
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {service.charAt(0).toUpperCase()}
    </span>
  );
}

// ────────────────────────────────────────────────────────────────────
// Contract copy
// ────────────────────────────────────────────────────────────────────

const CONTRACT_META: Record<string, { label: string; tone: string; hint: string }> = {
  reciprocal: {
    label: 'Reciprocal',
    tone:  'blue',
    hint:  'Bidirectional — response enriches OT',
  },
  inbound: {
    label: 'Inbound',
    tone:  'green',
    hint:  'Service → OT — hydrates the Object Type',
  },
  outbound: {
    label: 'Outbound',
    tone:  'amber',
    hint:  'OT → Service — action driven by OT data',
  },
  stepped: {
    label: 'Stepped',
    tone:  'violet',
    hint:  'Params from prior workflow step output',
  },
  governed: {
    label: 'Governed',
    tone:  'grey',
    hint:  'Policy envelope — params from canvas node',
  },
};

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

interface CanvasToolbarProps {
  service:              string;
  serviceDisplayName:   string;
  actionDisplayName:    string;
  actionDescription?:   string;
  resource:             string;
  operation:            string;
  contract?:            string;
  /** If false, the chip renders as a read-only badge (no dropdown chevron,
   *  no click handler). The action has a single canonical contract. */
  canChangeContract?:   boolean;
  onRequestContractChange?: () => void;
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export default function CanvasToolbar({
  service,
  serviceDisplayName,
  actionDisplayName,
  actionDescription,
  resource,
  operation,
  contract,
  canChangeContract = true,
  onRequestContractChange,
}: CanvasToolbarProps) {
  const contractMeta = contract ? CONTRACT_META[contract] : null;

  return (
    <div className={s.toolbar}>
      <div className={s.left}>
        <ServiceIcon service={service} size={24} />
        <div className={s.titleStack}>
          <div className={s.titleRow}>
            <span className={s.actionName}>{actionDisplayName}</span>
            <span className={s.dotSeparator}>·</span>
            <span className={s.serviceName}>{serviceDisplayName}</span>
          </div>
          <div className={s.subtitleRow}>
            <code className={s.opcode}>{resource}:{operation}</code>
            {actionDescription && (
              <>
                <span className={s.dotSeparator}>·</span>
                <span className={s.actionDesc}>{actionDescription}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className={s.right}>
        {contractMeta && (
          canChangeContract ? (
            <button
              type="button"
              className={s.contractChip}
              data-tone={contractMeta.tone}
              onClick={onRequestContractChange}
              title={`${contractMeta.hint} — click to change`}
            >
              <span className={s.contractDot} data-tone={contractMeta.tone} />
              <span className={s.contractLabel}>{contractMeta.label}</span>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          ) : (
            <span
              className={s.contractChip}
              data-tone={contractMeta.tone}
              data-readonly="true"
              title={`${contractMeta.hint} — this action has a single canonical contract`}
            >
              <span className={s.contractDot} data-tone={contractMeta.tone} />
              <span className={s.contractLabel}>{contractMeta.label}</span>
            </span>
          )
        )}
        <button type="button" className={s.btn} disabled title="Test run — coming soon">
          Test
        </button>
        <button type="button" className={s.btn} disabled title="Validate mapping — coming soon">
          Validate
        </button>
        <button type="button" className={s.btnAi} disabled title="AI assist — coming soon">
          AI Assist
        </button>
      </div>
    </div>
  );
}
