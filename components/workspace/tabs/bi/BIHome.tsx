'use client';

// components/workspace/tabs/bi/BIHome.tsx
// ═══════════════════════════════════════════════════════════════════
// Business Intelligence — HOME
// ═══════════════════════════════════════════════════════════════════
// The landing surface of the BI section. Presentational only: every
// navigation is handed down from BITab, which owns the workspace router
// (same split as PipelinesHome ⇄ PipelinesTab).
//
// BI sits ON TOP of the Warehouse: the Warehouse is the source of truth,
// SQL Editor is its query surface, and BI is where a query becomes a
// report someone reads. The card grid is the catalog of Carbon's BI
// applications — one card per app, resolved by BITab from the shell's
// app registry so no name or description is restated here.

import React, { useMemo, useState } from 'react';
import { Plus_Jakarta_Sans } from 'next/font/google';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { BI_COLOR, BI_ICON, BI_LABEL } from '@/lib/icons/bi';
import styles from './bi.module.css';
import type { BIAppCard, BIReport } from './BITab';

// ============================================================================
// FONT — geometric grotesque (free stand-in for the reference face, which is
// licensed). Same pattern as app/landing/Hero.tsx. Scoped to this section so
// the rest of the workspace keeps the system stack.
// ============================================================================

const display = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
});

interface Props {
  /** The BI applications, already resolved from the shell's app registry. */
  apps: BIAppCard[];
  reports: BIReport[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenReport: (report: BIReport) => void;
}

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return 'Just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / 86_400_000)}d ago`;
}

export default function BIHome({ apps, reports, loading, error, onRetry, onOpenReport }: Props) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter((r) => r.name.toLowerCase().includes(q));
  }, [reports, query]);

  let catalog: React.ReactNode;
  if (loading) {
    catalog = <div className={styles.loadingText}>Loading reports…</div>;
  } else if (error) {
    catalog = (
      <div className={styles.emptyCard}>
        <div className={styles.emptyTitle}>Couldn’t load reports</div>
        <div className={styles.emptySubtitle}>{error}</div>
        <button type="button" className={styles.retryBtn} onClick={onRetry}>Retry</button>
      </div>
    );
  } else if (reports.length === 0) {
    catalog = (
      <div className={styles.emptyCard}>
        <div className={styles.emptyIcon}>{renderIconByName(BI_ICON, 26, BI_COLOR)}</div>
        <div className={styles.emptyTitle}>No reports yet.</div>
        <div className={styles.emptySubtitle}>
          A report is a saved, governed view over Warehouse tables — the thing you
          share instead of a query. Start from one of the surfaces above; anything
          you publish as BI will be listed here.
        </div>
      </div>
    );
  } else {
    catalog = (
      <>
        <div className={styles.toolbar}>
          <div className={styles.searchWrap}>
            <span className={styles.searchIcon}>{renderIconByName('search', 14, '#9ca3af')}</span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reports"
              className={styles.searchInput}
            />
          </div>
          <span className={styles.countPill}>{filtered.length}</span>
        </div>
        <div className={styles.tableCard}>
          <div className={styles.tableHeader}>
            <span />
            <span>Name</span>
            <span>Kind</span>
            <span>Source</span>
            <span>Last updated</span>
          </div>
          {filtered.map((r) => (
            <div
              key={r.id}
              className={styles.tableRow}
              role="button"
              tabIndex={0}
              onClick={() => onOpenReport(r)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenReport(r); }
              }}
            >
              <span className={styles.rowIcon}>{renderIconByName(BI_ICON, 16, BI_COLOR)}</span>
              <span className={styles.rowName}>
                <span className={styles.rowNameText}>{r.name}</span>
                {r.description && <span className={styles.rowPath}>{r.description}</span>}
              </span>
              <span className={styles.rowMuted}>{r.kind}</span>
              <span className={styles.rowMuted}>{r.source ?? '—'}</span>
              <span className={styles.rowMuted}>{timeAgo(r.updatedAt)}</span>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className={styles.tableEmpty}>No reports match “{query}”.</div>
          )}
        </div>
      </>
    );
  }

  return (
    <div className={`${styles.appFrame} ${display.className}`}>
      <AppTopBar icon={BI_ICON} iconColor={BI_COLOR} title={BI_LABEL} />
      <div className={styles.shell}>
        <div className={styles.pageInner}>
          <h1 className={styles.pageHeading}>
            Welcome back.
          </h1>

          <section className={styles.section}>
            <div className={styles.cardGrid}>
              {apps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  className={styles.card}
                  onClick={app.open}
                  aria-label={`Open ${app.name}`}
                >
                  <span className={styles.cardIcon}>{app.icon}</span>
                  <span className={styles.cardTitle}>{app.name}</span>
                  <span className={styles.cardPanel}>
                    <span className={styles.cardDesc}>{app.description}</span>
                    <span className={styles.cardCta}>Open</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionHeading}>Reports</h2>
            </div>
            {catalog}
          </section>
        </div>
      </div>
    </div>
  );
}
