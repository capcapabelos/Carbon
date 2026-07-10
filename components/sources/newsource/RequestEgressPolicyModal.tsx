'use client';
// ============================================================================
// components/sources/newsource/RequestEgressPolicyModal.tsx
// ============================================================================
// "Request egress policy" — 2-step modal mirroring Foundry's "Configure
// egress" → "Configure permissions" flow. Only 'Direct connection' has a
// form in this pass; the other 3 policy types are reserved in the schema
// but shown disabled here ("Próximamente").
//
// onSubmit POSTs to /api/egress-policies; the server decides the resulting
// status (self-approved for owner/admin, 'pending' otherwise) — the modal
// just reports back whichever policy row came back.
// ============================================================================
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { EgressPolicy } from './NetworkConnectivityCard';
import type { EgressConnectionType } from '@/app/(app)/[slug]/integraciones/lib/registry';

const ACCENT = '#2d72d2';
const GREEN = '#238551';
const GREEN_HOVER = '#1c6e42';

function Bp({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />;
}

interface Props {
  prefillAddress?: string;
  prefillPort?: number | null;
  /** Smart default for the "How to reach an address" dropdown — e.g. Agent proxy when the suggested address is localhost/private. */
  initialConnectionType?: EgressConnectionType;
  /** Which connection types this source realistically supports — see IntegrationRegistry.getSupportedEgressPolicyTypes. Defaults to Direct Connection only. */
  supportedTypes?: EgressConnectionType[];
  onCancel: () => void;
  onCreated: (policy: EgressPolicy) => void;
}

const CONNECTION_TYPE_LABELS: Record<EgressConnectionType, string> = {
  direct_connection: 'Direct connection',
  agent_proxy: 'Agent proxy',
  private_link: 'Private link',
  bucket_endpoint: 'Bucket endpoint',
};
const ALL_CONNECTION_TYPES: EgressConnectionType[] = ['direct_connection', 'agent_proxy', 'private_link', 'bucket_endpoint'];

export default function RequestEgressPolicyModal({ prefillAddress = '', prefillPort = null, initialConnectionType = 'direct_connection', supportedTypes = ['direct_connection'], onCancel, onCreated }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [connectionType, setConnectionType] = useState<EgressConnectionType>(
    supportedTypes.includes(initialConnectionType) ? initialConnectionType : 'direct_connection',
  );
  const [description, setDescription] = useState('');
  const [addressType, setAddressType] = useState<'dns' | 'ip'>('dns');
  const [address, setAddress] = useState(prefillAddress);
  const [portMode, setPortMode] = useState<'single' | 'range'>('single');
  const [portStart, setPortStart] = useState(prefillPort ? String(prefillPort) : '');
  const [portEnd, setPortEnd] = useState('');
  const [agentName, setAgentName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedAddress = address.trim();
  const trimmedDescription = description.trim();
  const trimmedAgentName = agentName.trim();
  const portStartNum = Number(portStart);
  const portEndNum = Number(portEnd);
  const step1Valid =
    !!trimmedDescription &&
    !!trimmedAddress &&
    Number.isFinite(portStartNum) && portStartNum >= 1 && portStartNum <= 65535 &&
    (portMode === 'single' || (Number.isFinite(portEndNum) && portEndNum >= portStartNum && portEndNum <= 65535)) &&
    (connectionType !== 'agent_proxy' || !!trimmedAgentName);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/egress-policies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectionType,
          description: trimmedDescription,
          addressType,
          address: trimmedAddress,
          portMode,
          portStart: portStartNum,
          portEnd: portMode === 'range' ? portEndNum : undefined,
          advancedSettings: connectionType === 'agent_proxy' ? { agentName: trimmedAgentName } : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data?.message || 'No se pudo crear la policy'); return; }
      const policy: EgressPolicy = data.policy;
      toast.success(
        policy.status === 'approved' ? 'Egress policy aprobada' : 'Egress policy solicitada',
        { description: policy.status === 'approved' ? 'Se auto-aprobó y quedó lista para usar.' : 'Queda pendiente de aprobación por un owner/admin.' },
      );
      onCreated(policy);
    } catch (e: any) {
      setError(e?.message || 'No se pudo crear la policy');
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (!busy) onCancel(); }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div style={S.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <style>{MODAL_CSS}</style>
      <div style={S.modal} onKeyDown={onKeyDown}>
        <div style={S.header}>
          <h2 style={S.title}>Request egress policy</h2>
          <button className="repm-close" style={S.closeBtn} onClick={onCancel} disabled={busy} aria-label="Close">
            <Bp name="cross" size={16} color="var(--ws-text-tertiary,#8b949e)" />
          </button>
        </div>
        <p style={S.subtitle}>Policies must be applied to sources in Data Connection to take effect.</p>

        <div style={S.stepsRow}>
          <div style={{ ...S.stepPill, ...(step === 1 ? S.stepPillActive : {}) }}>1. Configure egress</div>
          <div style={{ ...S.stepPill, ...(step === 2 ? S.stepPillActive : {}) }}>2. Configure permissions</div>
        </div>

        <div style={S.body}>
          {step === 1 ? (
            <>
              <div style={S.field}>
                <label style={S.label}>How to reach an address</label>
                <select
                  value={connectionType}
                  disabled={busy}
                  style={S.select}
                  onChange={(e) => setConnectionType(e.target.value as EgressConnectionType)}
                >
                  {ALL_CONNECTION_TYPES.map((t) => {
                    const enabled = supportedTypes.includes(t);
                    return (
                      <option key={t} value={t} disabled={!enabled}>
                        {CONNECTION_TYPE_LABELS[t]}{enabled ? '' : ' — próximamente'}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div style={S.field}>
                <label style={S.label}>Description<span style={S.req}>*</span></label>
                <input
                  autoFocus
                  value={description}
                  disabled={busy}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Local Kafka broker for testing"
                  style={S.input}
                />
              </div>

              <div style={S.fieldRow}>
                <div style={{ ...S.field, flex: '0 0 90px' }}>
                  <label style={S.label}>Type</label>
                  <select value={addressType} disabled={busy} onChange={(e) => setAddressType(e.target.value as 'dns' | 'ip')} style={S.select}>
                    <option value="dns">DNS</option>
                    <option value="ip">IP</option>
                  </select>
                </div>
                <div style={{ ...S.field, flex: 1 }}>
                  <label style={S.label}>Address<span style={S.req}>*</span></label>
                  <input
                    value={address}
                    disabled={busy}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. localhost"
                    style={S.input}
                  />
                </div>
              </div>

              <div style={S.fieldRow}>
                <div style={{ ...S.field, flex: '0 0 110px' }}>
                  <label style={S.label}>Port number</label>
                  <select value={portMode} disabled={busy} onChange={(e) => setPortMode(e.target.value as 'single' | 'range')} style={S.select}>
                    <option value="single">Single port</option>
                    <option value="range">Range</option>
                  </select>
                </div>
                <div style={{ ...S.field, flex: 1 }}>
                  <label style={S.label}>&nbsp;</label>
                  <input
                    value={portStart}
                    disabled={busy}
                    onChange={(e) => setPortStart(e.target.value.replace(/\D/g, ''))}
                    placeholder="9092"
                    style={S.input}
                  />
                </div>
                {portMode === 'range' && (
                  <div style={{ ...S.field, flex: 1 }}>
                    <label style={S.label}>&nbsp;</label>
                    <input
                      value={portEnd}
                      disabled={busy}
                      onChange={(e) => setPortEnd(e.target.value.replace(/\D/g, ''))}
                      placeholder="9099"
                      style={S.input}
                    />
                  </div>
                )}
              </div>

              {connectionType === 'agent_proxy' && (
                <div style={S.field}>
                  <label style={S.label}>Agent(s)<span style={S.req}>*</span></label>
                  <input
                    value={agentName}
                    disabled={busy}
                    onChange={(e) => setAgentName(e.target.value)}
                    placeholder="e.g. agente-oficina-local"
                    style={S.input}
                  />
                  <span style={S.hint}>
                    Nombre del agente que corre en tu red privada y reenvía el tráfico hacia el address:puerto de arriba.
                    Sin registro real todavía — solo documenta cuál agente ampara esta policy.
                  </span>
                </div>
              )}
            </>
          ) : (
            <div style={S.field}>
              <label style={S.label}>Permisos</label>
              <div style={S.hint}>
                Visible para todo el workspace. La aprobación la puede dar cualquier owner/admin —
                si tu rol ya tiene ese nivel, la policy queda <b style={{ color: GREEN }}>aprobada</b> al crearla.
              </div>
            </div>
          )}

          {error && (
            <div style={S.error}>
              <Bp name="error" size={13} color="#f85149" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div style={S.footer}>
          <button className="repm-cancel" style={S.cancelBtn} onClick={onCancel} disabled={busy}>Cancel</button>
          {step === 1 ? (
            <button
              className="repm-next"
              style={{ ...S.createBtn, ...(step1Valid ? {} : S.createBtnDisabled) }}
              disabled={!step1Valid}
              onClick={() => setStep(2)}
            >
              Next
            </button>
          ) : (
            <>
              <button className="repm-cancel" style={S.cancelBtn} onClick={() => setStep(1)} disabled={busy}>Back</button>
              <button className="repm-create" style={{ ...S.createBtn, ...(busy ? S.createBtnDisabled : {}) }} disabled={busy} onClick={submit}>
                {busy ? 'Creando…' : 'Create policy'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const S: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(1.5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 20 },
  modal: { width: 560, maxWidth: '100%', maxHeight: '90vh', overflow: 'auto', background: 'var(--ws-chrome, #252d38)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, boxShadow: '0 24px 64px rgba(0,0,0,0.55)', color: 'var(--ws-text, #f5f5f7)', padding: '16px 22px 14px' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  title: { fontSize: 17, fontWeight: 700, margin: 0, letterSpacing: '-0.02em' },
  closeBtn: { background: 'transparent', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 2, display: 'flex', flexShrink: 0, marginTop: -2 },
  subtitle: { fontSize: 12, lineHeight: 1.45, color: 'var(--ws-text-tertiary, #8b949e)', margin: '5px 0 0' },
  stepsRow: { display: 'flex', gap: 8, marginTop: 14 },
  stepPill: { fontSize: 11.5, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.1))', borderRadius: 20, padding: '4px 12px' },
  stepPillActive: { color: '#fff', background: ACCENT, borderColor: ACCENT },
  body: { marginTop: 14, display: 'flex', flexDirection: 'column', gap: 11 },
  field: { display: 'flex', flexDirection: 'column', gap: 5 },
  fieldRow: { display: 'flex', gap: 10 },
  label: { fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #f5f5f7)' },
  req: { color: ACCENT, marginLeft: 2 },
  input: { background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, color: 'inherit', fontSize: 13, padding: '7px 10px', outline: 'none' },
  select: { background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 3, color: 'inherit', fontSize: 13, padding: '7px 10px', outline: 'none' },
  hint: { fontSize: 11.5, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  error: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: '#f85149', background: '#f8514915', border: '1px solid #f8514933', borderRadius: 3, padding: '7px 10px' },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 15 },
  cancelBtn: { background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.14))', borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '7px 15px', cursor: 'pointer' },
  createBtn: { background: GREEN, color: '#fff', border: `1px solid ${GREEN}`, borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '7px 17px', cursor: 'pointer' },
  createBtnDisabled: { opacity: 0.45, cursor: 'not-allowed' },
};

const MODAL_CSS = `
.repm-close:hover:not(:disabled) { background: rgba(255,255,255,0.08); }
.repm-cancel:hover:not(:disabled) { background: rgba(255,255,255,0.06); }
.repm-create:hover:not(:disabled) { background: ${GREEN_HOVER}; border-color: ${GREEN_HOVER}; }
.repm-next:hover:not(:disabled) { filter: brightness(1.1); }
`;
