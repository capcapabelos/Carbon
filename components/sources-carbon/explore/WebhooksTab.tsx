// components/sources-carbon/explore/WebhooksTab.tsx
// Carbon version of components/sources/explore/WebhooksTab.tsx — same
// contract and business logic (fetch/run/delete webhooks against
// /api/integrations/restapi/webhooks). Rebuilt with Carbon: `DataTable` for
// the list (was a hand-rolled div list), `InlineLoading` for the loading
// state, `Tile` for the empty state, `Tag` for method/status badges.
// The "New webhook" creation flow still opens the legacy (non-Carbon)
// WebhookSetupWizard — a ~1000-line wizard, migrating it is a separate pass.

'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Button, IconButton, InlineLoading, Tag, Tile,
  DataTable, Table, TableHead, TableRow, TableHeader, TableBody, TableCell, TableContainer,
} from '@carbon/react';
import { Add, TrashCan, Webhook as WebhookIcon } from '@carbon/icons-react';
import WebhookSetupWizard from '@/components/sources/explore/WebhookSetupWizard';
import styles from './webhooksTab.module.css';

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

const HEADERS = [
  { key: 'method', header: 'Method' },
  { key: 'webhook', header: 'Webhook' },
  { key: 'status', header: 'Last run' },
  { key: 'actions', header: '' },
];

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
      setWebhooks((w) => w.filter((x) => x.id !== id));
      toast.success('Webhook eliminado');
    } catch {
      toast.error('No se pudo eliminar el webhook');
    }
  };

  // "New webhook" → full-screen creation wizard (legacy, not yet Carbon).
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

  const rows = webhooks.map((w) => ({ id: w.id, method: w.method, webhook: '', status: '', actions: '' }));
  const byId = new Map(webhooks.map((w) => [w.id, w]));

  return (
    <div className={styles.wrap}>
      <div className={styles.headerRow}>
        <div>
          <h3 className={styles.title}>Webhooks</h3>
          <p className={styles.desc}>Webhooks ejecutan peticiones HTTP a los dominios configurados en este source.</p>
        </div>
        <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setCreating(true)}>New webhook</Button>
      </div>

      {loading ? (
        <InlineLoading description="Cargando webhooks…" />
      ) : webhooks.length === 0 ? (
        <Tile className={styles.emptyTile}>
          <span className={styles.emptyIcon}><WebhookIcon size={48} /></span>
          <span className={styles.emptyTitle}>No webhooks configured</span>
          <span className={styles.emptyDesc}>Create a webhook to make HTTP requests to an external system.</span>
        </Tile>
      ) : (
        <DataTable rows={rows} headers={HEADERS} size="md">
          {({ rows: tRows, headers, getHeaderProps, getRowProps, getTableProps }: any) => (
            <TableContainer>
              <Table {...getTableProps()}>
                <TableHead>
                  <TableRow>
                    {headers.map((header: any) => (
                      <TableHeader {...getHeaderProps({ header })} key={header.key}>{header.header}</TableHeader>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {tRows.map((row: any) => {
                    const w = byId.get(row.id);
                    if (!w) return null;
                    const ok = typeof w.last_status === 'number' && w.last_status >= 200 && w.last_status < 300;
                    return (
                      <TableRow {...getRowProps({ row })} key={row.id}>
                        <TableCell><Tag type="cool-gray" size="sm">{w.method}</Tag></TableCell>
                        <TableCell>
                          <div className={styles.webhookCell}>
                            <span className={styles.webhookName}>{w.name}</span>
                            <span className={styles.webhookUrl}>{w.domain_url}{w.path}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {typeof w.last_status === 'number'
                            ? <Tag type={ok ? 'green' : 'red'} size="sm">HTTP {w.last_status}</Tag>
                            : '–'}
                        </TableCell>
                        <TableCell>
                          <div className={styles.actionsCell}>
                            <Button kind="ghost" size="sm" onClick={() => runWebhook(w.id)} disabled={runningId === w.id}>
                              {runningId === w.id ? 'Ejecutando…' : 'Run'}
                            </Button>
                            <IconButton kind="ghost" size="sm" label="Delete webhook" onClick={() => deleteWebhook(w.id)}>
                              <TrashCan size={16} />
                            </IconButton>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </DataTable>
      )}
    </div>
  );
}
