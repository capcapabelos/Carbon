// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/TrackingSection.tsx
// Position tracking sources management in Model Manager sidebar.
//
// Shows: list of sources, add source wizard, resolution rules,
//        webhook URLs, adapter-specific config forms.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import styles from './modelmanager.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface PositionSource {
  id: string;
  name: string;
  description: string;
  adapter_type: string;
  config: Record<string, any>;
  field_mapping: Record<string, string>;
  webhook_url: string;
  webhook_secret: string;
  active: boolean;
  last_event_at: string | null;
  event_count: number;
  created_at: string;
}

interface ResolutionRule {
  id: string;
  source_id: string;
  object_type_id: string;
  match_property: string;
  match_field: string;
  transform: string | null;
  priority: number;
  object_types?: { id: string; name: string; color: string };
}

interface ObjectTypeRef {
  id: string;
  name: string;
  color: string;
}

// ─────────────────────────────────────────────────────────────────
// ADAPTER METADATA (mirrors api-positions-route ADAPTER_REGISTRY)
// ─────────────────────────────────────────────────────────────────

const ADAPTERS: Record<string, { name: string; icon: string; category: string; description: string }> = {
  gps_tracker:    { name: 'GPS Tracker',        icon: '📡', category: 'Vehicle',   description: 'Generic GPS tracker API' },
  ais:            { name: 'AIS Marine',          icon: '🚢', category: 'Maritime',  description: 'Vessel tracking via AIS' },
  adsb:           { name: 'ADS-B / OpenSky',     icon: '✈️', category: 'Aviation',  description: 'Aircraft tracking' },
  traccar:        { name: 'Traccar',             icon: '🗺️', category: 'Vehicle',   description: 'Open-source fleet tracker' },
  mqtt:           { name: 'MQTT Broker',         icon: '📶', category: 'IoT',       description: 'IoT device tracking' },
  owntracks:      { name: 'OwnTracks',           icon: '📱', category: 'Personal',  description: 'Personal location tracker' },
  fleet_api:      { name: 'Fleet Management',    icon: '🚛', category: 'Vehicle',   description: 'Geotab, Samsara, etc.' },
  here_tracking:  { name: 'HERE / Google',       icon: '📦', category: 'Delivery',  description: 'Last-mile tracking' },
  satellite:      { name: 'Satellite / LoRa',    icon: '🛰️', category: 'IoT',       description: 'Low-power remote tracking' },
  webhook:        { name: 'Custom Webhook',      icon: '🔗', category: 'Generic',   description: 'Any JSON position data' },
};

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function TrackingSection({
  userId,
  objectTypes,
  onSourceCountChange,
}: {
  userId: string;
  objectTypes: ObjectTypeRef[];
  onSourceCountChange?: (count: number) => void;
}) {
  const [sources, setSources] = useState<PositionSource[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedSource, setSelectedSource] = useState<PositionSource | null>(null);
  const [rules, setRules] = useState<ResolutionRule[]>([]);

  // ── Fetch sources ──
  const loadSources = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/positions?userId=${userId}`);
      if (res.ok) {
        const data = await res.json();
        setSources(data.sources || []);
        onSourceCountChange?.(data.sources?.length || 0);
      }
    } catch (err) { console.error('[Tracking]', err); }
    finally { setIsLoading(false); }
  }, [userId, onSourceCountChange]);

  useEffect(() => { loadSources(); }, [loadSources]);

  // ── Fetch rules for selected source ──
  useEffect(() => {
    if (!selectedSource) { setRules([]); return; }
    fetch(`/api/positions?userId=${userId}&sourceId=${selectedSource.id}`)
      .then(r => r.json())
      .then(data => setRules(data.rules || []))
      .catch(() => setRules([]));
  }, [selectedSource, userId]);

  // ── Delete source ──
  const handleDelete = useCallback(async (id: string) => {
    if (!confirm('Delete this tracking source? This will remove all resolution rules.')) return;
    try {
      await fetch(`/api/positions?userId=${userId}&sourceId=${id}`, { method: 'DELETE' });
      setSources(prev => prev.filter(s => s.id !== id));
      if (selectedSource?.id === id) setSelectedSource(null);
      toast.success('Source deleted');
    } catch { toast.error('Failed to delete'); }
  }, [userId, selectedSource]);

  // ── Toggle active ──
  const handleToggle = useCallback(async (source: PositionSource) => {
    try {
      await fetch('/api/positions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, sourceId: source.id, active: !source.active }),
      });
      setSources(prev => prev.map(s => s.id === source.id ? { ...s, active: !s.active } : s));
    } catch { toast.error('Failed to update'); }
  }, [userId]);

  const ago = (ts: string | null) => {
    if (!ts) return 'Never';
    const d = Date.now() - new Date(ts).getTime();
    if (d < 60000) return 'Just now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
    return `${Math.floor(d / 86400000)}d ago`;
  };

  // ═══════════════════════════════════════════════════════════════
  // Source detail view
  // ═══════════════════════════════════════════════════════════════

  if (selectedSource) {
    const adapter = ADAPTERS[selectedSource.adapter_type] || ADAPTERS.webhook;
    return (
      <div style={{ padding: 24 }}>
        <button
          onClick={() => setSelectedSource(null)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 12, fontWeight: 500, fontFamily: 'inherit', marginBottom: 16, padding: 0 }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 12L6 8l4-4" /></svg>
          Back to sources
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          <span style={{ fontSize: 32 }}>{adapter.icon}</span>
          <div>
            <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--ws-text)' }}>{selectedSource.name}</div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>{adapter.name} · {selectedSource.active ? '🟢 Active' : '🔴 Inactive'}</div>
          </div>
        </div>

        {/* Webhook URL */}
        <div style={{ background: 'var(--ws-card-bg)', borderRadius: 10, padding: 16, marginBottom: 16, border: '1px solid var(--ws-border)' }}>
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ws-text-quaternary)', marginBottom: 8 }}>Webhook endpoint</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <code style={{ flex: 1, fontSize: 11.5, padding: '8px 12px', borderRadius: 6, background: 'var(--ws-bg-secondary)', color: 'var(--ws-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'monospace' }}>
              POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/positions/ingest/{selectedSource.id}
            </code>
            <button
              onClick={() => {
                navigator.clipboard.writeText(`${window.location.origin}/api/positions/ingest/${selectedSource.id}`);
                toast.success('Webhook URL copied');
              }}
              style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-secondary)', cursor: 'pointer', fontSize: 11, fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit' }}
            >Copy</button>
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--ws-text-quaternary)', marginTop: 6 }}>
            Secret: <code style={{ fontFamily: 'monospace', fontSize: 10 }}>{selectedSource.webhook_secret?.slice(0, 12)}…</code>
          </div>
        </div>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 20 }}>
          {[
            { label: 'Events', value: selectedSource.event_count.toLocaleString() },
            { label: 'Last event', value: ago(selectedSource.last_event_at) },
            { label: 'Created', value: new Date(selectedSource.created_at).toLocaleDateString() },
          ].map(s => (
            <div key={s.label} style={{ background: 'var(--ws-card-bg)', borderRadius: 8, padding: '12px 14px', border: '1px solid var(--ws-border)' }}>
              <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', color: 'var(--ws-text-quaternary)', letterSpacing: '0.05em' }}>{s.label}</div>
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--ws-text)', marginTop: 4 }}>{s.value}</div>
            </div>
          ))}
        </div>

        {/* Resolution Rules */}
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>Resolution rules</div>
            <AddRuleButton userId={userId} sourceId={selectedSource.id} objectTypes={objectTypes} onAdded={() => {
              fetch(`/api/positions?userId=${userId}&sourceId=${selectedSource.id}`)
                .then(r => r.json()).then(d => setRules(d.rules || [])).catch(() => {});
            }} />
          </div>
          {rules.length === 0 ? (
            <div style={{ padding: '20px 0', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
              No resolution rules yet. Add a rule to link incoming positions to your object types.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rules.map(rule => (
                <div key={rule.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, background: 'var(--ws-card-bg)', border: '1px solid var(--ws-border)' }}>
                  <div style={{ width: 8, height: 8, borderRadius: 2, background: rule.object_types?.color || '#666', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--ws-text)' }}>{rule.object_types?.name || 'Unknown type'}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary)' }}>
                      Match <code style={{ fontFamily: 'monospace', fontSize: 10 }}>{rule.match_field}</code> → <code style={{ fontFamily: 'monospace', fontSize: 10 }}>{rule.match_property}</code>
                      {rule.transform && <span> (transform: {rule.transform})</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 8, paddingTop: 8 }}>
          <button onClick={() => handleToggle(selectedSource)} style={{
            padding: '8px 16px', borderRadius: 8, border: '1px solid var(--ws-border)',
            background: 'var(--ws-bg-secondary)', cursor: 'pointer', fontSize: 12,
            fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit',
          }}>{selectedSource.active ? 'Pause' : 'Resume'}</button>
          <button onClick={() => handleDelete(selectedSource.id)} style={{
            padding: '8px 16px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.2)',
            background: 'rgba(239,68,68,0.08)', cursor: 'pointer', fontSize: 12,
            fontWeight: 500, color: '#ef4444', fontFamily: 'inherit',
          }}>Delete source</button>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // Source list view (default)
  // ═══════════════════════════════════════════════════════════════

  return (
    <div style={{ padding: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 600, color: 'var(--ws-text)', margin: 0 }}>Tracking sources</h2>
          <p style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', margin: '4px 0 0' }}>Connect external tracking systems to track your objects in real-time on the map.</p>
        </div>
        <button onClick={() => setShowAddModal(true)} style={{
          padding: '8px 16px', borderRadius: 8, border: 'none',
          background: '#10b981', cursor: 'pointer', fontSize: 12,
          fontWeight: 600, color: 'white', fontFamily: 'inherit',
        }}>+ Add source</button>
      </div>

      {isLoading ? (
        <div style={{ padding: '40px 0', textAlign: 'center', fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Loading…</div>
      ) : sources.length === 0 ? (
        <div style={{ padding: '60px 20px', textAlign: 'center' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📡</div>
          <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>No tracking sources</div>
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', maxWidth: 340, margin: '8px auto', lineHeight: 1.5 }}>
            Connect a GPS tracker, AIS feed, flight tracker, or any webhook to see your objects move in real-time on the map.
          </div>
          <button onClick={() => setShowAddModal(true)} style={{
            marginTop: 16, padding: '10px 20px', borderRadius: 8, border: 'none',
            background: '#10b981', cursor: 'pointer', fontSize: 13,
            fontWeight: 600, color: 'white', fontFamily: 'inherit',
          }}>+ Connect tracking source</button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {sources.map(source => {
            const adapter = ADAPTERS[source.adapter_type] || ADAPTERS.webhook;
            return (
              <div
                key={source.id}
                onClick={() => setSelectedSource(source)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px',
                  borderRadius: 10, cursor: 'pointer',
                  background: 'var(--ws-card-bg)', border: '1px solid var(--ws-border)',
                  transition: 'border-color 0.15s, box-shadow 0.15s',
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--ws-accent, #6366f1)'; e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.06)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--ws-border)'; e.currentTarget.style.boxShadow = 'none'; }}
              >
                <span style={{ fontSize: 26 }}>{adapter.icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>{source.name}</span>
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: source.active ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.1)', color: source.active ? '#10b981' : '#ef4444', fontWeight: 600 }}>
                      {source.active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginTop: 2 }}>
                    {adapter.name} · {source.event_count.toLocaleString()} events · Last: {ago(source.last_event_at)}
                  </div>
                </div>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5"><path d="M6 4l4 4-4 4" /></svg>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Add Source Modal ── */}
      {showAddModal && (
        <AddSourceModal
          userId={userId}
          onClose={() => setShowAddModal(false)}
          onCreated={() => { setShowAddModal(false); loadSources(); }}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// ADD SOURCE MODAL
// ═══════════════════════════════════════════════════════════════════

function AddSourceModal({ userId, onClose, onCreated }: { userId: string; onClose: () => void; onCreated: () => void }) {
  const [step, setStep] = useState<'select' | 'config'>('select');
  const [selectedAdapter, setSelectedAdapter] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  const handleCreate = async () => {
    if (!selectedAdapter || !name.trim()) return;
    setIsCreating(true);
    try {
      const res = await fetch('/api/positions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'create_source', name: name.trim(), description, adapter_type: selectedAdapter }),
      });
      if (!res.ok) throw new Error('Failed');
      toast.success(`Source "${name}" created`);
      onCreated();
    } catch { toast.error('Failed to create source'); }
    finally { setIsCreating(false); }
  };

  const categories = Object.entries(ADAPTERS).reduce<Record<string, Array<[string, typeof ADAPTERS[string]]>>>((acc, [key, val]) => {
    if (!acc[val.category]) acc[val.category] = [];
    acc[val.category].push([key, val]);
    return acc;
  }, {});

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ width: 540, maxHeight: '80vh', background: 'var(--ws-card-bg)', borderRadius: 14, border: '1px solid var(--ws-border)', boxShadow: '0 20px 60px rgba(0,0,0,0.3)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--ws-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>
            {step === 'select' ? 'Choose tracking source' : `Configure ${ADAPTERS[selectedAdapter!]?.name}`}
          </span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ws-text-tertiary)', fontSize: 18 }}>×</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {step === 'select' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {Object.entries(categories).map(([cat, adapters]) => (
                <div key={cat}>
                  <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ws-text-quaternary)', marginBottom: 6 }}>{cat}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {adapters.map(([key, adapter]) => (
                      <button
                        key={key}
                        onClick={() => { setSelectedAdapter(key); setName(adapter.name); setStep('config'); }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px',
                          borderRadius: 8, border: '1px solid var(--ws-border)', cursor: 'pointer',
                          background: 'var(--ws-bg-secondary)', textAlign: 'left', fontFamily: 'inherit',
                          transition: 'border-color 0.1s',
                        }}
                        onMouseEnter={e => e.currentTarget.style.borderColor = '#10b981'}
                        onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--ws-border)'}
                      >
                        <span style={{ fontSize: 22 }}>{adapter.icon}</span>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text)' }}>{adapter.name}</div>
                          <div style={{ fontSize: 10, color: 'var(--ws-text-tertiary)', marginTop: 1 }}>{adapter.description}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)', display: 'block', marginBottom: 4 }}>Source name</label>
                <input value={name} onChange={e => setName(e.target.value)} autoFocus
                  style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-secondary)', color: 'var(--ws-text)', fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)', display: 'block', marginBottom: 4 }}>Description (optional)</label>
                <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-secondary)', color: 'var(--ws-text)', fontSize: 13, fontFamily: 'inherit', outline: 'none', resize: 'vertical', boxSizing: 'border-box' }} />
              </div>
              <div style={{ padding: 12, borderRadius: 8, background: 'var(--ws-bg-secondary)', fontSize: 11, color: 'var(--ws-text-tertiary)', lineHeight: 1.5 }}>
                A webhook URL will be generated for this source. Send position data to the webhook, and the system will automatically match positions to your objects via resolution rules.
              </div>
            </div>
          )}
        </div>

        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--ws-border)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {step === 'config' && (
            <button onClick={() => setStep('select')} style={{
              padding: '8px 16px', borderRadius: 8, border: '1px solid var(--ws-border)',
              background: 'transparent', cursor: 'pointer', fontSize: 12,
              fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit',
            }}>Back</button>
          )}
          <button onClick={onClose} style={{
            padding: '8px 16px', borderRadius: 8, border: '1px solid var(--ws-border)',
            background: 'transparent', cursor: 'pointer', fontSize: 12,
            fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit',
          }}>Cancel</button>
          {step === 'config' && (
            <button onClick={handleCreate} disabled={!name.trim() || isCreating} style={{
              padding: '8px 16px', borderRadius: 8, border: 'none',
              background: !name.trim() ? 'var(--ws-bg-secondary)' : '#10b981',
              cursor: !name.trim() ? 'default' : 'pointer', fontSize: 12,
              fontWeight: 600, color: !name.trim() ? 'var(--ws-text-tertiary)' : 'white',
              fontFamily: 'inherit', opacity: isCreating ? 0.6 : 1,
            }}>{isCreating ? 'Creating…' : 'Create source'}</button>
          )}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// ADD RULE INLINE BUTTON
// ═══════════════════════════════════════════════════════════════════

function AddRuleButton({ userId, sourceId, objectTypes, onAdded }: {
  userId: string; sourceId: string; objectTypes: ObjectTypeRef[]; onAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [typeId, setTypeId] = useState('');
  const [matchProp, setMatchProp] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!typeId || !matchProp) return;
    setSaving(true);
    try {
      const res = await fetch('/api/positions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'create_rule', source_id: sourceId, object_type_id: typeId, match_property: matchProp }),
      });
      if (res.ok) { toast.success('Rule added'); setOpen(false); setTypeId(''); setMatchProp(''); onAdded(); }
    } catch { toast.error('Failed'); }
    finally { setSaving(false); }
  };

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{
        padding: '4px 10px', borderRadius: 6, border: '1px solid var(--ws-border)',
        background: 'var(--ws-bg-secondary)', cursor: 'pointer', fontSize: 11,
        fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit',
      }}>+ Add rule</button>
    );
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <select value={typeId} onChange={e => setTypeId(e.target.value)} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-secondary)', color: 'var(--ws-text)', fontSize: 11, fontFamily: 'inherit' }}>
        <option value="">Object type…</option>
        {objectTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <input value={matchProp} onChange={e => setMatchProp(e.target.value)} placeholder="Match property (e.g. mmsi)"
        style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-secondary)', color: 'var(--ws-text)', fontSize: 11, width: 140, fontFamily: 'inherit' }} />
      <button onClick={handleSave} disabled={saving || !typeId || !matchProp} style={{
        padding: '4px 10px', borderRadius: 6, border: 'none', background: '#10b981',
        color: 'white', cursor: 'pointer', fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
        opacity: saving || !typeId || !matchProp ? 0.5 : 1,
      }}>Save</button>
      <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ws-text-tertiary)', fontSize: 14 }}>×</button>
    </div>
  );
}
