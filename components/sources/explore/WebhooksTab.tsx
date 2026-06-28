// components/sources/explore/WebhooksTab.tsx
// REST API source — Webhooks tab. Lists configured webhooks (outbound HTTP
// requests to the source's domains) and lets the user create / run / delete
// them. Persistence + execution are served by /api/integrations/restapi/webhooks.

'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import WebhookSetupWizard from './WebhookSetupWizard';

interface Webhook {
  id: string;
  name: string;
  method: string;
  domain_url: string;
  path: string;
  last_status?: number | null;
  last_run_at?: string | null;
}

interface DomainCfg { id: string; url?: string; protocol?: string }

interface WebhooksTabProps {
  credentialId: string | null;
  userId: string;
  domains: DomainCfg[];
  sourceName?: string;
  sourceType?: string;
  onSubViewChange?: (sv: { label: string; logo?: string } | null) => void;
  subView?: { label: string; logo?: string } | null;
}

export default function WebhooksTab({ credentialId, domains, sourceName, sourceType, onSubViewChange, subView }: WebhooksTabProps) {
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  // Reflect the create wizard in the top breadcrumb ("… › New webhook").
  useEffect(() => {
    onSubViewChange?.(creating ? { label: 'New webhook' } : null);
  }, [creating, onSubViewChange]);

  // When the parent clears the breadcrumb (source-name click), close the wizard.
  // The ref guard avoids closing on the initial open (subView is briefly null
  // before our own effect sets it).
  const prevSubView = useRef(subView);
  useEffect(() => {
    if (prevSubView.current && subView == null && creating) setCreating(false);
    prevSubView.current = subView;
  }, [subView, creating]);

  const fetchWebhooks = useCallback(async () => {
    if (!credentialId) { setLoading(false); return; }
    setLoading(true);
    try {
      const resp = await fetch(`/api/integrations/restapi/webhooks?credentialId=${credentialId}`);
      const data = resp.ok ? await resp.json().catch(() => ({})) : {};
      setWebhooks(Array.isArray(data.webhooks) ? data.webhooks : []);
    } catch {
      setWebhooks([]);
    } finally {
      setLoading(false);
    }
  }, [credentialId]);

  useEffect(() => { fetchWebhooks(); }, [fetchWebhooks]);

  const runWebhook = async (id: string) => {
    setRunningId(id);
    try {
      const resp = await fetch(`/api/integrations/restapi/webhooks/${id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'La ejecución falló');
      const status = data.status ?? '?';
      if (status >= 200 && status < 300) toast.success(`Webhook ejecutado — HTTP ${status}`);
      else toast.warning(`Webhook respondió HTTP ${status}`);
      fetchWebhooks();
    } catch (e: any) {
      toast.error('El webhook falló', { description: e.message });
    } finally {
      setRunningId(null);
    }
  };

  const deleteWebhook = async (id: string) => {
    try {
      const resp = await fetch(`/api/integrations/restapi/webhooks/${id}`, { method: 'DELETE' });
      if (!resp.ok) throw new Error();
      setWebhooks(w => w.filter(x => x.id !== id));
      toast.success('Webhook eliminado');
    } catch {
      toast.error('No se pudo eliminar el webhook');
    }
  };

  // "New webhook" → full-screen creation wizard (same chrome as the source wizard).
  if (creating) {
    return (
      <WebhookSetupWizard
        credentialId={credentialId}
        domains={domains}
        sourceName={sourceName}
        sourceType={sourceType}
        onCancel={() => setCreating(false)}
        onCreated={() => { setCreating(false); fetchWebhooks(); }}
      />
    );
  }

  const card: React.CSSProperties = {
    maxWidth: 1100, margin: '0 auto', width: '100%',
  };

  return (
    <div className={styles.sdvPlaceholder} style={card}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 4px', color: 'var(--ws-text)' }}>Webhooks</h3>
          <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', margin: 0 }}>
            Webhooks ejecutan peticiones HTTP a los dominios configurados en este source.
          </p>
        </div>
        <button
          className={styles.newSourceBtn}
          style={{ fontSize: 12, padding: '6px 14px' }}
          onClick={() => setCreating(true)}
        >
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><line x1="8" y1="2" x2="8" y2="14" /><line x1="2" y1="8" x2="14" y2="8" /></svg>
          New webhook
        </button>
      </div>

      {/* List / empty state */}
      {loading ? (
        <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>Cargando webhooks…</p>
      ) : webhooks.length === 0 ? (
        <div className={styles.wizCard} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '76px 24px' }}>
          <div className={styles.wizRestEmptyIcon}>{renderIconByName('antenna', 64, '#8b8b96')}</div>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>No webhooks configured</span>
          <span style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)' }}>Create a webhook to make HTTP requests to an external system.</span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {webhooks.map(w => (
            <div key={w.id} className={styles.wizCard} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px' }}>
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 3, background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-secondary)', flexShrink: 0, minWidth: 52, textAlign: 'center' }}>{w.method}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' }}>{w.name}</div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.domain_url}{w.path}</div>
              </div>
              {typeof w.last_status === 'number' && (
                <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 3, flexShrink: 0,
                  background: w.last_status >= 200 && w.last_status < 300 ? 'rgba(35,133,81,0.12)' : 'rgba(205,66,70,0.12)',
                  color: w.last_status >= 200 && w.last_status < 300 ? '#238551' : '#cd4246' }}>
                  HTTP {w.last_status}
                </span>
              )}
              <button className={styles.newSourceBtn} style={{ fontSize: 12, padding: '5px 12px', flexShrink: 0 }} onClick={() => runWebhook(w.id)} disabled={runningId === w.id}>
                {runningId === w.id ? 'Ejecutando…' : 'Run'}
              </button>
              <button
                aria-label="Delete webhook"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6, border: 'none', background: 'transparent', color: '#cd4246', cursor: 'pointer', borderRadius: 3, flexShrink: 0 }}
                onClick={() => deleteWebhook(w.id)}
              >
                {renderIconByName('trash', 15, 'currentColor')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
