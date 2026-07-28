'use client';

import React, { useMemo, useState } from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { FILE_TYPE_ICONS } from '../projects/FileTypeIcon';
import styles from './pipelines.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import type { PipelineRow } from './PipelinesTab';

/** An ETL pipeline surfaced in the home list — a `metadata.etl` folder in
 *  Project & Files rather than a `pipelines` row. */
export interface EtlEntry {
  id: string;
  name: string;
  projectId: string;
  updatedAt: string;
}

interface Props {
  rows: PipelineRow[];
  etlEntries: EtlEntry[];
  loading: boolean;
  error: string | null;
  onNew: () => void;
  onRetry: () => void;
  onOpen: (row: PipelineRow) => void;
  onOpenEtl: (entry: EtlEntry) => void;
}

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return 'Just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / 86_400_000)}d ago`;
}

function MoreIcon() {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden focusable="false">
      <circle cx="3" cy="8" r="1.6" fill="#6b7280" />
      <circle cx="8" cy="8" r="1.6" fill="#6b7280" />
      <circle cx="13" cy="8" r="1.6" fill="#6b7280" />
    </svg>
  );
}

const KIND_LABEL: Record<PipelineRow['kind'], string> = {
  batch: 'Batch',
  streaming: 'Streaming',
};

const COMPUTE_LABEL: Record<PipelineRow['compute'], string> = {
  standard: 'Standard · Spark',
  faster: 'Faster · DataFusion',
  external: 'External',
};

const STATE_PRESET: Record<PipelineRow['state'], { label: string; cls: string }> = {
  active:   { label: 'Active',   cls: styles.statusActive },
  archived: { label: 'Archived', cls: styles.statusArchived },
};

interface DisplayRow {
  key: string;
  name: string;
  subtitle: string | null;
  icon: React.ReactNode;
  typeLabel: string;
  computeLabel: string;
  updatedAt: string;
  status: { label: string; cls: string };
  onOpen: () => void;
}

export default function PipelinesHome({ rows, etlEntries, loading, error, onNew, onRetry, onOpen, onOpenEtl }: Props) {
  const [query, setQuery] = useState('');

  // Merge real pipeline rows and ETL folders into one list, newest first.
  const items = useMemo<DisplayRow[]>(() => {
    const pipes: DisplayRow[] = rows.map((r) => ({
      key: `p:${r.id}`,
      name: r.name,
      subtitle: r.description ?? null,
      icon: renderIconByName('flow-branch', 16, '#3b82f6'),
      typeLabel: KIND_LABEL[r.kind],
      computeLabel: COMPUTE_LABEL[r.compute],
      updatedAt: r.updated_at,
      status: STATE_PRESET[r.state],
      onOpen: () => onOpen(r),
    }));
    const etls: DisplayRow[] = etlEntries.map((e) => ({
      key: `e:${e.id}`,
      name: e.name,
      subtitle: null,
      icon: renderIconByName(FILE_TYPE_ICONS.folder.bp, 16, FILE_TYPE_ICONS.folder.color),
      typeLabel: 'ETL',
      computeLabel: 'SQL · Python',
      updatedAt: e.updatedAt,
      status: STATE_PRESET.active,
      onOpen: () => onOpenEtl(e),
    }));
    return [...pipes, ...etls].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  }, [rows, etlEntries, onOpen, onOpenEtl]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((r) => r.name.toLowerCase().includes(q));
  }, [items, query]);

  let content: React.ReactNode;
  if (loading) {
    content = (
      <div className={styles.emptyWrap}>
        <div className={styles.loadingText}>Loading pipelines…</div>
      </div>
    );
  } else if (error) {
    content = (
      <div className={styles.emptyWrap}>
        <div className={styles.emptyCard}>
          <div className={styles.emptyTitle}>Couldn’t load pipelines</div>
          <div className={styles.emptySubtitle}>{error}</div>
          <button type="button" className={styles.outlineBtn} onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    );
  } else if (rows.length === 0 && etlEntries.length === 0) {
    content = (
      <div className={styles.emptyWrap}>
        <div className={styles.emptyCard}>
          <div className={styles.emptyIcon}>
            {renderIconByName('flow-branch', 28, '#3b82f6')}
          </div>
          <div className={styles.emptyTitle}>No pipelines yet</div>
          <div className={styles.emptySubtitle}>
            Build batch and streaming pipelines to transform your datasets — powered by Spark, DataFusion or external compute.
          </div>
          <button type="button" className={styles.primaryBtn} onClick={onNew}>
            <span className={styles.btnIcon}>{renderIconByName('add', 14, '#fff')}</span>
            Create new pipeline
          </button>
        </div>
      </div>
    );
  } else {
    content = (
      <div className={styles.pageInner}>
        <div className={styles.headerRow} style={{ justifyContent: 'flex-end' }}>
          <button type="button" className={styles.primaryBtn} onClick={onNew}>
            <span className={styles.btnIcon}>{renderIconByName('add', 14, '#fff')}</span>
            New pipeline
          </button>
        </div>
        <div className={styles.toolbar}>
          <div className={styles.searchWrap}>
            <span className={styles.searchIcon}>{renderIconByName('search', 14, '#9ca3af')}</span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pipelines"
              className={styles.searchInput}
            />
          </div>
          <span className={styles.countPill}>{filtered.length}</span>
        </div>

        <div className={styles.tableCard}>
          <div className={styles.tableHeader}>
            <span />
            <span>Name</span>
            <span>Type</span>
            <span>Compute</span>
            <span>Last updated</span>
            <span>State</span>
            <span />
          </div>
          {filtered.map((r) => (
            <div
              key={r.key}
              className={`${styles.tableRow} ${styles.tableRowClickable}`}
              role="button"
              tabIndex={0}
              onClick={r.onOpen}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.onOpen(); }
              }}
            >
              <span className={styles.rowIcon}>{r.icon}</span>
              <span className={styles.rowName}>
                <span className={styles.rowNameText}>{r.name}</span>
                {r.subtitle && <span className={styles.rowPath}>{r.subtitle}</span>}
              </span>
              <span className={styles.rowMuted}>{r.typeLabel}</span>
              <span className={styles.rowMuted}>{r.computeLabel}</span>
              <span className={styles.rowMuted}>{timeAgo(r.updatedAt)}</span>
              <span>
                <span className={`${styles.statusPill} ${r.status.cls}`}>{r.status.label}</span>
              </span>
              <button
                type="button"
                className={styles.rowMore}
                aria-label={`More actions for ${r.name}`}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreIcon />
              </button>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className={styles.tableEmpty}>No pipelines match “{query}”.</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.appFrame}>
      <AppTopBar icon="flow-branch" iconColor="#3b82f6" title="Data Pipeline" shadedIcon />
      <div className={styles.shell}>{content}</div>
    </div>
  );
}
