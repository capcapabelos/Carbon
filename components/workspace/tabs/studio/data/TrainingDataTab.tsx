// components/workspace/tabs/studio/data/TrainingDataTab.tsx
/**
 * Training Data Explorer & Curation — "Centro de mando" for training pairs.
 *
 * Features:
 *   ■ Quality dashboard bar (total, active, excluded, avg quality, tokens, cost)
 *   ■ Toolbar: filters (status, purpose, phase, quality), search, auto-review, export
 *   ■ Bulk action bar (approve, exclude, flag multiple pairs)
 *   ■ Server-side paginated table (handles 100K+ pairs)
 *   ■ Side panel: view/edit individual pairs, navigate prev/next
 *   ■ Auto-review: quality threshold slider for bulk approve/exclude
 *
 * Data flow:
 *   GET /api/studio/pairs?userId=X&trainingRunId=Y&page=0&pageSize=50&...
 *   GET /api/studio/pairs?userId=X&trainingRunId=Y&stats=true
 *   PUT /api/studio/pairs { userId, pairId, updates }
 *   DELETE /api/studio/pairs?scope=low_quality&threshold=0.3
 */

'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import styles from './TrainingDataTab.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TrainingPair {
  id: string;
  training_run_id: string;
  user_id: string;
  purpose_id: string;
  pair_index: number;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  source_type: string | null;
  source_id: string | null;
  source_row_ids: string[] | null;
  quality_score: number;
  token_count: number;
  flagged: boolean;
  flag_reason: string | null;
  validated: boolean;
  validation_note: string | null;
  status: 'active' | 'excluded' | 'archived';
  metadata: {
    phase?: 'seed' | 'expand' | 'diversify';
    difficulty?: 'easy' | 'medium' | 'hard';
    strategy?: string;
    judgeScores?: {
      coherence: number;
      fidelity: number;
      complexity: number;
      utility: number;
      naturalness: number;
      overall: number;
    };
    [key: string]: any;
  };
  created_at: string;
}

interface PairStats {
  totalPairs: number;
  activePairs: number;
  excludedPairs: number;
  totalTokens: number;
  avgQuality: number;
  qualityDistribution: { excellent: number; good: number; fair: number; poor: number };
  perPurpose: Record<string, number>;
  estimatedCost: { openai_4o_mini: string; openai_4o: string; anthropic_haiku: string };
}

interface PurposeInfo {
  id: string;
  title: string;
  taskType: string;
  systemPrompt?: string;
}

type StatusFilter = 'active' | 'excluded' | 'all';
type PhaseFilter = 'all' | 'seed' | 'expand' | 'diversify';
type QualityFilter = 'all' | 'excellent' | 'good' | 'fair' | 'poor';
type DifficultyFilter = 'all' | 'easy' | 'medium' | 'hard';

interface Props {
  userId: string;
  trainingRunId: string;
  purposes: PurposeInfo[];
  runName?: string;
  onEditPurpose?: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function qualityTier(score: number): 'excellent' | 'good' | 'fair' | 'poor' {
  if (score >= 0.8) return 'excellent';
  if (score >= 0.6) return 'good';
  if (score >= 0.4) return 'fair';
  return 'poor';
}

function qualityColor(tier: string): string {
  if (tier === 'excellent') return '#4ade80';
  if (tier === 'good') return '#60a5fa';
  if (tier === 'fair') return '#fbbf24';
  return '#f87171';
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}

function phaseLabel(phase: string | undefined): string {
  if (phase === 'seed') return 'Seed';
  if (phase === 'expand') return 'Expand';
  if (phase === 'diversify') return 'Diversify';
  return '—';
}

function phaseStyle(phase: string | undefined): string {
  if (phase === 'seed') return styles.phaseSeed;
  if (phase === 'expand') return styles.phaseExpand;
  if (phase === 'diversify') return styles.phaseDiversify;
  return '';
}

function difficultyLabel(d: string | undefined): string {
  if (d === 'easy') return 'Easy';
  if (d === 'medium') return 'Medium';
  if (d === 'hard') return 'Hard';
  return '—';
}

function difficultyColor(d: string | undefined): string {
  if (d === 'easy') return '#4ade80';
  if (d === 'medium') return '#fbbf24';
  if (d === 'hard') return '#f87171';
  return 'var(--ws-text-tertiary)';
}

function turnCount(messages: Array<{ role: string }>): number {
  return messages.filter(m => m.role === 'user').length;
}

function strategyLabel(s: string | undefined): string {
  if (!s) return '';
  const map: Record<string, string> = {
    reformulate: 'Reformulated', partial_info: 'Partial info', entity_crossover: 'Entity swap',
    format_shift: 'Format shift', multi_turn: 'Multi-turn', specificity_gradient: 'Vague→precise',
    focus_rotation: 'Focus shift', negation: 'Edge case',
  };
  return map[s] || s;
}

const CheckIcon = () => (
  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round">
    <polyline points="3 8.5 6.5 12 13 4" />
  </svg>
);

const ChevronLeft = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 3L5 8l5 5" /></svg>
);

const ChevronRight = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 3l5 5-5 5" /></svg>
);

const SearchIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M11 11l3 3" /></svg>
);

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
);

const FlagIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 2v12M3 2l8 3.5L3 9" /></svg>
);

const ExcludeIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M4 4l8 8" /></svg>
);

const ExportIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 5l3-3 3 3" /></svg>
);

// ============================================================================
// COMPONENT
// ============================================================================

export default function TrainingDataTab({ userId, trainingRunId, purposes, runName, onEditPurpose }: Props) {
  // ── Data state ──
  const [pairs, setPairs] = useState<TrainingPair[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<PairStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingStats, setIsLoadingStats] = useState(true);

  // ── Pagination ──
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);

  // ── Filters ──
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('all');
  const [purposeFilter, setPurposeFilter] = useState<string>('all');
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const searchTimeout = useRef<NodeJS.Timeout | null>(null);

  // ── Selection ──
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // ── Side panel ──
  const [activePairId, setActivePairId] = useState<string | null>(null);
  const [editMessages, setEditMessages] = useState<TrainingPair['messages'] | null>(null);
  const [hasEdits, setHasEdits] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // ── Dropdowns ──
  const [showPurposeDropdown, setShowPurposeDropdown] = useState(false);
  const [showPhaseDropdown, setShowPhaseDropdown] = useState(false);
  const [showQualityDropdown, setShowQualityDropdown] = useState(false);
  const [showAutoReview, setShowAutoReview] = useState(false);
  const [autoReviewThreshold, setAutoReviewThreshold] = useState(0.6);

  const activePair = useMemo(() => pairs.find(p => p.id === activePairId) || null, [pairs, activePairId]);
  const activePairIndex = useMemo(() => pairs.findIndex(p => p.id === activePairId), [pairs, activePairId]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClick = () => {
      setShowPurposeDropdown(false);
      setShowPhaseDropdown(false);
      setShowQualityDropdown(false);
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, []);

  // ── Fetch pairs ──
  const fetchPairs = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({
        userId,
        trainingRunId,
        page: String(page),
        pageSize: String(pageSize),
        status: statusFilter === 'all' ? '' : statusFilter,
      });
      if (purposeFilter !== 'all') params.set('purposeId', purposeFilter);

      // Quality range: server-side via minQuality + maxQuality
      if (qualityFilter === 'excellent') {
        params.set('minQuality', '0.8');
      } else if (qualityFilter === 'good') {
        params.set('minQuality', '0.6');
        params.set('maxQuality', '0.8');
      } else if (qualityFilter === 'fair') {
        params.set('minQuality', '0.4');
        params.set('maxQuality', '0.6');
      } else if (qualityFilter === 'poor') {
        params.set('maxQuality', '0.4');
      }

      // Phase: server-side via metadata contains
      if (phaseFilter !== 'all') params.set('phase', phaseFilter);

      // Text search: server-side via messages::text ilike
      if (searchQuery) params.set('search', searchQuery);

      // Remove empty status param (so 'all' doesn't send status=)
      if (!params.get('status')) params.delete('status');

      const res = await fetch(`/api/studio/pairs?${params}`);
      if (!res.ok) throw new Error('Failed to fetch');
      const data = await res.json();

      setPairs(data.pairs || []);
      setTotal(data.total || 0);
    } catch (err) {
      console.error('[TrainingDataTab] Fetch error:', err);
      setPairs([]);
    } finally {
      setIsLoading(false);
    }
  }, [userId, trainingRunId, page, pageSize, statusFilter, purposeFilter, phaseFilter, qualityFilter, searchQuery]);

  // ── Fetch stats ──
  const fetchStats = useCallback(async () => {
    setIsLoadingStats(true);
    try {
      const res = await fetch(`/api/studio/pairs?userId=${userId}&trainingRunId=${trainingRunId}&stats=true`);
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setStats(data);
    } catch {
      setStats(null);
    } finally {
      setIsLoadingStats(false);
    }
  }, [userId, trainingRunId]);

  useEffect(() => { fetchPairs(); }, [fetchPairs]);
  useEffect(() => { fetchStats(); }, [fetchStats]);

  // ── Debounced search ──
  const handleSearchChange = useCallback((value: string) => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setSearchQuery(value);
      setPage(0);
    }, 400);
  }, []);

  // ── Selection ──
  const toggleSelect = useCallback((id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === pairs.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pairs.map(p => p.id)));
    }
  }, [pairs, selectedIds]);

  // ── Open pair detail ──
  const openPair = useCallback((pair: TrainingPair) => {
    setActivePairId(pair.id);
    // Only user + assistant are editable — system is managed at purpose level
    const editable = pair.messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ ...m }));
    setEditMessages(editable);
    setHasEdits(false);
  }, []);

  const closePair = useCallback(() => {
    setActivePairId(null);
    setEditMessages(null);
    setHasEdits(false);
  }, []);

  const navigatePair = useCallback((direction: 'prev' | 'next') => {
    const idx = activePairIndex;
    const target = direction === 'prev' ? idx - 1 : idx + 1;
    if (target >= 0 && target < pairs.length) {
      openPair(pairs[target]);
    }
  }, [activePairIndex, pairs, openPair]);

  // ── Edit message ──
  const handleEditMessage = useCallback((idx: number, content: string) => {
    if (!editMessages) return;
    const next = [...editMessages];
    next[idx] = { ...next[idx], content };
    setEditMessages(next);
    setHasEdits(true);
  }, [editMessages]);

  // ── Save edits ──
  const handleSave = useCallback(async () => {
    if (!activePair || !editMessages) return;
    setIsSaving(true);
    try {
      // Reconstruct full messages: original system prompt + edited user/assistant
      const systemMsg = activePair.messages.find(m => m.role === 'system');
      const fullMessages = [
        ...(systemMsg ? [systemMsg] : []),
        ...editMessages,
      ];

      const res = await fetch('/api/studio/pairs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          pairId: activePair.id,
          updates: { messages: fullMessages, validated: true },
        }),
      });
      if (!res.ok) throw new Error('Failed to save');
      const data = await res.json();

      // Update local state
      setPairs(prev => prev.map(p => p.id === activePair.id ? { ...p, ...data.pair } : p));
      setHasEdits(false);
      toast.success('Pair updated');
    } catch (err: any) {
      toast.error(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  }, [userId, activePair, editMessages]);

  // ── Single pair actions ──
  const updatePair = useCallback(async (pairId: string, updates: Record<string, any>) => {
    try {
      const res = await fetch('/api/studio/pairs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, pairId, updates }),
      });
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setPairs(prev => prev.map(p => p.id === pairId ? { ...p, ...data.pair } : p));
      fetchStats();
      return true;
    } catch {
      toast.error('Failed to update pair');
      return false;
    }
  }, [userId, fetchStats]);

  const handleFlag = useCallback(async (pairId: string) => {
    const ok = await updatePair(pairId, { flagged: true, flag_reason: 'Manual review flag' });
    if (ok) toast.success('Pair flagged');
  }, [updatePair]);

  const handleExclude = useCallback(async (pairId: string) => {
    const ok = await updatePair(pairId, { status: 'excluded' });
    if (ok) {
      toast.success('Pair excluded');
      if (pairId === activePairId) closePair();
    }
  }, [updatePair, activePairId, closePair]);

  const handleRestore = useCallback(async (pairId: string) => {
    const ok = await updatePair(pairId, { status: 'active' });
    if (ok) toast.success('Pair restored');
  }, [updatePair]);

  // ── Bulk actions ──
  const handleBulkAction = useCallback(async (action: 'approve' | 'exclude' | 'flag') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const updates = action === 'approve'
      ? { validated: true }
      : action === 'exclude'
        ? { status: 'excluded' }
        : { flagged: true, flag_reason: 'Bulk flag' };

    try {
      const res = await fetch('/api/studio/pairs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, pairIds: ids, updates }),
      });
      if (!res.ok) throw new Error('Bulk update failed');
      const data = await res.json();

      setSelectedIds(new Set());
      fetchPairs();
      fetchStats();
      toast.success(`${data.updated || ids.length} pairs ${action === 'approve' ? 'approved' : action === 'exclude' ? 'excluded' : 'flagged'}`);
    } catch (err: any) {
      toast.error(err.message || 'Bulk action failed');
    }
  }, [selectedIds, userId, fetchPairs, fetchStats]);

  // ── Auto-review ──
  const handleAutoReview = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/studio/pairs?userId=${userId}&trainingRunId=${trainingRunId}&scope=low_quality&threshold=${autoReviewThreshold}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      toast.success(`${data.excluded} low-quality pairs excluded (below ${(autoReviewThreshold * 100).toFixed(0)}%)`);
      setShowAutoReview(false);
      fetchPairs();
      fetchStats();
    } catch {
      toast.error('Auto-review failed');
    }
  }, [userId, trainingRunId, autoReviewThreshold, fetchPairs, fetchStats]);

  // ── Export JSONL ──
  const handleExport = useCallback(async () => {
    try {
      const url = `/api/studio/pairs?userId=${userId}&trainingRunId=${trainingRunId}&format=jsonl`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `training_${runName || trainingRunId}.jsonl`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success('JSONL exported');
    } catch {
      toast.error('Export failed');
    }
  }, [userId, trainingRunId, runName]);

  // ── Derived ──
  const totalPages = Math.ceil(total / pageSize);
  const allSelected = pairs.length > 0 && selectedIds.size === pairs.length;
  const someSelected = selectedIds.size > 0;

  // Purpose lookup
  const purposeMap = useMemo(() => {
    const map: Record<string, string> = {};
    purposes.forEach(p => { map[p.id] = p.title; });
    return map;
  }, [purposes]);

  // Estimate auto-review impact
  const autoReviewImpact = useMemo(() => {
    if (!stats?.qualityDistribution) return { approve: 0, exclude: 0 };
    const qd = stats.qualityDistribution;
    const t = autoReviewThreshold;
    let exclude = 0;
    if (t > 0.4) exclude += qd.poor || 0;
    if (t > 0.6) exclude += qd.fair || 0;
    if (t > 0.8) exclude += qd.good || 0;
    return { approve: (stats.activePairs || 0) - exclude, exclude };
  }, [stats, autoReviewThreshold]);

  // ══════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      <div className={`${styles.mainArea} ${activePairId ? styles.mainAreaShifted : ''}`}>

        {/* ═══ QUALITY DASHBOARD BAR ═══ */}
        {stats && (
          <div className={styles.dashboardBar}>
            <div className={styles.dashStat}>
              <span className={styles.dashStatValue}>{(stats.totalPairs ?? 0).toLocaleString()}</span>
              <span className={styles.dashStatLabel}>Total</span>
            </div>
            <div className={`${styles.dashStat} ${styles.dashStatGreen}`}>
              <span className={styles.dashStatValue}>{(stats.activePairs ?? 0).toLocaleString()}</span>
              <span className={styles.dashStatLabel}>Active</span>
            </div>
            {(stats.excludedPairs ?? 0) > 0 && (
              <div className={`${styles.dashStat} ${styles.dashStatRed}`}>
                <span className={styles.dashStatValue}>{(stats.excludedPairs ?? 0).toLocaleString()}</span>
                <span className={styles.dashStatLabel}>Excluded</span>
              </div>
            )}
            <div className={`${styles.dashStat} ${(stats.avgQuality ?? 0) >= 0.7 ? styles.dashStatGreen : (stats.avgQuality ?? 0) >= 0.5 ? styles.dashStatWarn : styles.dashStatRed}`}>
              <span className={styles.dashStatValue}>{Math.round((stats.avgQuality ?? 0) * 100)}%</span>
              <span className={styles.dashStatLabel}>Avg Quality</span>
            </div>
            <div className={styles.dashStat}>
              <span className={styles.dashStatValue}>{((stats.totalTokens ?? 0) / 1000).toFixed(1)}K</span>
              <span className={styles.dashStatLabel}>Tokens</span>
            </div>
            <div className={styles.dashSpacer} />
            <div className={styles.dashCostBadge}>
              Est. cost: {stats.estimatedCost?.openai_4o_mini || '—'}
              <span style={{ opacity: 0.5, fontSize: 10 }}>(4o-mini)</span>
            </div>
          </div>
        )}

        {/* ═══ TOOLBAR ═══ */}
        <div className={styles.toolbar}>
          {/* Status filter */}
          <div className={styles.filterGroup}>
            {(['active', 'excluded', 'all'] as StatusFilter[]).map(f => (
              <button
                key={f}
                className={`${styles.filterBtn} ${statusFilter === f ? styles.filterBtnActive : ''}`}
                onClick={() => { setStatusFilter(f); setPage(0); }}
              >
                {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          {/* Purpose filter */}
          {purposes.length > 1 && (
            <div className={styles.filterDropdown} onClick={e => e.stopPropagation()}>
              <button
                className={`${styles.filterDropdownBtn} ${purposeFilter !== 'all' ? styles.filterDropdownBtnActive : ''}`}
                onClick={() => setShowPurposeDropdown(!showPurposeDropdown)}
              >
                {purposeFilter === 'all' ? 'Purpose' : truncate(purposeMap[purposeFilter] || purposeFilter, 16)}
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg>
              </button>
              {showPurposeDropdown && (
                <div className={styles.filterDropdownMenu}>
                  <div
                    className={`${styles.filterDropdownItem} ${purposeFilter === 'all' ? styles.filterDropdownItemActive : ''}`}
                    onClick={() => { setPurposeFilter('all'); setShowPurposeDropdown(false); setPage(0); }}
                  >All purposes</div>
                  {purposes.map(p => (
                    <div
                      key={p.id}
                      className={`${styles.filterDropdownItem} ${purposeFilter === p.id ? styles.filterDropdownItemActive : ''}`}
                      onClick={() => { setPurposeFilter(p.id); setShowPurposeDropdown(false); setPage(0); }}
                    >
                      {p.title}
                      <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.5 }}>{stats?.perPurpose?.[p.id] || 0}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Phase filter */}
          <div className={styles.filterDropdown} onClick={e => e.stopPropagation()}>
            <button
              className={`${styles.filterDropdownBtn} ${phaseFilter !== 'all' ? styles.filterDropdownBtnActive : ''}`}
              onClick={() => setShowPhaseDropdown(!showPhaseDropdown)}
            >
              {phaseFilter === 'all' ? 'Phase' : phaseLabel(phaseFilter)}
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg>
            </button>
            {showPhaseDropdown && (
              <div className={styles.filterDropdownMenu}>
                {(['all', 'seed', 'expand', 'diversify'] as PhaseFilter[]).map(f => (
                  <div
                    key={f}
                    className={`${styles.filterDropdownItem} ${phaseFilter === f ? styles.filterDropdownItemActive : ''}`}
                    onClick={() => { setPhaseFilter(f); setShowPhaseDropdown(false); setPage(0); }}
                  >
                    {f === 'all' ? 'All phases' : (
                      <>
                        <span className={styles.filterDropdownDot} style={{ background: f === 'seed' ? '#a78bfa' : f === 'expand' ? '#60a5fa' : '#4ade80' }} />
                        {phaseLabel(f)}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quality filter */}
          <div className={styles.filterDropdown} onClick={e => e.stopPropagation()}>
            <button
              className={`${styles.filterDropdownBtn} ${qualityFilter !== 'all' ? styles.filterDropdownBtnActive : ''}`}
              onClick={() => setShowQualityDropdown(!showQualityDropdown)}
            >
              {qualityFilter === 'all' ? 'Quality' : qualityFilter.charAt(0).toUpperCase() + qualityFilter.slice(1)}
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6l4 4 4-4" /></svg>
            </button>
            {showQualityDropdown && (
              <div className={styles.filterDropdownMenu}>
                {(['all', 'excellent', 'good', 'fair', 'poor'] as QualityFilter[]).map(f => (
                  <div
                    key={f}
                    className={`${styles.filterDropdownItem} ${qualityFilter === f ? styles.filterDropdownItemActive : ''}`}
                    onClick={() => { setQualityFilter(f); setShowQualityDropdown(false); setPage(0); }}
                  >
                    {f === 'all' ? 'All quality' : (
                      <>
                        <span className={styles.filterDropdownDot} style={{ background: qualityColor(f) }} />
                        {f.charAt(0).toUpperCase() + f.slice(1)}
                        {stats && <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.5 }}>{(stats.qualityDistribution as any)?.[f] || 0}</span>}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Search */}
          <div className={styles.searchBox}>
            <SearchIcon />
            <input
              placeholder="Search pairs…"
              onChange={e => handleSearchChange(e.target.value)}
            />
          </div>

          <div className={styles.toolbarSpacer} />

          {/* Auto-review */}
          <div className={styles.autoReviewWrap} onClick={e => e.stopPropagation()}>
            <button
              className={`${styles.toolBtn} ${showAutoReview ? styles.filterDropdownBtnActive : ''}`}
              onClick={() => setShowAutoReview(!showAutoReview)}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 1v14M1 8h14" /><circle cx="8" cy="8" r="3" /></svg>
              Auto-review
            </button>
            {showAutoReview && (
              <div className={styles.autoReviewDropdown}>
                <div className={styles.autoReviewTitle}>Quality threshold</div>
                <div className={styles.autoReviewDesc}>
                  Pairs below this quality score will be excluded. Pairs above will remain active.
                </div>
                <input
                  type="range"
                  className={styles.autoReviewSlider}
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={autoReviewThreshold}
                  onChange={e => setAutoReviewThreshold(parseFloat(e.target.value))}
                />
                <div className={styles.autoReviewStats}>
                  <span className={styles.autoReviewStatsApprove}>
                    ✓ {autoReviewImpact.approve.toLocaleString()} keep
                  </span>
                  <span style={{ color: 'var(--ws-text-tertiary)' }}>
                    Threshold: {(autoReviewThreshold * 100).toFixed(0)}%
                  </span>
                  <span className={styles.autoReviewStatsExclude}>
                    ✕ {autoReviewImpact.exclude.toLocaleString()} exclude
                  </span>
                </div>
                <button className={styles.autoReviewApply} onClick={handleAutoReview}>
                  Apply auto-review
                </button>
              </div>
            )}
          </div>

          {/* Export */}
          <button className={styles.toolBtn} onClick={handleExport}>
            <ExportIcon /> Export JSONL
          </button>
        </div>

        {/* ═══ BULK ACTION BAR ═══ */}
        {someSelected && (
          <div className={styles.bulkBar}>
            <span className={styles.bulkCount}>{selectedIds.size} selected</span>
            <button className={`${styles.bulkBtn} ${styles.bulkBtnApprove}`} onClick={() => handleBulkAction('approve')}>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 8.5 6.5 12 13 4" /></svg>
              Approve
            </button>
            <button className={`${styles.bulkBtn} ${styles.bulkBtnExclude}`} onClick={() => handleBulkAction('exclude')}>
              <ExcludeIcon /> Exclude
            </button>
            <button className={`${styles.bulkBtn} ${styles.bulkBtnFlag}`} onClick={() => handleBulkAction('flag')}>
              <FlagIcon /> Flag
            </button>
            <div className={styles.bulkSpacer} />
            <button className={styles.bulkClear} onClick={() => setSelectedIds(new Set())}>Clear selection</button>
          </div>
        )}

        {/* ═══ TABLE ═══ */}
        <div className={styles.tableWrap}>
          {/* Header */}
          <div className={styles.tableHead}>
            <div className={styles.tableHeadCheck}>
              <div
                className={`${styles.checkbox} ${allSelected ? styles.checkboxChecked : ''}`}
                onClick={toggleSelectAll}
              >
                {allSelected && <CheckIcon />}
              </div>
            </div>
            <span className={styles.tableHeadCell}>#</span>
            <span className={styles.tableHeadCell}>User message</span>
            <span className={styles.tableHeadCell}>Assistant response</span>
            <span className={styles.tableHeadCell}>Purpose</span>
            <span className={styles.tableHeadCell}>Phase</span>
            <span className={styles.tableHeadCell}>Difficulty</span>
            <span className={styles.tableHeadCell}>Quality</span>
            <span className={styles.tableHeadCell}></span>
          </div>

          {/* Loading */}
          {isLoading ? (
            <div className={styles.loadingWrap}>
              <div className={styles.spinner} /> Loading pairs…
            </div>
          ) : pairs.length === 0 ? (
            <div className={styles.emptyState}>
              <svg className={styles.emptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="6" y="10" width="36" height="28" rx="3" />
                <path d="M6 18h36M18 18v20" />
              </svg>
              <h3 className={styles.emptyTitle}>
                {searchQuery ? `No results for "${searchQuery}"` : 'No training pairs'}
              </h3>
              <p className={styles.emptyDesc}>
                {searchQuery ? 'Try different search terms or adjust your filters.' : 'Generate training pairs from the wizard to get started.'}
              </p>
            </div>
          ) : (
            /* Rows */
            pairs.map(pair => {
              const isSelected = selectedIds.has(pair.id);
              const userMsg = pair.messages.find(m => m.role === 'user')?.content || '';
              const asstMsg = pair.messages.find(m => m.role === 'assistant')?.content || '';
              const tier = qualityTier(pair.quality_score);
              const phase = pair.metadata?.phase;
              const difficulty = pair.metadata?.difficulty;
              const turns = turnCount(pair.messages);

              return (
                <div
                  key={pair.id}
                  className={[
                    styles.tableRow,
                    isSelected ? styles.tableRowSelected : '',
                    pair.status === 'excluded' ? styles.tableRowExcluded : '',
                    pair.flagged ? styles.tableRowFlagged : '',
                  ].filter(Boolean).join(' ')}
                  onClick={() => openPair(pair)}
                >
                  <div className={styles.tableHeadCheck}>
                    <div
                      className={`${styles.checkbox} ${isSelected ? styles.checkboxChecked : ''}`}
                      onClick={e => toggleSelect(pair.id, e)}
                    >
                      {isSelected && <CheckIcon />}
                    </div>
                  </div>
                  <span className={styles.cellIndex}>{pair.pair_index + 1}</span>
                  <span className={`${styles.cellPreview} ${styles.cellPreviewUser}`}>
                    {turns > 1 && <span className={styles.turnBadge}>{turns}t</span>}
                    {truncate(userMsg, 85)}
                  </span>
                  <span className={styles.cellPreview}>{truncate(asstMsg, 85)}</span>
                  <span className={styles.cellPurpose}>{truncate(purposeMap[pair.purpose_id] || '—', 20)}</span>
                  <div>
                    <span className={`${styles.phaseBadge} ${phaseStyle(phase)}`}>{phaseLabel(phase)}</span>
                  </div>
                  <div>
                    <span className={styles.difficultyBadge} style={{ color: difficultyColor(difficulty) }}>
                      {difficultyLabel(difficulty)}
                    </span>
                  </div>
                  <div className={styles.qualityCell}>
                    <span className={`${styles.qualityDot} ${
                      tier === 'excellent' ? styles.qualityDotExcellent :
                      tier === 'good' ? styles.qualityDotGood :
                      tier === 'fair' ? styles.qualityDotFair : styles.qualityDotPoor
                    }`} />
                    <span className={styles.qualityValue}>{(pair.quality_score * 100).toFixed(0)}%</span>
                  </div>
                  <div className={styles.rowActions}>
                    {pair.status === 'active' ? (
                      <button
                        className={`${styles.rowActionBtn} ${styles.rowActionBtnDanger}`}
                        title="Exclude"
                        onClick={e => { e.stopPropagation(); handleExclude(pair.id); }}
                      >
                        <ExcludeIcon />
                      </button>
                    ) : (
                      <button
                        className={styles.rowActionBtn}
                        title="Restore"
                        onClick={e => { e.stopPropagation(); handleRestore(pair.id); }}
                      >
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 8a6 6 0 1111-3M2 3v5h5" /></svg>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* ═══ PAGINATION ═══ */}
        {total > 0 && (
          <div className={styles.pagination}>
            <span className={styles.paginationInfo}>
              {(page * pageSize + 1).toLocaleString()}–{Math.min((page + 1) * pageSize, total).toLocaleString()} of {total.toLocaleString()} pairs
            </span>
            <div className={styles.paginationControls}>
              <select
                className={styles.pageSizeSelect}
                value={pageSize}
                onChange={e => { setPageSize(Number(e.target.value)); setPage(0); }}
              >
                {[25, 50, 100, 200].map(n => (
                  <option key={n} value={n}>{n} / page</option>
                ))}
              </select>
              <button className={styles.pageBtn} disabled={page === 0} onClick={() => setPage(0)}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 3L6 8l5 5M5 3v10" /></svg>
              </button>
              <button className={styles.pageBtn} disabled={page === 0} onClick={() => setPage(p => p - 1)}>
                <ChevronLeft />
              </button>
              <span style={{ fontSize: 12, color: 'var(--ws-text-secondary)', padding: '0 6px', fontVariantNumeric: 'tabular-nums' }}>
                {page + 1} / {totalPages}
              </span>
              <button className={styles.pageBtn} disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
                <ChevronRight />
              </button>
              <button className={styles.pageBtn} disabled={page >= totalPages - 1} onClick={() => setPage(totalPages - 1)}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 3l5 5-5 5M11 3v10" /></svg>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ═══ SIDE PANEL ═══ */}
      {activePair && editMessages && (
        <div className={styles.sidePanel}>
          {/* Header */}
          <div className={styles.sidePanelHeader}>
            <span className={styles.sidePanelTitle}>Pair #{activePair.pair_index + 1}</span>
            <span className={`${styles.phaseBadge} ${phaseStyle(activePair.metadata?.phase)}`}>
              {phaseLabel(activePair.metadata?.phase)}
            </span>
            {activePair.flagged && (
              <span style={{ color: '#fbbf24', fontSize: 11, fontWeight: 600 }}>⚑ Flagged</span>
            )}
            {activePair.validated && (
              <span style={{ color: '#4ade80', fontSize: 11, fontWeight: 600 }}>✓ Validated</span>
            )}
            <button className={styles.sidePanelClose} onClick={closePair}>
              <CloseIcon />
            </button>
          </div>

          {/* Quality bar + judge scores */}
          <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--ws-border, rgba(255,255,255,0.05))' }}>
            <div className={styles.qualityBar}>
              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', fontWeight: 500 }}>Quality</span>
              <div className={styles.qualityBarTrack}>
                <div
                  className={`${styles.qualityBarFill} ${
                    qualityTier(activePair.quality_score) === 'excellent' ? styles.qualityBarFillExcellent :
                    qualityTier(activePair.quality_score) === 'good' ? styles.qualityBarFillGood :
                    qualityTier(activePair.quality_score) === 'fair' ? styles.qualityBarFillFair :
                    styles.qualityBarFillPoor
                  }`}
                  style={{ width: `${activePair.quality_score * 100}%` }}
                />
              </div>
              <span className={styles.qualityBarValue} style={{ color: qualityColor(qualityTier(activePair.quality_score)) }}>
                {(activePair.quality_score * 100).toFixed(0)}%
              </span>
            </div>

            {/* 5-axis judge scores (if available) */}
            {activePair.metadata?.judgeScores && (
              <div className={styles.judgeScores}>
                {(['coherence', 'fidelity', 'complexity', 'utility', 'naturalness'] as const).map(axis => {
                  const score = (activePair.metadata.judgeScores as any)?.[axis] || 0;
                  return (
                    <div key={axis} className={styles.judgeScoreRow}>
                      <span className={styles.judgeScoreLabel}>{axis}</span>
                      <div className={styles.judgeScoreTrack}>
                        <div className={styles.judgeScoreFill} style={{ width: `${score * 100}%`, background: score >= 0.7 ? '#4ade80' : score >= 0.5 ? '#fbbf24' : '#f87171' }} />
                      </div>
                      <span className={styles.judgeScoreValue}>{(score * 100).toFixed(0)}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Difficulty + strategy badges */}
            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              {activePair.metadata?.difficulty && (
                <span className={styles.difficultyBadge} style={{ color: difficultyColor(activePair.metadata.difficulty), fontSize: 11 }}>
                  {difficultyLabel(activePair.metadata.difficulty)}
                </span>
              )}
              {activePair.metadata?.strategy && (
                <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', background: 'rgba(255,255,255,0.04)', padding: '2px 8px', borderRadius: 4, border: '1px solid rgba(255,255,255,0.06)' }}>
                  {strategyLabel(activePair.metadata.strategy)}
                </span>
              )}
              {turnCount(activePair.messages) > 1 && (
                <span style={{ fontSize: 11, color: '#a78bfa', background: 'rgba(167,139,250,0.08)', padding: '2px 8px', borderRadius: 4, border: '1px solid rgba(167,139,250,0.15)' }}>
                  {turnCount(activePair.messages)} turns
                </span>
              )}
            </div>
          </div>

          {/* Body: purpose context + editable messages */}
          <div className={styles.sidePanelBody}>
            {/* Purpose context — read-only */}
            {(() => {
              const purposeTitle = purposeMap[activePair.purpose_id] || 'Unknown purpose';
              const purposeInfo = purposes.find(p => p.id === activePair.purpose_id);
              const systemContent = activePair.messages.find(m => m.role === 'system')?.content;
              return (
                <div className={styles.purposeContext}>
                  <div className={styles.purposeContextHeader}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                      <circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.5" /><circle cx="8" cy="8" r="0.5" fill="currentColor" />
                    </svg>
                    <span className={styles.purposeContextTitle}>{purposeTitle}</span>
                    {purposeInfo?.taskType && (
                      <span className={styles.purposeContextBadge}>{purposeInfo.taskType}</span>
                    )}
                    {onEditPurpose && (
                      <button className={styles.purposeContextEdit} onClick={onEditPurpose}>
                        Edit purpose
                      </button>
                    )}
                  </div>
                  {systemContent && (
                    <div className={styles.purposeContextBody}>
                      {systemContent.length > 200 ? systemContent.slice(0, 200) + '…' : systemContent}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* User + Assistant — editable, with turn numbers for multi-turn */}
            {(() => {
              const turns = turnCount(activePair.messages);
              let turnNum = 0;
              return editMessages.map((msg, idx) => {
                if (msg.role === 'user') turnNum++;
                return (
                  <div key={idx} className={styles.msgBlock}>
                    <span className={`${styles.msgRole} ${
                      msg.role === 'user' ? styles.msgRoleUser : styles.msgRoleAssistant
                    }`}>
                      <span className={styles.msgRoleDot} />
                      {msg.role}{turns > 1 ? ` (turn ${turnNum})` : ''}
                    </span>
                    <textarea
                      className={styles.msgTextarea}
                      value={msg.content}
                      onChange={e => handleEditMessage(idx, e.target.value)}
                      rows={Math.max(3, Math.ceil(msg.content.length / 60))}
                    />
                  </div>
                );
              });
            })()}

            {/* Metadata */}
            <div className={styles.sidePanelMetas}>
              {activePair.source_type && (
                <span className={styles.metaTag}>
                  <span className={styles.metaTagLabel}>Source:</span>
                  {activePair.source_type}
                </span>
              )}
              <span className={styles.metaTag}>
                <span className={styles.metaTagLabel}>Tokens:</span>
                {activePair.token_count.toLocaleString()}
              </span>
              <span className={styles.metaTag}>
                <span className={styles.metaTagLabel}>Status:</span>
                {activePair.status}
              </span>
              {activePair.source_row_ids && activePair.source_row_ids.length > 0 && (
                <span className={styles.metaTag}>
                  <span className={styles.metaTagLabel}>Rows:</span>
                  {activePair.source_row_ids.join(', ')}
                </span>
              )}
              {activePair.flag_reason && (
                <span className={styles.metaTag} style={{ borderColor: 'rgba(251,191,36,0.2)', color: '#fbbf24' }}>
                  <span className={styles.metaTagLabel}>Flag:</span>
                  {activePair.flag_reason}
                </span>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className={styles.sidePanelFooter}>
            {activePair.status === 'active' && (
              <>
                <button className={`${styles.sidePanelFooterBtn} ${styles.btnFlag}`} onClick={() => handleFlag(activePair.id)}>
                  <FlagIcon /> Flag
                </button>
                <button className={`${styles.sidePanelFooterBtn} ${styles.btnExclude}`} onClick={() => handleExclude(activePair.id)}>
                  <ExcludeIcon /> Exclude
                </button>
              </>
            )}
            {activePair.status === 'excluded' && (
              <button className={styles.sidePanelFooterBtn} style={{ color: '#60a5fa', background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.15)' }} onClick={() => handleRestore(activePair.id)}>
                Restore
              </button>
            )}
            <button
              className={`${styles.sidePanelFooterBtn} ${styles.btnSave}`}
              onClick={handleSave}
              disabled={!hasEdits || isSaving}
            >
              {isSaving ? 'Saving…' : 'Save edits'}
            </button>
            <div className={styles.sidePanelNav}>
              <button className={styles.navBtn} disabled={activePairIndex <= 0} onClick={() => navigatePair('prev')}>
                <ChevronLeft />
              </button>
              <button className={styles.navBtn} disabled={activePairIndex >= pairs.length - 1} onClick={() => navigatePair('next')}>
                <ChevronRight />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}