// ═══════════════════════════════════════════════════════════════════
// ContractModeDrawer.tsx
//
// Fase 8.5.c — Right-sliding drawer para override del contract del
// action_type. Se abre desde el ContractModeHeader cuando el usuario
// quiere cambiar el modo derivado por default.
//
// Principios UX
// ─────────────
// 1. No es un modal — acompaña, no interrumpe. El mapping sigue visible
//    a la izquierda mientras el user revisa las opciones.
// 2. Las 4 opciones se presentan como radio cards con preview visual
//    de QUÉ CAMBIA en el mapping editor (no en teoría: "Input + output
//    mapping · PK required · Syncs to ontology").
// 3. Opciones que el service no soporta: visibles pero dimmed con
//    tooltip. Nunca se esconden — el user debe ver la matriz completa.
// 4. Cambiar selección actualiza el preview en vivo; "Apply" commit;
//    "Cancel" descarta.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  contractUiCopy,
  contractBehavior,
  serviceSupportsContract,
  DEFAULT_SUPPORTED_CONTRACTS,
} from '@/lib/executors/actiontype/contract';
import { CONTRACTS, type Contract } from '@/lib/executors/actiontype/types';
import ContractBadge from '../detail/ContractBadge';

interface Props {
  /** Contract actualmente aplicado en el mapping. */
  current: Contract;
  /** Subset de contracts que el service soporta. Undefined = todos los ontológicos. */
  supportedContracts?: readonly Contract[];
  /** Callback cuando el user aplica un cambio. */
  onApply: (next: Contract) => void;
  /** Callback cuando el user cierra sin aplicar. */
  onClose: () => void;
}

// ── Previews visuales de cada contract ──────────────────────────────
//
// Listas de 3 items cada uno, lenguaje de producto. Espejo textual de
// la matriz `contractBehavior` — pero sin revelar los nombres técnicos
// de los flags. El ingeniero que mantenga esto debe re-sincronizar si
// agregan cosas a la matriz.

const CONTRACT_PREVIEW: Record<Contract, string[]> = {
  reciprocal: [
    'Input mapping (ontology → service)',
    'Output mapping (service → ontology)',
    'Primary key required · response syncs back',
  ],
  inbound: [
    'No input mapping (service emits data)',
    'Output mapping (service → ontology)',
    'Primary key required · response syncs back',
  ],
  outbound: [
    'Input mapping (ontology → service)',
    'No output mapping',
    'Side effect stays external · no sync-back',
  ],
  stepped: [
    'Input from canvas step outputs',
    'Object type optional (audit only)',
    'No sync-back · workflow-scoped',
  ],
  // Fase 8.7 — policy-only envelope. Previews mantienen el mismo
  // shape (3 items) y el mismo tono textual que los otros contratos
  // para no romper la paridad visual del drawer.
  governed: [
    'Params come from the canvas node',
    'No ontology binding · no mapping',
    'Full audit · versioning · submission · chains',
  ],
};

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ContractModeDrawer({
  current,
  supportedContracts,
  onApply,
  onClose,
}: Props) {
  const [selected, setSelected] = useState<Contract>(current);
  const [mounted, setMounted]   = useState(false);

  // Portal guard + open animation (next tick).
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // ESC key closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!mounted || typeof document === 'undefined') return null;

  const handleApply = () => {
    if (selected !== current) onApply(selected);
    else onClose();
  };

  const isSupported = (c: Contract) =>
    serviceSupportsContract(supportedContracts, c);

  const body = (
    <div
      role="dialog"
      aria-label="Change sync mode"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        justifyContent: 'flex-end',
        background: 'rgba(0, 0, 0, 0.28)',
        animation: 'contractDrawerFade 140ms ease-out',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <style>{`
        @keyframes contractDrawerFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes contractDrawerSlide { from { transform: translateX(12px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
      `}</style>
      <div
        style={{
          width: 440,
          maxWidth: '90vw',
          height: '100vh',
          background: 'var(--ws-bg, #ffffff)',
          borderLeft: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
          boxShadow: '-8px 0 24px rgba(0,0,0,0.08)',
          display: 'flex',
          flexDirection: 'column',
          animation: 'contractDrawerSlide 180ms ease-out',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px 14px',
            borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
              Change sync mode
            </div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2 }}>
              Pick how this action integrates with your ontology.
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              padding: 4,
              cursor: 'pointer',
              color: 'var(--ws-text-tertiary, #8b949e)',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Cards list */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {CONTRACTS.map((c) => {
            const copy     = contractUiCopy(c);
            const isActive = selected === c;
            const supported = isSupported(c);
            const preview  = CONTRACT_PREVIEW[c];

            return (
              <button
                key={c}
                type="button"
                onClick={() => supported && setSelected(c)}
                disabled={!supported}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 8,
                  border: isActive
                    ? '1.5px solid #215db0'
                    : '1px solid var(--ws-border, rgba(0,0,0,0.1))',
                  background: isActive
                    ? 'rgba(45,114,210,0.04)'
                    : supported ? 'var(--ws-bg, #ffffff)' : 'var(--ws-bg-subtle, #fafbfc)',
                  cursor: supported ? 'pointer' : 'not-allowed',
                  opacity: supported ? 1 : 0.55,
                  transition: 'border-color 100ms ease, background 100ms ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
                title={supported ? copy.description : `This service does not support ${copy.shortLabel.toLowerCase()}`}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {/* Radio indicator */}
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: '50%',
                        border: isActive ? '4px solid #215db0' : '1.5px solid var(--ws-border, rgba(0,0,0,0.2))',
                        background: isActive ? '#fff' : 'transparent',
                        boxSizing: 'border-box',
                        flexShrink: 0,
                      }}
                    />
                    <ContractBadge contract={c} size="md" />
                  </div>
                  {!supported && (
                    <span style={{
                      fontSize: 10,
                      fontWeight: 600,
                      color: 'var(--ws-text-tertiary, #8b949e)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                    }}>
                      Not supported
                    </span>
                  )}
                </div>

                <div style={{
                  fontSize: 12.5,
                  lineHeight: 1.45,
                  color: 'var(--ws-text-secondary, #57606a)',
                  paddingLeft: 24,
                }}>
                  {copy.description}
                </div>

                <ul style={{
                  margin: 0,
                  paddingLeft: 24,
                  listStyle: 'none',
                  fontSize: 11.5,
                  color: 'var(--ws-text-tertiary, #8b949e)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}>
                  {preview.map((p, i) => (
                    <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                      <span style={{
                        width: 3, height: 3, borderRadius: '50%',
                        background: 'var(--ws-text-tertiary, #8b949e)',
                        marginTop: 7, flexShrink: 0,
                      }} />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </button>
            );
          })}

          {(!supportedContracts || !supportedContracts.includes('stepped')) && (
            <div style={{
              marginTop: 8,
              padding: '10px 12px',
              borderRadius: 6,
              background: 'rgba(154,103,0,0.06)',
              border: '1px solid rgba(154,103,0,0.15)',
              fontSize: 11.5,
              color: '#9A6700',
              lineHeight: 1.5,
            }}>
              <strong>Canvas action</strong> is opt-in per service — services must explicitly declare support because it skips the ontology binding.
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{
          padding: '12px 20px',
          borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 8,
          background: 'var(--ws-bg-subtle, #fafbfc)',
        }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '7px 14px',
              borderRadius: 6,
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              background: 'transparent',
              fontSize: 12.5,
              fontWeight: 500,
              color: 'var(--ws-text-secondary, #57606a)',
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={selected === current}
            style={{
              padding: '7px 16px',
              borderRadius: 6,
              border: '1px solid #215db0',
              background: selected === current ? 'rgba(45,114,210,0.5)' : '#215db0',
              fontSize: 12.5,
              fontWeight: 600,
              color: '#fff',
              cursor: selected === current ? 'default' : 'pointer',
              opacity: selected === current ? 0.6 : 1,
            }}
          >
            {selected === current ? 'No change' : `Apply · ${contractUiCopy(selected).shortLabel}`}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(body, document.body);
}
