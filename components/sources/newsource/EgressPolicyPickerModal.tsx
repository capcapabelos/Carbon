'use client';
// ============================================================================
// components/sources/newsource/EgressPolicyPickerModal.tsx
// ============================================================================
// "Search egress policies" — status-tabbed picker (Approved / Pending
// approval / Revoked / Paused), mirroring Foundry's picker. Multi-select
// via checkboxes + "Confirm selection". Only 'approved' rows are
// selectable — everything else is shown for visibility but disabled, with
// a short note (no separate reviewer UI in this pass; see PATCH
// /api/egress-policies/[id] for the approve/revoke/pause actions, wired
// to a future "manage policies" surface, not this modal).
// ============================================================================
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { EgressPolicy } from './NetworkConnectivityCard';

function Bp({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />;
}

const TABS: { id: EgressPolicy['status']; label: string }[] = [
  { id: 'approved', label: 'Approved' },
  { id: 'pending', label: 'Pending approval' },
  { id: 'revoked', label: 'Revoked' },
  { id: 'paused', label: 'Paused' },
];

const STATUS_COLOR: Record<EgressPolicy['status'], string> = {
  approved: '#238551',
  pending: '#c87619',
  revoked: '#cd4246',
  paused: '#8a9ba8',
};

interface Props {
  policies: EgressPolicy[];
  selectedIds: Set<string>;
  onClose: () => void;
  onConfirm: (picked: EgressPolicy[]) => void;
}

export default function EgressPolicyPickerModal({ policies, selectedIds, onClose, onConfirm }: Props) {
  const [tab, setTab] = useState<EgressPolicy['status']>('approved');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const counts = useMemo(() => {
    const c: Record<string, number> = { approved: 0, pending: 0, revoked: 0, paused: 0 };
    policies.forEach((p) => { c[p.status] = (c[p.status] ?? 0) + 1; });
    return c;
  }, [policies]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return policies
      .filter((p) => p.status === tab)
      .filter((p) => !q || p.address.toLowerCase().includes(q) || p.description.toLowerCase().includes(q));
  }, [policies, tab, query]);

  const toggle = (p: EgressPolicy) => {
    if (p.status !== 'approved' || selectedIds.has(p.id)) return;
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
      return next;
    });
  };

  const confirm = () => {
    const chosen = policies.filter((p) => picked.has(p.id));
    onConfirm(chosen);
  };

  const portLabel = (p: EgressPolicy) => (p.port_mode === 'range' && p.port_end ? `${p.port_start}-${p.port_end}` : `${p.port_start}`);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div style={S.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{MODAL_CSS}</style>
      <div style={S.modal}>
        <div style={S.searchRow}>
          <Bp name="search" size={15} color="var(--ws-text-tertiary,#8b949e)" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search egress policies…"
            style={S.searchInput}
          />
          <button className="epm-close" style={S.closeBtn} onClick={onClose} aria-label="Close">
            <Bp name="cross" size={16} color="var(--ws-text-tertiary,#8b949e)" />
          </button>
        </div>

        <div style={S.content}>
          <div style={S.sidebar}>
            {TABS.map((t) => (
              <button
                key={t.id}
                className="epm-tab"
                style={{ ...S.tabBtn, ...(tab === t.id ? S.tabBtnActive : {}) }}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                <span style={S.tabCount}>{counts[t.id] ?? 0}</span>
              </button>
            ))}
          </div>

          <div style={S.list}>
            {filtered.length === 0 && (
              <div style={S.empty}>No hay policies en estado &ldquo;{TABS.find((t) => t.id === tab)?.label}&rdquo;.</div>
            )}
            {filtered.map((p) => {
              const alreadySelected = selectedIds.has(p.id);
              const selectable = p.status === 'approved' && !alreadySelected;
              const checked = picked.has(p.id) || alreadySelected;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="epm-row"
                  style={{ ...S.row, ...(selectable ? {} : S.rowDisabled) }}
                  onClick={() => toggle(p)}
                  disabled={!selectable}
                >
                  <span style={{ ...S.checkbox, ...(checked ? S.checkboxChecked : {}) }}>
                    {checked && <Bp name="tick" size={11} color="#fff" />}
                  </span>
                  <Bp name="globe-network" size={16} color="var(--ws-text-tertiary,#8b949e)" />
                  <div style={S.rowMain}>
                    <div style={S.rowAddr}>
                      {p.address} (Port {portLabel(p)})
                      {p.connection_type === 'agent_proxy' && p.advanced_settings?.agentName ? ` via ${p.advanced_settings.agentName}` : ''}
                    </div>
                    <div style={S.rowDesc}>{p.description}</div>
                  </div>
                  <span style={{ ...S.statusBadge, color: STATUS_COLOR[p.status], borderColor: STATUS_COLOR[p.status] }}>
                    {alreadySelected ? 'Ya agregada' : p.status}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={S.footer}>
          <span style={S.footerHint}>Solo policies <b>Approved</b> pueden adjuntarse a un source.</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="epm-cancel" style={S.cancelBtn} onClick={onClose}>Cancel</button>
            <button
              className="epm-confirm"
              style={{ ...S.confirmBtn, ...(picked.size === 0 ? S.confirmBtnDisabled : {}) }}
              disabled={picked.size === 0}
              onClick={confirm}
            >
              Confirm selection
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const ACCENT = '#2d72d2';
const GREEN = '#238551';
const GREEN_HOVER = '#1c6e42';

const S: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(1.5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 20 },
  modal: { width: 640, maxWidth: '100%', maxHeight: '82vh', display: 'flex', flexDirection: 'column', background: 'var(--ws-chrome, #252d38)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 4, boxShadow: '0 24px 64px rgba(0,0,0,0.55)', color: 'var(--ws-text, #f5f5f7)' },
  searchRow: { display: 'flex', alignItems: 'center', gap: 9, padding: '12px 16px', borderBottom: '1px solid var(--ws-border-strong, rgba(255,255,255,0.1))' },
  searchInput: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 13.5 },
  closeBtn: { display: 'flex', background: 'transparent', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 2 },
  content: { display: 'flex', flex: 1, minHeight: 260, overflow: 'hidden' },
  sidebar: { width: 170, flexShrink: 0, borderRight: '1px solid var(--ws-border-strong, rgba(255,255,255,0.1))', padding: '8px 6px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' },
  tabBtn: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: 'transparent', border: 'none', borderRadius: 3, padding: '7px 10px', fontSize: 12.5, color: 'var(--ws-text-secondary, #c9d1d9)', cursor: 'pointer', textAlign: 'left' },
  tabBtnActive: { background: 'rgba(45,114,210,0.16)', color: '#fff', fontWeight: 600 },
  tabCount: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  list: { flex: 1, overflowY: 'auto', padding: 8 },
  empty: { fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', padding: '20px 10px', textAlign: 'center' },
  row: { display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: 'transparent', border: 'none', borderRadius: 4, padding: '8px 10px', cursor: 'pointer', textAlign: 'left' },
  rowDisabled: { opacity: 0.55, cursor: 'not-allowed' },
  rowMain: { flex: 1, minWidth: 0 },
  rowAddr: { fontSize: 12.5, fontFamily: 'ui-monospace, Menlo, monospace', color: 'var(--ws-text, #f5f5f7)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  rowDesc: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  checkbox: { width: 15, height: 15, flexShrink: 0, borderRadius: 3, border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.25))', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { background: ACCENT, borderColor: ACCENT },
  statusBadge: { fontSize: 10, fontWeight: 600, textTransform: 'capitalize', border: '1px solid', borderRadius: 20, padding: '2px 8px', flexShrink: 0 },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 16px', borderTop: '1px solid var(--ws-border-strong, rgba(255,255,255,0.1))' },
  footerHint: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' },
  cancelBtn: { background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.14))', borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '6px 14px', cursor: 'pointer' },
  confirmBtn: { background: GREEN, color: '#fff', border: `1px solid ${GREEN}`, borderRadius: 3, fontSize: 12.5, fontWeight: 600, padding: '6px 16px', cursor: 'pointer' },
  confirmBtnDisabled: { opacity: 0.45, cursor: 'not-allowed' },
};

const MODAL_CSS = `
.epm-close:hover { background: rgba(255,255,255,0.08); }
.epm-tab:hover { background: rgba(255,255,255,0.05); }
.epm-row:hover:not(:disabled) { background: rgba(255,255,255,0.05); }
.epm-cancel:hover { background: rgba(255,255,255,0.06); }
.epm-confirm:hover:not(:disabled) { background: ${GREEN_HOVER}; border-color: ${GREEN_HOVER}; }
`;
