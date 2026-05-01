// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/actiontypes/detail/ContractDiffModal.tsx
//
// Fase 9.1.4.3 — Contract diff visual contract-aware.
//
// Reemplaza el diff JSONB plano del VersionHistoryPanel previo. Habla
// el lenguaje del paradigma: type, binding, ot, identity, mappings,
// validations, normalization, role awareness — cada categoría
// rendered solo si tiene cambios.
//
// Single component, dos modes:
//   · 'view'    — comparación pura (consumer: VersionHistoryPanel hoy)
//   · 'upgrade' — preview + Apply CTA (consumer: NodePropertiesPanel
//                 en 9.1.4.4 cuando un nodo workflow está stale)
//
// Diseñado con `mode` desde el día 1 — cuando 9.1.4.4 lo importe,
// ningún refactor es necesario.
//
// Patrón de styling: inline styles consistente con sus hermanos
// (VersionHistoryPanel, VersionBadge). Sin CSS module nuevo.
// ═══════════════════════════════════════════════════════════════════

'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowRight, Plus, Minus, Pencil, X } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import VersionBadge from './VersionBadge';
import {
  diffContracts,
  type ContractDiff,
} from '@/lib/executors/actiontype/contract-diff';
import type {
  ConnectorContract,
  IdentityStrategy,
  NormalizationRule,
  RoleAwareness,
  SHACLValidation,
} from '@/lib/executors/actiontype/contract-artifact';
import type { Contract, MappingRowRuntime } from '@/lib/executors/actiontype/types';

// ────────────────────────────────────────────────────────────────────
// PROPS
// ────────────────────────────────────────────────────────────────────

export interface ContractDiffModalProps {
  actionTypeId: string;
  /** Versión de la izquierda — típicamente older / pinned. */
  versionA: { id: string; number: number };
  /** Versión de la derecha — típicamente newer / current. */
  versionB: { id: string; number: number };
  mode: 'view' | 'upgrade';
  /** Required cuando mode='upgrade'. Async — la modal espera y cierra al success. */
  onApply?: () => void | Promise<void>;
  onClose: () => void;
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ContractDiffModal({
  actionTypeId,
  versionA,
  versionB,
  mode,
  onApply,
  onClose,
}: ContractDiffModalProps) {
  const [contractA, setContractA] = useState<ConnectorContract | null>(null);
  const [contractB, setContractB] = useState<ConnectorContract | null>(null);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState<string | null>(null);
  const [applying,  setApplying]  = useState(false);

  // Bulk fetch de ambos contracts en paralelo. Cancelable si el modal
  // se desmonta antes de resolver.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      fetchContract(actionTypeId, versionA.id),
      fetchContract(actionTypeId, versionB.id),
    ])
      .then(([a, b]) => {
        if (cancelled) return;
        setContractA(a);
        setContractB(b);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message || 'Failed to load contracts');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [actionTypeId, versionA.id, versionB.id]);

  // Escape para cerrar (excepto durante el apply en upgrade mode —
  // queremos que el user no aborte una operación en vuelo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, applying]);

  const diff: ContractDiff | null = useMemo(() => {
    if (!contractA || !contractB) return null;
    return diffContracts(contractA, contractB);
  }, [contractA, contractB]);

  const handleApply = async () => {
    if (mode !== 'upgrade' || !onApply || applying) return;
    setApplying(true);
    try {
      await onApply();
      onClose();
    } catch (e) {
      setError((e as Error).message || 'Apply failed');
      setApplying(false);
    }
  };

  const isUpgrade = mode === 'upgrade';
  const titleText = isUpgrade
    ? 'Upgrade contract'
    : 'Comparing versions';
  const subtitleText = contractA
    ? `${contractA.type} · ${contractA.binding.service}.${contractA.binding.resource}.${contractA.binding.operation}`
    : null;

  return (
    <div style={styles.backdrop} onClick={() => !applying && onClose()} role="dialog" aria-modal="true">
      <div style={styles.card} onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div style={styles.header}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={styles.title}>{titleText}</div>
            <div style={styles.headerVersions}>
              <VersionBadge versionNumber={versionA.number} tone="historic" size="sm" />
              <ArrowRight size={14} style={{ margin: '0 8px', color: 'var(--ws-text-tertiary, #8b949e)' }} />
              <VersionBadge versionNumber={versionB.number} tone={isUpgrade ? 'current' : 'historic'} size="sm" />
              {subtitleText && (
                <span style={styles.subtitle}>{subtitleText}</span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={applying}
            style={styles.closeBtn}
            aria-label="Close"
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={styles.body}>
          {loading && (
            <div style={styles.empty}>Loading contracts…</div>
          )}

          {error && (
            <div style={styles.error}>
              <span>⚠️ {error}</span>
            </div>
          )}

          {!loading && !error && diff && diff.identical && (
            <div style={styles.empty}>No semantic changes between these versions.</div>
          )}

          {!loading && !error && diff && !diff.identical && (
            <DiffSections diff={diff} />
          )}
        </div>

        {/* Footer */}
        <div style={styles.footer}>
          {isUpgrade ? (
            <>
              <button
                onClick={onClose}
                disabled={applying}
                style={styles.btnSecondary}
                type="button"
              >
                Cancel
              </button>
              <button
                onClick={handleApply}
                disabled={loading || !!error || applying || (diff?.identical ?? true)}
                style={styles.btnPrimary}
                type="button"
              >
                {applying ? 'Applying…' : 'Apply upgrade →'}
              </button>
            </>
          ) : (
            <button onClick={onClose} style={styles.btnSecondary} type="button">
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// SECTIONS RENDERER
// ────────────────────────────────────────────────────────────────────

function DiffSections({ diff }: { diff: ContractDiff }) {
  const mappingsHasChanges =
    diff.mappings.added.length > 0
    || diff.mappings.removed.length > 0
    || diff.mappings.changed.length > 0;

  const validationsHasChanges =
    diff.validations.added.length > 0
    || diff.validations.removed.length > 0
    || diff.validations.changed.length > 0;

  const normalizationHasChanges =
    diff.inboundNormalization.added.length > 0
    || diff.inboundNormalization.removed.length > 0
    || diff.inboundNormalization.changed.length > 0;

  return (
    <>
      {diff.type.changed && (
        <ScalarSection icon="tag" label="Contract type"
          from={diff.type.from} to={diff.type.to} />
      )}

      {diff.binding.changed && (
        <ScalarSection icon="globe-network" label="Service binding"
          from={`${diff.binding.from.service}.${diff.binding.from.resource}.${diff.binding.from.operation}`}
          to={`${diff.binding.to.service}.${diff.binding.to.resource}.${diff.binding.to.operation}`}
        />
      )}

      {diff.ot.changed && (
        <ScalarSection icon="cube" label="Object type"
          from={diff.ot.from ? `${diff.ot.from.name}` : '—'}
          to={diff.ot.to   ? `${diff.ot.to.name}`   : '—'}
        />
      )}

      {diff.identityStrategy.changed && (
        <ScalarSection icon="key" label="Identity strategy"
          from={summarizeIdentity(diff.identityStrategy.from)}
          to={summarizeIdentity(diff.identityStrategy.to)}
        />
      )}

      {mappingsHasChanges && (
        <CollectionSection
          icon="flow-linear"
          label="Mappings"
          added={diff.mappings.added.map(r => ({
            label:  r.field.key,
            detail: summarizeStrategy(r.mapping),
          }))}
          removed={diff.mappings.removed.map(r => ({
            label:  r.field.key,
            detail: summarizeStrategy(r.mapping),
          }))}
          changed={diff.mappings.changed.map(c => ({
            label:  c.from.field.key,
            before: summarizeStrategy(c.from.mapping),
            after:  summarizeStrategy(c.to.mapping),
          }))}
        />
      )}

      {validationsHasChanges && (
        <CollectionSection
          icon="tick-circle"
          label="Validations"
          added={diff.validations.added.map(v => ({
            label:  `${v.property} · ${v.rule}`,
            detail: v.severity,
          }))}
          removed={diff.validations.removed.map(v => ({
            label:  `${v.property} · ${v.rule}`,
            detail: v.severity,
          }))}
          changed={diff.validations.changed.map(c => ({
            label:  `${c.from.property} · ${c.from.rule}`,
            before: `params: ${truncateJson(c.from.params)}`,
            after:  `params: ${truncateJson(c.to.params)}`,
          }))}
        />
      )}

      {normalizationHasChanges && (
        <CollectionSection
          icon="function"
          label="Inbound normalization"
          added={diff.inboundNormalization.added.map(n => ({
            label:  n.field,
            detail: n.operator,
          }))}
          removed={diff.inboundNormalization.removed.map(n => ({
            label:  n.field,
            detail: n.operator,
          }))}
          changed={diff.inboundNormalization.changed.map(c => ({
            label:  `${c.from.field} · ${c.from.operator}`,
            before: `params: ${truncateJson(c.from.params)}`,
            after:  `params: ${truncateJson(c.to.params)}`,
          }))}
        />
      )}

      {diff.roleAwareness.changed && (
        <ScalarSection icon="crown" label="Role awareness"
          from={summarizeRole(diff.roleAwareness.from)}
          to={summarizeRole(diff.roleAwareness.to)}
        />
      )}
    </>
  );
}

// ────────────────────────────────────────────────────────────────────
// SCALAR SECTION — single from→to row
// ────────────────────────────────────────────────────────────────────

interface ScalarSectionProps {
  icon: string;
  label: string;
  from: string | Contract;
  to:   string | Contract;
}

function ScalarSection({ icon, label, from, to }: ScalarSectionProps) {
  return (
    <div style={styles.section}>
      <div style={styles.sectionHeader}>
        {renderIconByName(icon, 14, '#5c7080')}
        <span>{label}</span>
      </div>
      <div style={styles.scalarRow}>
        <span style={styles.scalarFrom}>{String(from)}</span>
        <ArrowRight size={12} style={{ color: 'var(--ws-text-tertiary, #8b949e)' }} />
        <span style={styles.scalarTo}>{String(to)}</span>
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// COLLECTION SECTION — added / removed / changed buckets
// ────────────────────────────────────────────────────────────────────

interface CollectionItem { label: string; detail: string }
interface ChangedItem    { label: string; before: string; after: string }

interface CollectionSectionProps {
  icon: string;
  label: string;
  added:   CollectionItem[];
  removed: CollectionItem[];
  changed: ChangedItem[];
}

function CollectionSection({ icon, label, added, removed, changed }: CollectionSectionProps) {
  const total = added.length + removed.length + changed.length;
  return (
    <div style={styles.section}>
      <div style={styles.sectionHeader}>
        {renderIconByName(icon, 14, '#5c7080')}
        <span>{label}</span>
        <span style={styles.sectionCount}>{total}</span>
      </div>

      {added.length > 0 && (
        <div style={styles.bucket}>
          <div style={styles.bucketLabel}>Added</div>
          {added.map((item, idx) => (
            <div key={`add-${idx}`} style={styles.itemAdded}>
              <Plus size={12} style={{ flexShrink: 0 }} />
              <span style={styles.itemKey}>{item.label}</span>
              <span style={styles.itemDetail}>{item.detail}</span>
            </div>
          ))}
        </div>
      )}

      {removed.length > 0 && (
        <div style={styles.bucket}>
          <div style={styles.bucketLabel}>Removed</div>
          {removed.map((item, idx) => (
            <div key={`rm-${idx}`} style={styles.itemRemoved}>
              <Minus size={12} style={{ flexShrink: 0 }} />
              <span style={styles.itemKey}>{item.label}</span>
              <span style={styles.itemDetail}>{item.detail}</span>
            </div>
          ))}
        </div>
      )}

      {changed.length > 0 && (
        <div style={styles.bucket}>
          <div style={styles.bucketLabel}>Changed</div>
          {changed.map((item, idx) => (
            <div key={`chg-${idx}`} style={styles.itemChanged}>
              <Pencil size={12} style={{ flexShrink: 0, color: '#9a6700' }} />
              <span style={styles.itemKey}>{item.label}</span>
              <div style={styles.itemChangeFlow}>
                <span style={styles.itemBefore}>{item.before}</span>
                <ArrowRight size={11} style={{ color: 'var(--ws-text-tertiary, #8b949e)' }} />
                <span style={styles.itemAfter}>{item.after}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// SUMMARIZERS — turn semantic objects into compact human strings
// ────────────────────────────────────────────────────────────────────

function summarizeStrategy(m: MappingRowRuntime['mapping']): string {
  switch (m.strategy) {
    case 'unmapped':    return 'unmapped';
    case 'direct':      return `direct (${m.propertyColumn})`;
    case 'static':      return `static (${truncate(m.value, 24)})`;
    case 'contextual':  return `contextual (${m.source})`;
    case 'transformed': return `transformed (${m.propertyColumn} via ${truncate(m.transform, 18)})`;
    case 'computed':    return `computed (${truncate(m.expression, 28)})`;
  }
}

function summarizeIdentity(s: IdentityStrategy | undefined): string {
  if (!s) return 'none';
  const fields = s.fields && s.fields.length > 0 ? ` (${s.fields.join(', ')})` : '';
  return `${s.kind}${fields}`;
}

function summarizeRole(r: RoleAwareness | undefined): string {
  if (!r) return 'none';
  const parts: string[] = [];
  if (r.identityField) parts.push(`identity: ${r.identityField}`);
  if (r.titleField)    parts.push(`title: ${r.titleField}`);
  if (r.semanticRoles && Object.keys(r.semanticRoles).length > 0) {
    parts.push(`${Object.keys(r.semanticRoles).length} semantic role${Object.keys(r.semanticRoles).length === 1 ? '' : 's'}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function truncate(s: string | undefined | null, n: number): string {
  if (!s) return '';
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

function truncateJson(obj: Record<string, unknown> | unknown): string {
  try {
    const s = JSON.stringify(obj);
    return truncate(s, 40);
  } catch {
    return '{…}';
  }
}

// ────────────────────────────────────────────────────────────────────
// FETCH — single contract by versionId
// ────────────────────────────────────────────────────────────────────

async function fetchContract(actionTypeId: string, versionId: string): Promise<ConnectorContract> {
  const url = `/api/actiontypes/${encodeURIComponent(actionTypeId)}/contract?versionId=${encodeURIComponent(versionId)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ────────────────────────────────────────────────────────────────────
// STYLES — inline mirror del pattern de VersionHistoryPanel
// ────────────────────────────────────────────────────────────────────

const styles: Record<string, CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    padding: 24,
  },
  card: {
    background: 'var(--ws-bg, #ffffff)',
    color: 'var(--ws-text-primary, #1f2328)',
    width: '100%',
    maxWidth: 720,
    maxHeight: '80vh',
    borderRadius: 8,
    boxShadow: '0 12px 48px rgba(0, 0, 0, 0.18)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    padding: '16px 20px',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.06))',
    flexShrink: 0,
  },
  title: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--ws-text-primary, #1f2328)',
    marginBottom: 6,
  },
  headerVersions: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  subtitle: {
    fontSize: 11,
    color: 'var(--ws-text-tertiary, #8b949e)',
    marginLeft: 12,
    fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
  },
  closeBtn: {
    background: 'transparent',
    border: 'none',
    color: 'var(--ws-text-secondary, #57606a)',
    cursor: 'pointer',
    padding: 4,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    transition: 'background 0.15s',
  },

  body: {
    overflowY: 'auto',
    flex: 1,
    padding: '16px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },

  empty: {
    padding: '32px 16px',
    textAlign: 'center',
    fontSize: 13,
    color: 'var(--ws-text-tertiary, #8b949e)',
  },
  error: {
    padding: '12px 16px',
    background: 'rgba(218, 54, 51, 0.08)',
    border: '1px solid rgba(218, 54, 51, 0.2)',
    borderRadius: 6,
    color: '#cf222e',
    fontSize: 13,
  },

  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--ws-text-secondary, #57606a)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  sectionCount: {
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
    fontSize: 10,
    fontWeight: 600,
    padding: '1px 6px',
    borderRadius: 8,
    fontVariantNumeric: 'tabular-nums',
  },

  scalarRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.04))',
    borderRadius: 6,
    fontSize: 13,
    fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
  },
  scalarFrom: {
    color: 'var(--ws-text-secondary, #57606a)',
    textDecoration: 'line-through',
    textDecorationColor: 'rgba(207, 34, 46, 0.5)',
  },
  scalarTo: {
    color: '#1a7f37',
    fontWeight: 500,
  },

  bucket: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  bucketLabel: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--ws-text-tertiary, #8b949e)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    paddingLeft: 4,
  },

  itemAdded: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    background: 'rgba(26, 127, 55, 0.08)',
    borderLeft: '2px solid #1a7f37',
    borderRadius: '0 4px 4px 0',
    fontSize: 12,
    color: '#1a7f37',
  },
  itemRemoved: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    background: 'rgba(207, 34, 46, 0.08)',
    borderLeft: '2px solid #cf222e',
    borderRadius: '0 4px 4px 0',
    fontSize: 12,
    color: '#cf222e',
  },
  itemChanged: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    background: 'rgba(154, 103, 0, 0.08)',
    borderLeft: '2px solid #9a6700',
    borderRadius: '0 4px 4px 0',
    fontSize: 12,
    color: 'var(--ws-text-primary, #1f2328)',
    flexWrap: 'wrap',
  },
  itemKey: {
    fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
    fontWeight: 500,
    flexShrink: 0,
  },
  itemDetail: {
    color: 'var(--ws-text-secondary, #57606a)',
    fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
    fontSize: 11,
    flexGrow: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  itemChangeFlow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexGrow: 1,
    minWidth: 0,
    fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)',
    fontSize: 11,
  },
  itemBefore: {
    color: 'var(--ws-text-secondary, #57606a)',
    textDecoration: 'line-through',
    textDecorationColor: 'rgba(207, 34, 46, 0.4)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  itemAfter: {
    color: '#1a7f37',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },

  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8,
    padding: '12px 20px',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.06))',
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.02))',
    flexShrink: 0,
  },
  btnSecondary: {
    background: 'transparent',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.15))',
    color: 'var(--ws-text-primary, #1f2328)',
    padding: '6px 14px',
    borderRadius: 6,
    fontSize: 13,
    fontWeight: 500,
    cursor: 'pointer',
  },
  btnPrimary: {
    background: '#2d72d2',
    border: '1px solid #215db0',
    color: '#ffffff',
    padding: '6px 14px',
    borderRadius: 6,
    fontSize: 13,
    fontWeight: 500,
    cursor: 'pointer',
  },
};
