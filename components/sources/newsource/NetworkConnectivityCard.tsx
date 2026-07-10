// components/sources/newsource/NetworkConnectivityCard.tsx
//
// Step 3 · Network connectivity card — Foundry-style Network Egress
// Policies, generic across ALL sources (not just REST API's "egress
// domains"). Governance/traceability only: declares which host:port a
// source is allowed to reach. There is no proxy/agent enforcing this yet,
// so it never blocks "Save and continue" — mirrors dataProtectionCard's
// read-only-ish placement but is interactive (fetch + select + create).
//
// Mirrors WarehouseDestinationCard.tsx's structure: fetch-on-mount, local
// `open` panel state, a picker modal, and a create modal reused from a
// dedicated component.

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { IntegrationRegistry, type EgressConnectionType } from '@/app/(app)/[slug]/integraciones/lib/registry';
import RequestEgressPolicyModal from './RequestEgressPolicyModal';
import EgressPolicyPickerModal from './EgressPolicyPickerModal';

export interface EgressPolicy {
  id: string;
  connection_type: 'direct_connection' | 'agent_proxy' | 'private_link' | 'bucket_endpoint';
  description: string;
  address_type: 'dns' | 'ip';
  address: string;
  port_mode: 'single' | 'range';
  port_start: number;
  port_end: number | null;
  advanced_settings: Record<string, any>;
  status: 'pending' | 'approved' | 'revoked' | 'paused';
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
}

interface Props {
  integrationId: string;
  credentials: Record<string, any>;
  value: EgressPolicy[];
  onChange: (v: EgressPolicy[]) => void;
}

interface Suggestion { address: string; port: number }

// A localhost / private-range / .local address can never be reached by
// Foundry-style Direct Connection — it's precisely the on-prem case Agent
// Proxy exists for (e.g. the user's own local Kafka at localhost:9092).
// Best-effort heuristic, not exhaustive (VPN-only ranges, etc. aren't covered).
function isPrivateAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a === 'localhost' || a === '127.0.0.1' || a === '::1' || a.endsWith('.local')) return true;
  const m = a.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const o1 = Number(m[1]);
  const o2 = Number(m[2]);
  return o1 === 10 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168);
}

// Best-effort host:port extraction per source shape. Starts tuned for Kafka
// (the concrete driver for this card); other sources fall back to a
// generic url/host+port guess, or no suggestion at all — the user can
// always add a policy manually via "Request egress policy".
function extractHostPorts(integrationId: string, credentials: Record<string, any>): Suggestion[] {
  const out: Suggestion[] = [];
  const pushHostPort = (raw: string) => {
    const s = String(raw || '').trim();
    const m = s.match(/^([^:/\s]+):(\d{1,5})$/);
    if (m) out.push({ address: m[1], port: Number(m[2]) });
  };

  if (integrationId === 'kafka') {
    const list = Array.isArray(credentials.bootstrapServers) ? credentials.bootstrapServers : [];
    list.forEach((s: any) => pushHostPort(s));
  } else if (typeof credentials.url === 'string' && credentials.url) {
    try {
      const u = new URL(/^\w+:\/\//.test(credentials.url) ? credentials.url : `https://${credentials.url}`);
      const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : u.protocol === 'http:' ? 80 : null);
      if (u.hostname && port) out.push({ address: u.hostname, port });
    } catch { /* not a parseable URL — skip */ }
  } else if (credentials.host && credentials.port) {
    pushHostPort(`${credentials.host}:${credentials.port}`);
  }

  // De-dupe by address:port.
  const seen = new Set<string>();
  return out.filter((s) => {
    const key = `${s.address}:${s.port}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const CONNECTION_TYPE_LABELS: Record<EgressConnectionType, string> = {
  direct_connection: 'Direct connection',
  agent_proxy: 'Agent proxy',
  private_link: 'Private link',
  bucket_endpoint: 'Bucket endpoint',
};

const STATUS_COLOR: Record<EgressPolicy['status'], string> = {
  approved: '#238551',
  pending: '#c87619',
  revoked: '#cd4246',
  paused: '#8a9ba8',
};
const STATUS_LABEL: Record<EgressPolicy['status'], string> = {
  approved: 'Approved',
  pending: 'Pending approval',
  revoked: 'Revoked',
  paused: 'Paused',
};

export default function NetworkConnectivityCard({ integrationId, credentials, value, onChange }: Props) {
  const [policies, setPolicies] = useState<EgressPolicy[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestPrefill, setRequestPrefill] = useState<Suggestion | null>(null);
  const [requestPrefillType, setRequestPrefillType] = useState<EgressConnectionType>('direct_connection');

  const loadPolicies = useCallback(async () => {
    try {
      const r = await fetch('/api/egress-policies');
      const d = await r.json();
      setPolicies(Array.isArray(d?.policies) ? d.policies : []);
      setLoadError(false);
    } catch {
      setPolicies([]);
      setLoadError(true);
    }
  }, []);

  useEffect(() => { loadPolicies(); }, [loadPolicies]);

  const suggestions = extractHostPorts(integrationId, credentials);
  const supportedTypes = IntegrationRegistry.getSupportedEgressPolicyTypes(integrationId);
  const selectedIds = new Set(value.map((p) => p.id));

  const isCovered = (s: Suggestion) =>
    value.some((p) => p.address === s.address && p.port_start <= s.port && (p.port_end ?? p.port_start) >= s.port);

  // A localhost/private address can never be reached via Direct Connection —
  // suggest Agent Proxy instead when this source realistically supports it.
  const suggestedType = (s: Suggestion): EgressConnectionType =>
    isPrivateAddress(s.address) && supportedTypes.includes('agent_proxy') ? 'agent_proxy' : 'direct_connection';

  const addPolicy = (p: EgressPolicy) => {
    if (selectedIds.has(p.id)) return;
    onChange([...value, p]);
  };
  const removePolicy = (id: string) => onChange(value.filter((p) => p.id !== id));

  const openRequestFor = (s: Suggestion | null) => {
    setRequestPrefill(s);
    setRequestPrefillType(s ? suggestedType(s) : 'direct_connection');
    setRequestOpen(true);
  };

  const onCreated = (p: EgressPolicy) => {
    setPolicies((prev) => (prev ? [p, ...prev] : [p]));
    addPolicy(p);
    setRequestOpen(false);
  };

  const portLabel = (p: EgressPolicy) => (p.port_mode === 'range' && p.port_end ? `${p.port_start}-${p.port_end}` : `${p.port_start}`);

  return (
    <div className={styles.wizCard}>
      <div className={styles.wizCardHeaderRow}>
        <span className={styles.wizCardHeaderIcon}>{renderIconByName('globe-network', 18, '#2d72d2')}</span>
        <h4 className={styles.wizCardHeading}>Policies</h4>
      </div>

      <p style={D.intro}>
        Las <b>Network Egress Policies</b> documentan qué tráfico saliente ampara esta conexión —
        gobernanza y trazabilidad sobre el dato, no un firewall en vivo todavía.
      </p>

      {/* ── Selected policies ── */}
      {value.length > 0 && (
        <div style={D.chipsRow}>
          {value.map((p) => (
            <div key={p.id} style={D.chip}>
              <span style={{ ...D.chipDot, background: STATUS_COLOR[p.status] }} />
              <span style={D.chipLabel}>
                {p.address} (Port {portLabel(p)})
                {p.connection_type === 'agent_proxy' && p.advanced_settings?.agentName ? ` via ${p.advanced_settings.agentName}` : ''}
              </span>
              <span style={{ ...D.chipStatus, color: STATUS_COLOR[p.status] }}>{STATUS_LABEL[p.status]}</span>
              <button type="button" style={D.chipRemove} onClick={() => removePolicy(p.id)} aria-label="Quitar">
                {renderIconByName('cross', 12, 'var(--ws-text-tertiary,#8b949e)')}
              </button>
            </div>
          ))}
        </div>
      )}

      <div style={D.actionsRow}>
        <button type="button" style={D.btnSecondary} onClick={() => setPickerOpen(true)}>
          {renderIconByName('plus', 13, 'currentColor')}
          Add existing policy
        </button>
        <button type="button" style={D.btnSecondary} onClick={() => openRequestFor(null)}>
          {renderIconByName('cog', 13, 'currentColor')}
          Request egress policy
        </button>
      </div>

      {/* ── Suggested policies (derived from the connection fields already typed) ── */}
      {suggestions.length > 0 && (
        <div style={D.suggestedBox}>
          <div style={D.suggestedHeading}>Suggested network egress policies</div>
          <p style={D.suggestedHint}>Detectadas a partir de los datos de conexión ingresados arriba.</p>
          {suggestions.map((s) => {
            const covered = isCovered(s);
            const type = suggestedType(s);
            return (
              <div key={`${s.address}:${s.port}`} style={D.suggestedRow}>
                <div>
                  <div style={D.suggestedAddr}>{s.address} (Port {s.port})</div>
                  <span style={D.suggestedTag}>{CONNECTION_TYPE_LABELS[type]}</span>
                </div>
                {covered ? (
                  <span style={D.coveredTag}>{renderIconByName('tick-circle', 13, '#238551')} Cubierta</span>
                ) : (
                  <button type="button" style={D.btnGhost} onClick={() => openRequestFor(s)}>
                    Self-approve new policy
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {loadError && <div style={D.errorHint}>No se pudieron cargar las policies existentes del workspace.</div>}

      {pickerOpen && (
        <EgressPolicyPickerModal
          policies={policies ?? []}
          selectedIds={selectedIds}
          onClose={() => setPickerOpen(false)}
          onConfirm={(picked) => { picked.forEach(addPolicy); setPickerOpen(false); }}
        />
      )}

      {requestOpen && (
        <RequestEgressPolicyModal
          prefillAddress={requestPrefill?.address ?? ''}
          prefillPort={requestPrefill?.port ?? null}
          initialConnectionType={requestPrefillType}
          supportedTypes={supportedTypes}
          onCancel={() => setRequestOpen(false)}
          onCreated={onCreated}
        />
      )}
    </div>
  );
}

const D: Record<string, React.CSSProperties> = {
  intro: { fontSize: 12.5, lineHeight: 1.55, color: 'var(--ws-text-tertiary, #5c7080)', margin: '0 0 14px' },
  chipsRow: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 },
  chip: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--ws-bg, rgba(127,127,127,0.06))', border: '1px solid var(--ws-border, rgba(127,127,127,0.2))', borderRadius: 4, padding: '7px 10px' },
  chipDot: { width: 7, height: 7, borderRadius: '50%', flexShrink: 0 },
  chipLabel: { fontSize: 12.5, fontFamily: 'ui-monospace, Menlo, monospace', color: 'var(--ws-text, #1c2127)' },
  chipStatus: { fontSize: 11, fontWeight: 600, marginLeft: 'auto' },
  chipRemove: { display: 'flex', background: 'transparent', border: 'none', cursor: 'pointer', padding: 2, borderRadius: 3 },
  actionsRow: { display: 'flex', gap: 8, marginBottom: 4 },
  btnSecondary: { display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', border: '1px solid var(--ws-border, #dce0e5)', borderRadius: 3, padding: '7px 12px', fontSize: 12.5, fontWeight: 600, color: 'var(--ws-text, #1c2127)', cursor: 'pointer' },
  btnGhost: { background: 'transparent', border: '1px solid #2d72d2', color: '#2d72d2', borderRadius: 3, padding: '5px 10px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
  suggestedBox: { marginTop: 14, background: 'var(--ws-bg, rgba(127,127,127,0.04))', border: '1px dashed var(--ws-border, rgba(127,127,127,0.25))', borderRadius: 4, padding: '12px 14px' },
  suggestedHeading: { fontSize: 12.5, fontWeight: 700, color: 'var(--ws-text, #1c2127)' },
  suggestedHint: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8a9ba8)', margin: '2px 0 10px' },
  suggestedRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '7px 0', borderTop: '1px solid var(--ws-border, rgba(127,127,127,0.15))' },
  suggestedAddr: { fontSize: 12.5, fontFamily: 'ui-monospace, Menlo, monospace', color: 'var(--ws-text, #1c2127)' },
  suggestedTag: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8a9ba8)', background: 'var(--ws-bg-elevated, rgba(127,127,127,0.1))', borderRadius: 3, padding: '1px 6px', marginTop: 3, display: 'inline-block' },
  coveredTag: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: '#238551' },
  errorHint: { fontSize: 11.5, color: '#cd4246', marginTop: 10 },
};
