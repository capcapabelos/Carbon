// components/workspace/tabs/jupyter/PullRequestsView.tsx
//
// Full-overlay view for Pull Requests.
// Wired to real API endpoints:
//   GET  /api/notebooks/:id/pull-requests?state=open|merged|closed
//   POST /api/notebooks/:id/pull-requests  (via NewPullRequestView)
//
// Navigation flow:
//   list (this) → [click row] → PullRequestDetailView
//              → [New PR]     → NewPullRequestView

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GitPullRequest, Plus, Search } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import NewPullRequestView from './pull-requests/NewPullRequestView';
import PullRequestDetailView from './pull-requests/PullRequestDetailView';
import styles from './pull-requests/pull-requests.module.css';
import type { ListPullRequestsResponse, PullRequestDTO, PullRequestState } from '@/lib/branches/types';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

type Tab = PullRequestState; // 'open' | 'merged' | 'closed'

interface Props {
  notebookId: string;
  onBack: () => void;
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function PullRequestsView({ notebookId, onBack }: Props) {
  // ── View routing ───────────────────────────────────────────────
  const [view, setView] = useState<'list' | 'new' | 'detail'>('list');
  const [selectedPrNumber, setSelectedPrNumber] = useState<number | null>(null);

  // ── List state ─────────────────────────────────────────────────
  const [tab, setTab] = useState<Tab>('open');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pullRequests, setPullRequests] = useState<PullRequestDTO[]>([]);
  const [counts, setCounts] = useState({ open: 0, merged: 0, closed: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Debounce the search input (300 ms)
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => { if (debounceTimer.current) clearTimeout(debounceTimer.current); };
  }, [search]);

  // ── Fetch pull requests ────────────────────────────────────────
  const fetchPullRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ state: tab, limit: '50' });
      if (debouncedSearch) params.set('search', debouncedSearch);

      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests?${params.toString()}`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as ListPullRequestsResponse & { message?: string; error?: string })?.message || (body as { error?: string })?.error || `HTTP ${res.status}`);

      const typed = body as ListPullRequestsResponse;
      setPullRequests(Array.isArray(typed?.pullRequests) ? typed.pullRequests : []);
      if (typed?.counts) setCounts(typed.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch pull requests');
    } finally {
      setLoading(false);
    }
  }, [notebookId, tab, debouncedSearch]);

  useEffect(() => {
    if (view === 'list') fetchPullRequests();
  }, [fetchPullRequests, view]);

  // ── Handlers ───────────────────────────────────────────────────
  const handleTabChange = (t: Tab) => {
    setTab(t);
    setPullRequests([]); // clear stale rows while new tab loads
  };

  const handlePrCreated = (_pr: PullRequestDTO) => {
    // Navigate to list and refresh to show the new PR
    setView('list');
    fetchPullRequests();
  };

  const handleOpenDetail = (prNumber: number) => {
    setSelectedPrNumber(prNumber);
    setView('detail');
  };

  // ── Sub-view: New PR ───────────────────────────────────────────
  if (view === 'new') {
    return (
      <NewPullRequestView
        notebookId={notebookId}
        onBack={() => setView('list')}
        onCreated={handlePrCreated}
      />
    );
  }

  // ── Sub-view: Detail ───────────────────────────────────────────
  if (view === 'detail' && selectedPrNumber !== null) {
    return (
      <PullRequestDetailView
        notebookId={notebookId}
        prNumber={selectedPrNumber}
        onBack={() => setView('list')}
        onStateChange={() => {
          // Refresh list counts after merge/close
          setView('list');
          fetchPullRequests();
        }}
      />
    );
  }

  // ── List view ──────────────────────────────────────────────────
  return (
    <div className={styles.page}>
      {/* Back chevron */}
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        title="Back"
        className={styles.backBtn}
      >
        {renderIconByName('chevron-left', 16)}
      </button>

      <div className={styles.inner}>
        {/* Header */}
        <div className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>Pull requests</h1>
          <div className={styles.headerActions}>
            {/* Search box */}
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>
                <Search size={13} />
              </span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter pull requests"
                className={styles.searchInput}
              />
            </div>

            {/* New PR button */}
            <button
              type="button"
              onClick={() => setView('new')}
              className={styles.primaryBtn}
            >
              <Plus size={14} />
              New pull request
            </button>
          </div>
        </div>

        {/* Tab strip */}
        <div className={styles.tabStrip}>
          <div className={styles.tabs}>
            <TabButton
              active={tab === 'open'}
              label={`Open (${counts.open})`}
              onClick={() => handleTabChange('open')}
            />
            <TabButton
              active={tab === 'merged'}
              label={`Merged (${counts.merged})`}
              onClick={() => handleTabChange('merged')}
            />
            <TabButton
              active={tab === 'closed'}
              label={`Closed (${counts.closed})`}
              onClick={() => handleTabChange('closed')}
            />
          </div>
        </div>

        {/* PR table */}
        <div className={styles.table}>
          {loading ? (
            <div className={styles.loadingRow}>Loading pull requests…</div>
          ) : error ? (
            <div className={styles.errorRow}>{error}</div>
          ) : pullRequests.length === 0 ? (
            <EmptyState tab={tab} search={debouncedSearch} />
          ) : (
            pullRequests.map((pr) => (
              <PrRow
                key={pr.id}
                pr={pr}
                onClick={() => handleOpenDetail(pr.number)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────

function TabButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${styles.tab} ${active ? styles.tabActive : ''}`}
    >
      {label}
    </button>
  );
}

function PrRow({ pr, onClick }: { pr: PullRequestDTO; onClick: () => void }) {
  return (
    <div role="button" tabIndex={0} className={styles.prRow} onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}>
      <div className={styles.prMain}>
        {/* Meta line: number + title */}
        <div className={styles.prMeta}>
          <span className={styles.prNumber}>#{pr.number}</span>
          <span className={styles.prTitle}>{pr.title}</span>
        </div>

        {/* Branch chips */}
        <div className={styles.prBranches}>
          <span className={styles.branchChip}>
            {renderIconByName('git-branch', 10, '#374151')}
            {pr.headBranchName}
          </span>
          <span style={{ color: '#d1d5db' }}>→</span>
          <span className={styles.branchChip}>
            {renderIconByName('git-branch', 10, '#374151')}
            {pr.baseBranchName}
          </span>
        </div>

        {/* Sub-line: author + date */}
        <div className={styles.prSub}>
          {pr.createdBy ? `Opened by ${pr.createdBy.split('_').pop() ?? pr.createdBy}` : 'Opened'}{' '}
          · {new Date(pr.createdAt).toLocaleDateString()}
        </div>
      </div>

      {/* State badge */}
      <StateBadge state={pr.state} />
    </div>
  );
}

function StateBadge({ state }: { state: PullRequestState }) {
  if (state === 'open') {
    return (
      <span className={styles.badgeOpen}>
        <GitPullRequest size={11} />
        Open
      </span>
    );
  }
  if (state === 'merged') {
    return (
      <span className={styles.badgeMerged}>
        <GitPullRequest size={11} />
        Merged
      </span>
    );
  }
  return (
    <span className={styles.badgeClosed}>
      <GitPullRequest size={11} />
      Closed
    </span>
  );
}

function EmptyState({ tab, search }: { tab: Tab; search: string }) {
  const messages: Record<Tab, string> = {
    open: 'No open pull requests',
    merged: 'No merged pull requests',
    closed: 'No closed pull requests',
  };
  return (
    <div className={styles.emptyState}>
      <span className={styles.emptyIcon}>
        {renderIconByName('ban-circle', 36, '#9ca3af')}
      </span>
      <span className={styles.emptyLabel}>
        {search ? `No results for "${search}"` : messages[tab]}
      </span>
    </div>
  );
}
