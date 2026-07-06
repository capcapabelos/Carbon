// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphSourcePicker.tsx
// ═══════════════════════════════════════════════════════════════════
// Standalone "Pick a data source" widget. Lifted out of
// GraphDataSourceSidebar so the same picker UI / persistence path can
// be reused both at empty-state level (graph not yet started) and at
// canvas level (sidebar drawer).
//
// What it does:
//   • Lists every connected integration for the current user via
//     useIntegrationStatus + IntegrationRegistry.
//   • Loads any previously bound credential_id from /api/graphs and
//     reconciles it against the freshly-loaded source list.
//   • PATCHes credential_id + service back to the graph row when the
//     user picks a new source — same wire format the sidebar uses, so
//     a source picked from the empty state is indistinguishable from
//     one picked later from the canvas drawer.
//
// Callback shape:
//   • onSourceChange — fires whenever the *resolved* selection changes
//     (load, pick, switch, orphan). Use it to mirror the source into
//     parent UI (e.g. floating canvas button).
//   • onPicked       — fires only after a successful user-initiated
//     PATCH lands. Use it to react to a real user choice (e.g.
//     transition the empty state into the live canvas).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import {
  loadGraph,
  patchGraph,
  isAbortError,
} from '@/lib/graphs/persistence';
import styles from './graphDataSourceSidebar.module.css';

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

export interface PickerSource {
  key: string;
  integrationId: string;
  name: string;
  logo: string;
  protocol: string;
  credentialId?: string;
}

export interface GraphSourcePickerProps {
  /** project_files.id of the graph to bind. Persistence is disabled when omitted. */
  graphId?: string;
  /** Optional id for the trigger button (use to disambiguate when multiple pickers mount). */
  triggerId?: string;
  /** Fires whenever the resolved selection changes (load, pick, switch, orphan). */
  onSourceChange?: (source: PickerSource | null) => void;
  /** Fires only after a successful user-initiated PATCH lands. */
  onPicked?: (source: PickerSource) => void;
}

export default function GraphSourcePicker({
  graphId,
  triggerId = 'gsp-source-trigger',
  onSourceChange,
  onPicked,
}: GraphSourcePickerProps) {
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
  const sources: PickerSource[] = useMemo(() => {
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

    const out: PickerSource[] = [];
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
        console.warn('[GraphSourcePicker] load failed', err);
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
  // PATCH, fire a new one, roll back + toast on real failure. The
  // `onPicked` callback only fires after the PATCH lands so callers
  // can reliably treat the source as persisted at that point.
  const handlePickSource = async (source: PickerSource) => {
    if (source.key === selectedKey) {
      setMenuOpen(false);
      return;
    }

    const previousKey = selectedKey;
    userTouchedRef.current = true;
    setSelectedKey(source.key);
    setMenuOpen(false);

    if (!userId || !graphId) {
      // No persistence wired — UI-only mode, fire `onPicked` so
      // callers can still react to the choice.
      onPicked?.(source);
      return;
    }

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
      onPicked?.(source);
    } catch (err) {
      // Aborted by a newer click — the newer one is now the truth,
      // so leave selectedKey alone and let it own the rollback path.
      if (isAbortError(err)) return;
      // Real failure: roll back and tell the user.
      setSelectedKey(previousKey);
      const message = err instanceof Error ? err.message : 'Network error';
      toast.error('Could not save source selection', { description: message });
      console.warn('[GraphSourcePicker] persist failed', err);
    }
  };

  const isLoading = statusData.isLoading;

  // ── Notify the caller about the resolved selection ──────────────
  // Guarded by lastSentKeyRef so the callback only fires when the
  // *value* changes, not on every render — `selected` creates a fresh
  // object identity each render and a naive useEffect dep would loop
  // against the parent's setState.
  const lastSentKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!onSourceChange) return;
    const key = selected?.key ?? null;
    if (lastSentKeyRef.current === key) return;
    lastSentKeyRef.current = key;
    onSourceChange(selected);
  }, [selected, onSourceChange]);

  return (
    <section className={styles.pickerSection}>
      <label className={styles.pickerLabel} htmlFor={triggerId}>
        Select a data source
      </label>

      <div className={styles.pickerWrap} ref={wrapRef}>
        <button
          id={triggerId}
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
  );
}
