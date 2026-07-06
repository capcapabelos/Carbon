// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphDataSourceSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Left-edge data-source drawer for the canvas. Mirrors the right-edge
// GraphSidebar (Configuration) in structure and visual language but
// anchors to the opposite side and is dedicated to data-source
// selection / browsing.
//
// Body: a "Select a data source" dropdown listing the user's
// connected sources. Once a source is picked we fetch
// /api/datasets?userId&credentialId and render every dataset that
// has been synced into the app as a collapsible block — table name
// + chevron + overflow menu, with the column list inside.
// Same data paths as IntegracionesClient + ExploreSource so the
// three stay in sync without introducing a new API.
//
// Persistence: when a `graphId` (project_files.id) is supplied, the
// sidebar loads any previously-bound source from /api/graphs on
// mount and PATCHes the new credential_id back whenever the user
// picks something else. This is what makes the source selection
// stick across sessions and across multiple graph instances.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useState, useRef, useEffect } from 'react';
import Image from 'next/image';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import {
  loadGraph,
  patchGraph,
  isAbortError,
} from '@/lib/graphs/persistence';
import styles from './graphDataSourceSidebar.module.css';

export interface GraphDataSourceSidebarProps {
  open: boolean;
  /**
   * project_files.id of the graph this sidebar is bound to. When
   * omitted (e.g. during a render before the canvas knows its file
   * id) the sidebar still works but persistence is disabled.
   */
  graphId?: string;
  /**
   * Fires whenever the resolved source selection changes (load,
   * pick, switch, orphan). Used by the canvas to swap the corner
   * button icon for the selected source's logo. Null = no source
   * bound; the corner button falls back to the data-cloud icon.
   *
   * Minimal payload — only what the button needs. Keeps the
   * sidebar's internal SidebarSource shape encapsulated.
   */
  onSourceChange?: (
    source: { logo: string; label: string; credentialId: string } | null,
  ) => void;
}

interface SidebarSource {
  key: string;
  integrationId: string;
  name: string;
  logo: string;
  protocol: string;
  credentialId?: string;
}

interface ColumnDef {
  name: string;
  type?: string;
  nullable?: boolean;
}

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  schema: ColumnDef[] | null;
  row_count: number | null;
  column_count: number | null;
}

/** Strip schema-qualified quoted names: `"public"."animals"` → `animals`. */
function stripQuotedName(name: string): string {
  const m = name.match(/"([^"]+)"\s*$/);
  if (m) return m[1];
  const single = name.match(/^"([^"]+)"$/);
  if (single) return single[1];
  return name;
}

const PROTOCOL_LABELS: Record<string, string> = {
  oracle: 'Oracle (JDBC)',
  mysql: 'MySQL (JDBC)',
  postgresql: 'PostgreSQL (JDBC)',
  supabase: 'Supabase (REST)',
  sqlserver: 'SQL Server (JDBC)',
  dynamodb: 'DynamoDB (AWS SDK)',
  microsoft: 'Microsoft 365 (OAuth)',
  calendar: 'Google Calendar (OAuth)',
  shopify: 'Shopify (OAuth)',
  hubspot: 'HubSpot (API)',
  excel: 'Microsoft Excel (OAuth/API)',
  azure: 'Microsoft Azure (OAuth/API)',
};

export default function GraphDataSourceSidebar({
  open,
  graphId,
  onSourceChange,
}: GraphDataSourceSidebarProps) {
  const { user } = useUser();
  const userId = user?.id;
  const statusData = useIntegrationStatus(userId);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Persisted credential_id loaded from /api/graphs. Held in a separate
  // state so we can reconcile it with `sources` once both are ready —
  // useIntegrationStatus and the GET request race, and either can
  // resolve first depending on cache state.
  const [persistedCredentialId, setPersistedCredentialId] = useState<string | null>(null);
  // Tracks whether the user has explicitly picked a source in this
  // session. If true we never reapply the persisted value (would be a
  // surprising flicker) — the user's intent always wins.
  const userTouchedRef = useRef(false);

  // ── Build the list of connected sources (mirrors IntegracionesClient) ──
  const sources: SidebarSource[] = useMemo(() => {
    const statusMap: Record<string, { connected: string; credentialId?: string } | undefined> = {
      shopify: statusData.shopify,
      microsoft: statusData.microsoft,
      calendar: statusData.calendar,
      oracle: statusData.oracle,
      mysql: statusData.mysql,
      postgresql: statusData.postgresql,
      supabase: statusData.supabase,
      dynamodb: statusData.dynamodb,
      sqlserver: statusData.sqlserver,
      hubspot: statusData.hubspot,
      excel: statusData.excel,
      azure: statusData.azure,
    };

    const out: SidebarSource[] = [];
    IntegrationRegistry.getAll().forEach((integration) => {
      // Credential services can have more than one source of the same type —
      // one entry per credential instance, each with its own real name.
      const instances = statusData.credentialsByService[integration.id];
      if (instances && instances.length > 0) {
        instances.forEach((cred) => {
          if (cred.connected !== 'connected') return;
          out.push({
            key: `${integration.id}-${cred.id}`,
            integrationId: integration.id,
            name: cred.name || `Data Gateway — ${integration.name}`,
            logo: integration.logo,
            protocol: PROTOCOL_LABELS[integration.id] || integration.name,
            credentialId: cred.id,
          });
        });
        return;
      }

      // OAuth services (shopify, microsoft, calendar) — single connection
      // per user, unchanged single-slot behavior.
      const status = statusMap[integration.id];
      if (status?.connected !== 'connected') return;
      out.push({
        key: `${integration.id}-${status.credentialId || 'default'}`,
        integrationId: integration.id,
        name: `Data Gateway — ${integration.name}`,
        logo: integration.logo,
        protocol: PROTOCOL_LABELS[integration.id] || integration.name,
        credentialId: status.credentialId,
      });
    });
    return out;
  }, [statusData]);

  const selected = sources.find((s) => s.key === selectedKey) || null;

  // ── Click outside closes the dropdown menu ──
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  // ── Persistence: load + reconcile + write ───────────────────────
  // Two AbortControllers run in parallel:
  //   • loadAbortRef: cancelled when graphId changes mid-load.
  //   • patchAbortRef: cancelled when the user clicks a new source
  //     before the previous PATCH has landed (latest-wins ordering
  //     so server state always reflects the last click).
  const loadAbortRef = useRef<AbortController | null>(null);
  const patchAbortRef = useRef<AbortController | null>(null);

  // Load persisted credential_id for this graph. Resets selection
  // state so navigating between graphs doesn't leak the previous pick.
  useEffect(() => {
    setSelectedKey(null);
    setPersistedCredentialId(null);
    userTouchedRef.current = false;

    if (!userId || !graphId) return;

    loadAbortRef.current?.abort();
    const ctrl = new AbortController();
    loadAbortRef.current = ctrl;

    loadGraph(userId, graphId, { signal: ctrl.signal })
      .then((row) => {
        if (ctrl.signal.aborted) return;
        if (row?.credential_id) setPersistedCredentialId(row.credential_id);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Persistence is best-effort on load — surface to console but
        // don't block the UI. The user can still pick a source.
        console.warn('[GraphDataSourceSidebar] load failed', err);
      });

    return () => ctrl.abort();
  }, [userId, graphId]);

  // Reconcile persisted value with the loaded sources list. Both
  // `sources` (from useIntegrationStatus) and persistedCredentialId
  // (from /api/graphs) resolve asynchronously and in arbitrary order.
  // Match them whenever both are ready, but never override an explicit
  // user pick — userTouchedRef.current short-circuits this.
  useEffect(() => {
    if (userTouchedRef.current) return;
    if (selectedKey || !persistedCredentialId || sources.length === 0) return;
    const match = sources.find((s) => s.credentialId === persistedCredentialId);
    if (match) setSelectedKey(match.key);
  }, [persistedCredentialId, sources, selectedKey]);

  // Orphan detection: there is a persisted credential_id, sources have
  // finished loading, and none of them match. The bound source has
  // been disconnected from Data Gateway — surface a hint instead
  // of leaving the picker silently empty.
  const orphanedPersistence =
    !!persistedCredentialId &&
    !statusData.isLoading &&
    !selectedKey &&
    !userTouchedRef.current &&
    !sources.find((s) => s.credentialId === persistedCredentialId);

  // Pick a source — optimistic local update, abort any in-flight
  // PATCH, fire a new one, roll back + toast on real failure.
  const handlePickSource = async (source: SidebarSource) => {
    if (source.key === selectedKey) {
      setMenuOpen(false);
      return;
    }

    const previousKey = selectedKey;
    userTouchedRef.current = true;
    setSelectedKey(source.key);
    setMenuOpen(false);

    if (!userId || !graphId) return; // no persistence wired — UI-only mode

    patchAbortRef.current?.abort();
    const ctrl = new AbortController();
    patchAbortRef.current = ctrl;

    try {
      await patchGraph(
        {
          userId,
          fileId: graphId,
          credentialId: source.credentialId ?? null,
          service: source.integrationId,
        },
        { signal: ctrl.signal },
      );
    } catch (err) {
      // Aborted by a newer click — the newer one is now the truth,
      // so leave selectedKey alone and let it own the rollback path.
      if (isAbortError(err)) return;
      // Real failure: roll back and tell the user.
      setSelectedKey(previousKey);
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not save source selection', { description: message });
      console.warn('[GraphDataSourceSidebar] persist failed', err);
    }
  };

  const isLoading = statusData.isLoading;

  // ── Notify the canvas about the resolved selection ──────────────
  // The canvas uses this to morph the floating corner button into
  // the selected source's logo. We guard with a ref so the callback
  // only fires when the *value* changes, not on every render — the
  // `selected` lookup above creates a fresh object identity on
  // re-renders even when the underlying selection is unchanged, and
  // a naive useEffect dep would create a feedback loop with the
  // parent's setState.
  const lastSentKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!onSourceChange) return;
    const key = selected?.key ?? null;
    if (lastSentKeyRef.current === key) return;
    lastSentKeyRef.current = key;
    onSourceChange(
      selected
        ? {
            logo: selected.logo,
            label: selected.protocol,
            credentialId: selected.credentialId ?? '',
          }
        : null,
    );
  }, [selected, onSourceChange]);

  // ── Datasets for the selected source ─────────────────────────────
  // Hits the same endpoint ExploreSource uses (`/api/datasets?userId
  // &credentialId`) — only datasets that have actually been synced
  // into the app for that credential come back, which is exactly
  // what the sidebar should display.
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!userId || !selected?.credentialId) {
      setDatasets([]);
      setDatasetsError(null);
      setExpanded({});
      return;
    }

    let cancelled = false;
    setDatasetsLoading(true);
    setDatasetsError(null);

    fetch(
      `/api/datasets?&credentialId=${encodeURIComponent(
        selected.credentialId,
      )}`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        const list: DatasetRecord[] = Array.isArray(data?.datasets)
          ? data.datasets
          : [];
        setDatasets(list);
        // Default: expand the first table so the user immediately sees
        // the column shape; the rest stay collapsed to keep the panel
        // scannable on big sources.
        const next: Record<string, boolean> = {};
        if (list.length > 0) next[list[0].id] = true;
        setExpanded(next);
      })
      .catch((err) => {
        if (cancelled) return;
        setDatasetsError(err?.message || 'Failed to load datasets');
        setDatasets([]);
      })
      .finally(() => {
        if (!cancelled) setDatasetsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, selected?.credentialId]);

  const toggleTable = (id: string) =>
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <aside
      className={`${styles.root} ${open ? styles.open : styles.closed}`}
      aria-hidden={!open}
      aria-label="Data sources"
    >
      {/* ── Header ─────────────────────────────────────────────── */}
      {/* No internal close button — the corner button slides out to
          the panel edge and takes over collapse duty when open. */}
      <header className={styles.header}>
        <div className={styles.headerText}>
          <div className={styles.eyebrow}>Canvas</div>
          <h2 className={styles.title}>
            <span className={styles.titleIcon}>
              {renderIconByName('data-cloud', 16, 'currentColor')}
            </span>
            Data sources
          </h2>
        </div>
      </header>

      {/* ── Body ─────────────────────────────────────────────────
          Empty-state: a single "Select a data source" dropdown that
          lists the user's connected sources. The catalog UI lands in
          a follow-up pass once a source has been picked. */}
      <div className={styles.body}>
        <section className={styles.pickerSection}>
          <label className={styles.pickerLabel} htmlFor="gds-source-trigger">
            Select a data source
          </label>

          <div className={styles.pickerWrap} ref={wrapRef}>
            <button
              id="gds-source-trigger"
              type="button"
              className={styles.pickerTrigger}
              onClick={() => sources.length > 0 && setMenuOpen((v) => !v)}
              disabled={isLoading || sources.length === 0}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
            >
              {selected ? (
                <span className={styles.pickerSelected}>
                  <span className={styles.pickerLogo}>
                    <Image
                      src={selected.logo}
                      alt=""
                      fill
                      style={{ objectFit: 'contain' }}
                    />
                  </span>
                  <span className={styles.pickerText}>
                    <span className={styles.pickerName}>{selected.name}</span>
                    <span className={styles.pickerMeta}>{selected.protocol}</span>
                  </span>
                </span>
              ) : isLoading || (persistedCredentialId && !orphanedPersistence) ? (
                // Skeleton: either useIntegrationStatus is still loading
                // OR we have a persisted credential but the reconciliation
                // hasn't matched it yet. Avoids the flicker of showing
                // "Choose a source…" right before the persisted source
                // pops in.
                <span className={styles.pickerSkeleton}>
                  <span className={styles.pickerSkeletonLogo} />
                  <span className={styles.pickerSkeletonText}>
                    <span className={styles.pickerSkeletonLine} />
                    <span
                      className={`${styles.pickerSkeletonLine} ${styles.pickerSkeletonLineSm}`}
                    />
                  </span>
                </span>
              ) : (
                <span className={styles.pickerPlaceholder}>
                  {sources.length === 0
                    ? 'No connected sources'
                    : 'Choose a source…'}
                </span>
              )}
              <span className={styles.pickerChevron} aria-hidden>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 4.5l3 3 3-3" />
                </svg>
              </span>
            </button>

            {menuOpen && sources.length > 0 && (
              <ul className={styles.pickerMenu} role="listbox">
                {sources.map((s) => {
                  const isActive = s.key === selectedKey;
                  return (
                    <li key={s.key}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={`${styles.pickerOption} ${
                          isActive ? styles.pickerOptionActive : ''
                        }`}
                        onClick={() => handlePickSource(s)}
                      >
                        <span className={styles.pickerLogo}>
                          <Image
                            src={s.logo}
                            alt=""
                            fill
                            style={{ objectFit: 'contain' }}
                          />
                        </span>
                        <span className={styles.pickerText}>
                          <span className={styles.pickerName}>{s.name}</span>
                          <span className={styles.pickerMeta}>{s.protocol}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {!isLoading && sources.length === 0 && (
            <p className={styles.pickerHint}>
              Connect a source from Data Gateway to see it listed here.
            </p>
          )}

          {orphanedPersistence && (
            <p className={styles.pickerHintWarn}>
              The previously bound source is no longer connected. Pick a new
              one to keep building this graph.
            </p>
          )}
        </section>

        {/* ── Tables synced from the selected source ─────────────── */}
        {selected && (
          <section className={styles.tablesSection}>
            <div className={styles.tablesHeading}>
              <span className={styles.tablesHeadingIcon} aria-hidden>
                {renderIconByName('th', 14, '#2D8659')}
              </span>
              Datasets
            </div>
            {datasetsLoading && (
              <div className={styles.tablesStatus}>Loading tables…</div>
            )}

            {!datasetsLoading && datasetsError && (
              <div className={styles.tablesError}>
                Couldn’t load tables — {datasetsError}
              </div>
            )}

            {!datasetsLoading && !datasetsError && datasets.length === 0 && (
              <div className={styles.tablesStatus}>
                No synced tables yet for this source.
              </div>
            )}

            {!datasetsLoading && !datasetsError && datasets.length > 0 && (
              <ul className={styles.tableList}>
                {datasets.map((ds) => {
                  const label = stripQuotedName(
                    ds.display_name || ds.name || 'untitled',
                  );
                  const cols: ColumnDef[] = Array.isArray(ds.schema)
                    ? ds.schema
                    : [];
                  const isOpen = !!expanded[ds.id];

                  return (
                    <li key={ds.id} className={styles.tableItem}>
                      <div className={styles.tableHeader}>
                        <button
                          type="button"
                          className={styles.tableToggle}
                          onClick={() => toggleTable(ds.id)}
                          aria-expanded={isOpen}
                        >
                          <span
                            className={`${styles.tableChevron} ${
                              isOpen ? styles.tableChevronOpen : ''
                            }`}
                            aria-hidden
                          >
                            <svg
                              width="10"
                              height="10"
                              viewBox="0 0 12 12"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M4 2.5l4 3.5-4 3.5" />
                            </svg>
                          </span>
                          <span className={styles.tableName}>{label}</span>
                        </button>
                        <button
                          type="button"
                          className={styles.tableMenu}
                          aria-label={`Actions for ${label}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 14 14"
                            fill="currentColor"
                            aria-hidden
                          >
                            <circle cx="2.5" cy="7" r="1.1" />
                            <circle cx="7" cy="7" r="1.1" />
                            <circle cx="11.5" cy="7" r="1.1" />
                          </svg>
                        </button>
                      </div>

                      {isOpen && (
                        <ul className={styles.columnList}>
                          {cols.length === 0 ? (
                            <li className={styles.columnEmpty}>No columns</li>
                          ) : (
                            cols.map((col, i) => (
                              <li
                                key={`${col.name}-${i}`}
                                className={styles.columnItem}
                                title={col.type ? `${col.name} · ${col.type}` : col.name}
                              >
                                {col.name}
                              </li>
                            ))
                          )}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </aside>
  );
}
