// components/sources-carbon/explore/CDCSyncsTab.tsx
// Carbon version of components/sources/explore/CDCSyncsTab.tsx — same
// contract and business logic (CDC source settings + CDC syncs list against
// /api/cdc-syncs). Rebuilt with Carbon:
//   · Collapsible "CDC settings" card → Accordion/AccordionItem
//   · Compute-profile / isolation-level pickers → Dropdown (itemToElement for
//     the two-line compute-profile items) — replaces ~130 lines of hand-rolled,
//     portal-positioned custom dropdowns (ComputeProfileSelect/IsolationSelect)
//   · Auto-create toggle → Toggle
//   · Notice-only banner → InlineNotification
//   · Permission chips (CREATE/REPLICATION/SELECT) → Tag
//   · Status pill → Tag (per stream_state)
//   · Syncs list → DataTable
//   · Empty state → Tile

'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Accordion, AccordionItem, Dropdown, Toggle, Button, IconButton, Tag,
  InlineNotification, Tile, TextInput,
  DataTable, Table, TableHead, TableRow, TableHeader, TableBody, TableCell, TableContainer,
} from '@carbon/react';
import { Add, Renew, TrashCan, DataTable as DataTableIcon } from '@carbon/icons-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { getCdcSourceProfile } from '@/lib/cdc/source-profiles';
import styles from './cdcSyncsTab.module.css';

interface CDCSync {
  id: string;
  output_dataset_name?: string | null;
  sync_resource_id?: string | null;
  table_schema?: string | null;
  table_name?: string | null;
  stream_state?: string | null;
  last_error?: string | null;
}

// stream_state → Tag type (mirrors the engine's cdc_syncs.stream_state).
const STREAM_STATUS: Record<string, { label: string; type: 'cool-gray' | 'blue' | 'green' | 'red' }> = {
  inactive: { label: 'Inactive', type: 'cool-gray' },
  snapshotting: { label: 'Snapshotting', type: 'blue' },
  streaming: { label: 'Streaming', type: 'green' },
  failed: { label: 'Failed', type: 'red' },
  stopped: { label: 'Stopped', type: 'cool-gray' },
};

function StatusTag({ state, title }: { state?: string | null; title?: string | null }) {
  const s = STREAM_STATUS[state || 'inactive'] || STREAM_STATUS.inactive;
  return <Tag type={s.type} size="sm" title={title || undefined}>{s.label}</Tag>;
}

const COMPUTE_PROFILES = [
  { id: 'small', label: 'Small', memory: '3 GB of memory' },
  { id: 'medium', label: 'Medium', memory: '6 GB of memory' },
  { id: 'large', label: 'Large', memory: '13 GB of memory' },
  { id: 'extra_large', label: 'Extra large', memory: '27 GB of memory' },
  { id: 'extra_extra_large', label: 'Extra extra large', memory: '54 GB of memory' },
];

// SQL Server snapshot isolation levels (Debezium snapshot.isolation.mode).
const ISOLATION_LEVELS = [
  { id: 'read_committed', label: 'Read committed' },
  { id: 'snapshot', label: 'Snapshot' },
  { id: 'read_uncommitted', label: 'Read uncommitted' },
  { id: 'exclusive', label: 'Exclusive' },
  { id: 'repeatable_read', label: 'Repeatable read' },
];

const HEADERS = [
  { key: 'dataset', header: 'Output dataset' },
  { key: 'resource', header: 'Sync resource id' },
  { key: 'status', header: 'Status' },
  { key: 'actions', header: '' },
];

export default function CDCSyncsTab({ credentialId, serviceId, onCreate }: { credentialId: string | null; serviceId: string; onCreate: () => void }) {
  const profile = getCdcSourceProfile(serviceId);
  const isSqlServer = profile.kind === 'sqlserver';
  // Notice-only sources (Oracle, MySQL): CDC prerequisites are DBA-side, so the
  // card shows the profile's notice + compute profile, with no configurable fields.
  const noticeOnly = !!profile.notice;

  const [syncs, setSyncs] = useState<CDCSync[]>([]);
  const [loading, setLoading] = useState(true);
  // Source-level CDC settings — Postgres logical replication (slot/publication),
  // SQL Server Change Data Capture (transaction isolation level), or Oracle
  // LogMiner (notice-only). UI-first: persisted to cdc_source_settings (SQL Server
  // lives in the `config` jsonb), applied by the engine where one exists.
  const [slotName, setSlotName] = useState('');
  const [pubName, setPubName] = useState('');
  const [autoCreatePub, setAutoCreatePub] = useState(false);
  const [transactionIsolation, setTransactionIsolation] = useState('snapshot');
  const [computeProfile, setComputeProfile] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const reload = useCallback(async () => {
    if (!credentialId) { setSyncs([]); setLoading(false); return; }
    setLoading(true);
    try {
      const r = await fetch(`/api/cdc-syncs?credentialId=${encodeURIComponent(credentialId)}`);
      const d = r.ok ? await r.json() : { syncs: [] };
      setSyncs(Array.isArray(d.syncs) ? d.syncs : []);
    } catch {
      setSyncs([]);
    } finally {
      setLoading(false);
    }
  }, [credentialId]);

  useEffect(() => { reload(); }, [reload]);

  // Load the persisted source-level CDC settings (slot/publication/auto-create/
  // compute profile) so the card reflects what the engine will apply.
  useEffect(() => {
    if (!credentialId) return;
    let cancelled = false;
    fetch(`/api/cdc-syncs/settings?credentialId=${encodeURIComponent(credentialId)}`)
      .then((r) => (r.ok ? r.json() : { settings: null }))
      .then((d) => {
        if (cancelled || !d?.settings) return;
        setSlotName(d.settings.slot_name || '');
        setPubName(d.settings.publication_name || '');
        setAutoCreatePub(!!d.settings.auto_create_publication);
        setComputeProfile(d.settings.compute_profile || '');
        const cfg = d.settings.config || {};
        if (cfg.transaction_isolation) setTransactionIsolation(cfg.transaction_isolation);
      })
      .catch(() => { /* unset → defaults */ });
    return () => { cancelled = true; };
  }, [credentialId]);

  // While a sync is mid-activation, poll so the status pill advances to Streaming.
  useEffect(() => {
    if (!syncs.some((s) => s.stream_state === 'snapshotting')) return;
    const t = setInterval(() => { reload(); }, 4000);
    return () => clearInterval(t);
  }, [syncs, reload]);

  const handleSaveSettings = useCallback(async () => {
    if (!credentialId || savingSettings) return;
    setSavingSettings(true);
    try {
      const payload = noticeOnly
        ? { credentialId, computeProfile }
        : isSqlServer
        ? { credentialId, computeProfile, config: { transaction_isolation: transactionIsolation } }
        : { credentialId, slotName, publicationName: pubName, autoCreatePublication: autoCreatePub, computeProfile };
      const r = await fetch('/api/cdc-syncs/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Save failed');
      toast.success('CDC settings saved.');
    } catch (e: any) {
      toast.error(e?.message || 'Could not save CDC settings.');
    } finally {
      setSavingSettings(false);
    }
  }, [credentialId, savingSettings, isSqlServer, noticeOnly, slotName, pubName, autoCreatePub, transactionIsolation, computeProfile]);

  const handleDelete = useCallback(async (id: string) => {
    setSyncs((prev) => prev.filter((s) => s.id !== id)); // optimistic
    try { await fetch(`/api/cdc-syncs?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); }
    catch { reload(); }
  }, [reload]);

  const handleRetry = useCallback(async (id: string) => {
    setSyncs((prev) => prev.map((s) => (s.id === id ? { ...s, stream_state: 'snapshotting', last_error: null } : s)));
    try {
      await fetch('/api/cdc-syncs/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncId: id }),
      });
    } catch { /* status poll will reconcile */ }
    setTimeout(reload, 1500);
  }, [reload]);

  const rows = syncs.map((s) => ({ id: s.id, dataset: '', resource: s.sync_resource_id || '', status: '', actions: '' }));
  const byId = new Map(syncs.map((s) => [s.id, s]));

  return (
    <div className={styles.wrap}>
      {/* CDC settings (collapsible) */}
      <Accordion className={styles.settingsAccordion}>
        <AccordionItem title="CDC settings">
          <div className={styles.settingsBody}>
            {noticeOnly ? (
              <div className={styles.fieldGroup}>
                <InlineNotification kind="info" lowContrast hideCloseButton title={profile.notice} />
                <p className={styles.fieldHint}>
                  Read the <a href={profile.docsUrl} target="_blank" rel="noreferrer">official documentation</a> for more info.
                </p>
              </div>
            ) : isSqlServer ? (
              <div className={styles.fieldGroup}>
                <Dropdown
                  id="cdc-isolation"
                  titleText="Transaction isolation level"
                  label="Select level"
                  items={ISOLATION_LEVELS}
                  itemToString={(item: typeof ISOLATION_LEVELS[number] | null) => item?.label ?? ''}
                  selectedItem={ISOLATION_LEVELS.find((l) => l.id === transactionIsolation) ?? ISOLATION_LEVELS[1]}
                  onChange={(d: { selectedItem: typeof ISOLATION_LEVELS[number] | null }) => setTransactionIsolation(d.selectedItem?.id ?? 'snapshot')}
                />
                <p className={styles.fieldHint}>
                  Select the level of transaction isolation that is set on the database. For more information, view the official{' '}
                  <a href={profile.docsUrl} target="_blank" rel="noreferrer">{profile.docsLabel}</a>.
                </p>
              </div>
            ) : (
              <>
                <div className={styles.fieldGroup}>
                  <TextInput
                    id="cdc-slot-name"
                    labelText="Replication slot name"
                    value={slotName}
                    onChange={(e) => setSlotName(e.target.value)}
                    helperText={<>The name of the replication slot to use for CDC. If the slot does not exist, it will be created. For more information, see the official{' '}
                      <a href={profile.docsUrl} target="_blank" rel="noreferrer">{profile.docsLabel}</a>.</>}
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <TextInput
                    id="cdc-pub-name"
                    labelText="Publication name"
                    value={pubName}
                    onChange={(e) => setPubName(e.target.value)}
                    helperText={<>The name of the publication to use for CDC. For more information, see the official{' '}
                      <a href={profile.docsUrl} target="_blank" rel="noreferrer">{profile.docsLabel}</a>.</>}
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <Toggle id="cdc-auto-create-pub" labelText="Auto-create publication" toggled={autoCreatePub} onToggle={setAutoCreatePub} />
                  <p className={styles.fieldHint}>
                    If enabled, the publication will be created automatically for all selected tables. This requires the user
                    to have the following permissions: <Tag type="cool-gray" size="sm">CREATE</Tag>{' '}
                    <Tag type="cool-gray" size="sm">REPLICATION</Tag> on the database and <Tag type="cool-gray" size="sm">SELECT</Tag> on the tables.
                  </p>
                </div>
              </>
            )}

            <Dropdown
              id="cdc-compute-profile"
              titleText="Compute profile settings"
              label="Select profile"
              items={COMPUTE_PROFILES}
              itemToString={(item: typeof COMPUTE_PROFILES[number] | null) => item?.label ?? ''}
              itemToElement={(item: typeof COMPUTE_PROFILES[number]) => (
                <div className={styles.dropdownItem}>
                  <span>{item.label}</span>
                  <span className={styles.dropdownItemMeta}>{item.memory}</span>
                </div>
              )}
              selectedItem={COMPUTE_PROFILES.find((p) => p.id === computeProfile)}
              onChange={(d: { selectedItem: typeof COMPUTE_PROFILES[number] | null }) => setComputeProfile(d.selectedItem?.id ?? '')}
            />

            <div className={styles.saveRow}>
              <Button kind="primary" size="sm" onClick={handleSaveSettings} disabled={savingSettings}>
                {savingSettings ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </div>
        </AccordionItem>
      </Accordion>

      {/* CDC syncs list */}
      <div className={styles.syncsCard}>
        <div className={styles.syncsHeaderRow}>
          <span className={styles.syncsTitle}><DataTableIcon size={16} /> CDC syncs</span>
          <Button kind="ghost" size="sm" renderIcon={Add} onClick={onCreate}>Create CDC sync</Button>
        </div>

        {loading ? (
          <div className={styles.loadingRow}>Loading…</div>
        ) : syncs.length === 0 ? (
          <Tile className={styles.emptyState}>
            <DataTableIcon size={32} style={{ fill: 'var(--cds-icon-secondary)' }} />
            <span className={styles.emptyStateText}>No Change data capture syncs found</span>
            <Button kind="primary" size="sm" onClick={onCreate}>Create Change data capture sync</Button>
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
                      const s = byId.get(row.id);
                      if (!s) return null;
                      return (
                        <TableRow {...getRowProps({ row })} key={row.id}>
                          <TableCell>
                            <span className={styles.datasetCell}>
                              {renderDatasetIcon(14)}
                              {s.output_dataset_name || `"${s.table_schema}"."${s.table_name}"`}
                            </span>
                          </TableCell>
                          <TableCell><span className={styles.resourceCell}>{s.sync_resource_id || ''}</span></TableCell>
                          <TableCell><StatusTag state={s.stream_state} title={s.last_error} /></TableCell>
                          <TableCell>
                            <div className={styles.actionsCell}>
                              {s.stream_state === 'failed' && (
                                <IconButton kind="ghost" size="sm" label="Retry" onClick={() => handleRetry(s.id)}>
                                  <Renew size={16} />
                                </IconButton>
                              )}
                              <IconButton kind="ghost" size="sm" label="Delete" onClick={() => handleDelete(s.id)}>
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
    </div>
  );
}
