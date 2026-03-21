// components/workspace/tabs/twin/folders/TwinKnowledgeView.tsx
// ═══════════════════════════════════════════════════════════════════
// Twin Knowledge View v5.1 — Reactive Sync + DeepWiki Refresh
//
// v5.1: Knowledge Sync Reactor integration. Generation-based polling
//       replaces time-based heartbeat. DeepWiki-style "Refresh this
//       knowledge" panel shows last indexed timestamp + manual trigger.
//       Auto-detects stale knowledge via scaffold_generation counter.
//
// v5.0: SectionRenderer handles 'map' ContentSections from the
//       twin-scaffolder v3.0. buildSections maps type='map' to the
//       new section type. MapRenderer renders interactive geo maps
//       inline in snippets — point_map, choropleth, geo_heatmap.
//
// v4.3: SectionRenderer handles 'chart' ContentSections.
// v4.2: Scaffold-aware polling replaces warmStatus dependency.
// v4.1: Sidebar shows recent chats when chatMode is active.
// v4.0: Ciro chat is LIVE. Floating input works.
// v3.1: Auto-refresh when twin pipeline completes.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useTwinKnowledge, type KnowledgeItem, type KnowledgeTree } from '../hooks/useTwinKnowledge';
import { useCiroChat } from '../hooks/useCiroChat';
import MermaidDiagram from './MermaidDiagram';
import ChartRenderer from './utils/ChartRenderer';
import type { ChartSpec } from './utils/ChartRenderer';
import MapRenderer from './utils/MapRenderer';
import type { MapSpec } from './utils/MapRenderer';
import CiroChat from '../chat/CiroChat';
import s from './twinKnowledge.module.css';
import c from '../chat/ciroChat.module.css';

// ════════════════════════════════════════════════════════════════
// SECTION TYPES + BUILDER
// ════════════════════════════════════════════════════════════════

interface SnippetSection {
  id: string;
  title: string;
  type: 'text' | 'metrics' | 'schema' | 'segments' | 'connections' | 'health_bar' | 'diagram' | 'table' | 'chart' | 'map';
  content: any;
}

function buildSections(item: KnowledgeItem): SnippetSection[] {
  const meta = item.metadata || {};
  if (meta.content && Array.isArray(meta.content) && meta.content.length > 0) {
    return meta.content.map((sec: any) => ({
      id: sec.id || 'section',
      title: sec.title || 'Content',
      type: sec.type === 'prose' ? 'text'
           : sec.type === 'diagram' ? 'diagram'
           : sec.type === 'table' ? 'table'
           : sec.type === 'chart' ? 'chart'
           : sec.type === 'map' ? 'map'
           : sec.type === 'keyvalue' ? 'schema'
           : sec.type === 'list' ? 'text'
           : 'text',
      content: sec.type === 'table'
        ? { headers: sec.headers || [], rows: sec.tableRows || [] }
        : sec.type === 'chart'
        ? sec.chartSpec
        : sec.type === 'map'
        ? sec.mapSpec
        : (sec.body || sec.items?.join('\n') || ''),
    }));
  }
  const sections: SnippetSection[] = [];
  if (meta.description || meta.reason) {
    sections.push({ id: 'overview', title: 'Overview', type: 'text', content: meta.description || meta.reason });
  }
  if (meta.focusEntities && meta.focusEntities.length > 0) {
    sections.push({ id: 'focus', title: 'Focus', type: 'text', content: meta.focusEntities.join(', ') });
  }
  if (sections.length === 0) {
    sections.push({ id: 'default', title: 'Summary', type: 'text', content: meta.reason || 'This snippet will be populated when the twin pipeline runs.' });
  }
  return sections;
}

const ICONS: Record<string, string> = {
  radar: '◎', cube: '◆', link: '⟷', flask: '⚗', pulse: '♡', bolt: '⚡',
  shield: '◈', scope: '◉', workflow: '⇶', report: '▤', chart: '▥',
  settings: '⚙', globe: '◐', alert: '▲', grid: '⊞',
};
function getIcon(icon: string | null): string { return icon ? (ICONS[icon] || '◇') : ''; }

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = now - then;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

// ════════════════════════════════════════════════════════════════
// COMPONENT
// ════════════════════════════════════════════════════════════════

interface Props {
  onBack: () => void;
  projectId: string;
  warmStatus?: 'idle' | 'enriching' | 'done';
}

export default function TwinKnowledgeView({ onBack, projectId, warmStatus }: Props) {
  const { userId } = useAuth();
  const knowledge = useTwinKnowledge(userId ?? null, projectId);
  const { tree, activeSnippet, activeSnippetId, breadcrumbs, stats, isLoading } = knowledge;

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState('');
  const [scaffolding, setScaffolding] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const prevTreeLenRef = useRef(0);

  // ════════════════════════════════════════════════════════════
  // CIRO CHAT
  // ════════════════════════════════════════════════════════════

  const [chatMode, setChatMode] = useState(false);

  const activeFolderName = useMemo(() => {
    if (!activeSnippet) return '';
    for (const folder of tree) {
      if (folder.children?.some(ch => ch.id === activeSnippetId)) return folder.name;
    }
    return '';
  }, [tree, activeSnippet, activeSnippetId]);

  const chat = useCiroChat({
    snippetId: activeSnippetId,
    projectId,
    snippetName: activeSnippet?.name || '',
    folderName: activeFolderName,
    category: activeSnippet?.metadata?.category || 'general',
  });

  useEffect(() => { setChatMode(false); }, [activeSnippetId]);

  const exitChatMode = useCallback(() => {
    setChatMode(false);
    chat.newChat();
  }, [chat]);

  const floatingInputRef = useRef<HTMLInputElement>(null);
  const handleFloatingSend = useCallback(() => {
    const input = floatingInputRef.current;
    if (!input) return;
    const question = input.value.trim();
    if (!question) return;
    input.value = '';
    chat.send(question);
    setChatMode(true);
  }, [chat]);

  // ════════════════════════════════════════════════════════════
  // REACTIVE KNOWLEDGE SYNC — Generation-based polling
  // ════════════════════════════════════════════════════════════
  // Instead of time-based heartbeat, we poll scaffold_generation
  // from the server. When generation increments, we refetch.
  // This is how DeepWiki detects "wiki updated" — generation counter.

  const [scaffoldGen, setScaffoldGen] = useState<number>(0);
  const [lastIndexedAt, setLastIndexedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showRefreshPanel, setShowRefreshPanel] = useState(false);
  const genPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Poll scaffold generation every 10s — lightweight (single row read)
  useEffect(() => {
    if (!userId || !projectId) return;

    const pollGeneration = async () => {
      try {
        const res = await fetch(`/api/model/twin?action=scaffold-status&projectId=${projectId}`);
        if (!res.ok) return;
        const data = await res.json();
        const serverGen = data.generation || 0;
        const serverUpdatedAt = data.updatedAt || null;

        if (serverUpdatedAt) setLastIndexedAt(serverUpdatedAt);

        if (serverGen > scaffoldGen) {
          setScaffoldGen(serverGen);
          // New generation detected — refetch knowledge
          knowledge.refetch();
          setJustRefreshed(true);
          setTimeout(() => setJustRefreshed(false), 3000);
        }
      } catch {
        // Silent — polling failure is not critical
      }
    };

    // Initial check
    pollGeneration();

    // Poll every 10s (more efficient than 20s heartbeat because
    // it's a single metadata field read, not a full project_files query)
    genPollRef.current = setInterval(pollGeneration, 10_000);

    return () => {
      if (genPollRef.current) {
        clearInterval(genPollRef.current);
        genPollRef.current = null;
      }
    };
  }, [userId, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ════════════════════════════════════════════════════════════
  // MANUAL REFRESH — DeepWiki-style "Refresh this knowledge"
  // Quick: re-scaffolds with current enrichment + fresh counts
  // Full: enqueues complete Digital Twin pipeline (takes longer)
  // ════════════════════════════════════════════════════════════

  const handleQuickRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh-knowledge', mode: 'quick', projectId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.generation) setScaffoldGen(data.generation);
        if (data.updatedAt) setLastIndexedAt(data.updatedAt);
        await knowledge.refetch();
        setJustRefreshed(true);
        setTimeout(() => setJustRefreshed(false), 3000);
      }
    } catch (err) {
      console.error('[TwinKnowledge] Quick refresh failed:', err);
    } finally {
      setRefreshing(false);
      setShowRefreshPanel(false);
    }
  }, [refreshing, knowledge, projectId]);

  const handleFullRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh-knowledge', mode: 'full', projectId }),
      });
      // Full refresh enqueues a pipeline job — it'll take a while.
      // Start fast-polling to detect when it finishes.
      if (!fastPollRef.current) {
        fastPollRef.current = setInterval(() => { knowledge.refetch(); }, 8_000);
        fastPollTimeoutRef.current = setTimeout(() => {
          if (fastPollRef.current) { clearInterval(fastPollRef.current); fastPollRef.current = null; }
        }, 300_000); // poll for up to 5 minutes
      }
    } catch (err) {
      console.error('[TwinKnowledge] Full refresh failed:', err);
    } finally {
      setRefreshing(false);
      setShowRefreshPanel(false);
    }
  }, [refreshing, knowledge, projectId]);

  // Legacy heartbeat for backward compat (extended to 300s, lower frequency)
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heartbeatTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fastPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fastPollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!userId || !projectId) return;
    // Reduced frequency — generation polling handles the fast path now
    heartbeatRef.current = setInterval(() => { knowledge.refetch(); }, 30_000);
    heartbeatTimeoutRef.current = setTimeout(() => {
      if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
    }, 300_000); // Extended from 180s to 300s
    return () => {
      if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
      if (heartbeatTimeoutRef.current) { clearTimeout(heartbeatTimeoutRef.current); heartbeatTimeoutRef.current = null; }
    };
  }, [userId, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (warmStatus !== 'enriching' && warmStatus !== 'done') return;
    if (fastPollRef.current) return;
    fastPollRef.current = setInterval(() => { knowledge.refetch(); }, 12_000);
    fastPollTimeoutRef.current = setTimeout(() => {
      if (fastPollRef.current) { clearInterval(fastPollRef.current); fastPollRef.current = null; }
    }, 180_000);
    return () => {
      if (fastPollRef.current) { clearInterval(fastPollRef.current); fastPollRef.current = null; }
      if (fastPollTimeoutRef.current) { clearTimeout(fastPollTimeoutRef.current); fastPollTimeoutRef.current = null; }
    };
  }, [warmStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // ════════════════════════════════════════════════════════════

  const handleGenerate = useCallback(async () => {
    if (scaffolding) return;
    setScaffolding(true);
    try {
      await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scaffold-knowledge', projectId }),
      });
      await knowledge.refetch();
    } catch (err) {
      console.error('[TwinKnowledge] Generate failed:', err);
    } finally {
      setScaffolding(false);
    }
  }, [scaffolding, knowledge, projectId]);

  useEffect(() => {
    if (tree.length > 0 && expandedFolders.size === 0) {
      setExpandedFolders(new Set([tree[0].id]));
      if (tree[0].children?.length > 0 && !activeSnippetId) {
        knowledge.selectSnippet(tree[0].children[0].id);
      }
    }
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tree.length > prevTreeLenRef.current && prevTreeLenRef.current > 0) {
      const newIds = tree.filter(f => !expandedFolders.has(f.id)).map(f => f.id);
      if (newIds.length > 0) {
        setExpandedFolders(prev => { const n = new Set(prev); newIds.forEach(id => n.add(id)); return n; });
      }
    }
    prevTreeLenRef.current = tree.length;
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps

  const sections = useMemo(() => {
    if (!activeSnippet) return [];
    return buildSections(activeSnippet);
  }, [activeSnippet]);

  const toggleFolder = useCallback((fid: string) => {
    setExpandedFolders(prev => { const n = new Set(prev); n.has(fid) ? n.delete(fid) : n.add(fid); return n; });
  }, []);

  const selectSnippet = useCallback((sid: string, fid: string) => {
    knowledge.selectSnippet(sid);
    setExpandedFolders(prev => new Set(prev).add(fid));
    contentRef.current?.scrollTo(0, 0);
  }, [knowledge]);

  const filtered = useMemo(() => {
    const q = knowledge.searchQuery.trim().toLowerCase();
    if (!q) return tree;
    return tree.map(f => {
      const matchFolder = f.name.toLowerCase().includes(q);
      const matchChildren = (f.children || []).filter(ch =>
        ch.name.toLowerCase().includes(q) || (ch.metadata?.description || '').toLowerCase().includes(q)
      );
      if (matchFolder || matchChildren.length) return { ...f, children: matchChildren.length ? matchChildren : f.children };
      return null;
    }).filter(Boolean) as KnowledgeTree[];
  }, [tree, knowledge.searchQuery]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || chatMode) return;
    const handler = () => {
      const nodes = el.querySelectorAll('[data-section-id]');
      let cur = '';
      const rect = el.getBoundingClientRect();
      nodes.forEach(n => { if (n.getBoundingClientRect().top - rect.top < 140) cur = n.getAttribute('data-section-id') || ''; });
      setActiveSection(cur);
    };
    el.addEventListener('scroll', handler, { passive: true });
    return () => el.removeEventListener('scroll', handler);
  }, [sections, chatMode]);

  const scrollTo = (sid: string) => {
    contentRef.current?.querySelector(`[data-section-id="${sid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const isEnriching = warmStatus === 'enriching';

  return (
    <div className={s.root}>
      {/* ═══ LEFT SIDEBAR ═══ */}
      <div className={`${s.sidebar} ${sidebarCollapsed ? s.sidebarCollapsed : ''}`}>
        <div className={s.sidebarHeader}>
          <button className={s.backBtn} onClick={onBack} title="Back to graph">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          <span className={s.sidebarTitle}>{chatMode ? 'Chats' : 'Knowledge'}</span>
          <span className={s.sidebarCount}>{chatMode ? chat.recentChats.length : stats.totalSnippets}</span>

          {isEnriching && (
            <span title="Twin data is being enriched" style={{
              display: 'inline-block', width: 6, height: 6, borderRadius: '50%',
              backgroundColor: '#f59e0b', marginLeft: 6, animation: 'twinSpin 1s linear infinite', flexShrink: 0,
            }} />
          )}
          {justRefreshed && (
            <span style={{ fontSize: 10, color: '#10b981', marginLeft: 6, opacity: 1, transition: 'opacity 0.5s' }}>✓ Updated</span>
          )}

          {/* DeepWiki-style refresh trigger */}
          {!chatMode && tree.length > 0 && (
            <button
              onClick={() => setShowRefreshPanel(v => !v)}
              title="Refresh knowledge"
              style={{
                marginLeft: 'auto', background: 'none', border: 'none',
                color: refreshing ? 'var(--ws-accent, #10b981)' : 'var(--ws-text-tertiary)',
                cursor: 'pointer', padding: '2px 4px', borderRadius: 4,
                display: 'flex', alignItems: 'center', flexShrink: 0,
                transition: 'color 0.15s',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                style={{ animation: refreshing ? 'twinSpin 1s linear infinite' : 'none' }}>
                <path d="M1.5 8a6.5 6.5 0 0 1 11.3-4.4M14.5 8a6.5 6.5 0 0 1-11.3 4.4" />
                <path d="M13.5 1v3.5H10M2.5 15v-3.5H6" />
              </svg>
            </button>
          )}
        </div>

        {/* ═══ REFRESH PANEL — DeepWiki style ═══ */}
        {showRefreshPanel && !chatMode && (
          <div style={{
            margin: '0 8px 8px', padding: '12px 14px', borderRadius: 10,
            background: 'var(--ws-bg-elevated, #1a1a1a)', border: '1px solid var(--ws-border-strong, #333)',
            position: 'relative', boxShadow: '0 4px 12px var(--ws-shadow, rgba(0,0,0,0.3))',
          }}>
            <button
              onClick={() => setShowRefreshPanel(false)}
              style={{
                position: 'absolute', top: 8, right: 8, background: 'none', border: 'none',
                color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: '2px',
                fontSize: 14, lineHeight: 1,
              }}
            >✕</button>

            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 4 }}>
              Refresh this knowledge
            </div>
            <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)', marginBottom: 10, lineHeight: 1.4 }}>
              {lastIndexedAt ? (
                <>Last indexed: {timeAgo(lastIndexedAt)} <span style={{ color: 'var(--ws-text-tertiary)' }}>({scaffoldGen ? `gen ${scaffoldGen}` : '—'})</span></>
              ) : (
                <>Not yet indexed</>
              )}
            </div>

            <button
              onClick={handleQuickRefresh}
              disabled={refreshing}
              style={{
                width: '100%', padding: '8px 0', borderRadius: 8, border: 'none',
                background: refreshing
                  ? 'var(--ws-bg-subtle, #2a2a2a)'
                  : 'linear-gradient(135deg, #10b981, #059669)',
                color: refreshing ? 'var(--ws-text-tertiary)' : '#fff',
                fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                cursor: refreshing ? 'wait' : 'pointer',
                transition: 'all 0.15s',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              }}
            >
              {refreshing ? (
                <><span style={{
                  display: 'inline-block', width: 8, height: 8, borderRadius: '50%',
                  border: '2px solid var(--ws-text-tertiary)', borderTopColor: 'transparent',
                  animation: 'twinSpin 0.6s linear infinite',
                }} />Refreshing…</>
              ) : 'Quick refresh'}
            </button>

            <button
              onClick={handleFullRefresh}
              disabled={refreshing}
              style={{
                width: '100%', marginTop: 6, padding: '7px 0', borderRadius: 8,
                border: '1px solid var(--ws-border-strong, #333)',
                background: 'var(--ws-bg-subtle, #1e1e1e)',
                color: 'var(--ws-text-secondary)', fontSize: 11, fontFamily: 'inherit',
                cursor: refreshing ? 'wait' : 'pointer',
                transition: 'all 0.15s',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
              }}
            >
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2 2v5h5M14 14V9H9" /><path d="M13.5 6.5A6 6 0 0 0 3 3.5M2.5 9.5A6 6 0 0 0 13 12.5" />
              </svg>
              Full rebuild (re-analyze everything)
            </button>
          </div>
        )}

        {chatMode ? (
          <div className={s.treeContainer}>
            <div className={c.recentChatsHeader}>
              <span>Recent</span>
              <button className={c.newChatBtn} onClick={chat.newChat}>
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M8 3v10M3 8h10" />
                </svg>
                New
              </button>
            </div>

            {chat.recentChatsLoading && chat.recentChats.length === 0 && (
              <div className={c.recentEmpty}>Loading chats…</div>
            )}

            {!chat.recentChatsLoading && chat.recentChats.length === 0 && (
              <div className={c.recentEmpty}>No chats yet. Ask Ciro something!</div>
            )}

            {chat.recentChats.map(rc => (
              <button
                key={rc.id}
                className={`${c.chatItem} ${rc.id === chat.chatId ? c.chatItemActive : ''}`}
                onClick={() => { chat.resumeChat(rc.id); setChatMode(true); }}
              >
                <span className={c.chatItemTitle}>{rc.title || 'Untitled chat'}</span>
                <span className={c.chatItemMeta}>
                  <span className={c.chatItemSnippet}>{rc.snippetName}</span>
                  <span className={c.chatItemTime}>{timeAgo(rc.updatedAt)}</span>
                </span>
              </button>
            ))}

            <div style={{ padding: '12px', borderTop: '1px solid var(--ws-border)', marginTop: 8 }}>
              <button
                className={c.newChatBtn}
                onClick={() => exitChatMode()}
                style={{ width: '100%', justifyContent: 'center', padding: '6px 10px' }}
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M10 3L5 8l5 5" />
                </svg>
                Back to Knowledge
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className={s.searchWrap}>
              <svg className={s.searchIcon} width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="6.5" cy="6.5" r="5" /><path d="M10 10l4.5 4.5" />
              </svg>
              <input
                className={s.searchInput}
                type="text"
                placeholder="Search snippets…"
                value={knowledge.searchQuery}
                onChange={e => knowledge.setSearchQuery(e.target.value)}
              />
            </div>

            <div className={s.treeContainer}>
              {isLoading && tree.length === 0 && (
                <div style={{ padding: '20px 12px', textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 12 }}>
                  Loading knowledge…
                </div>
              )}
              {!isLoading && tree.length === 0 && (
                <div style={{ padding: '20px 12px', textAlign: 'center' }}>
                  <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 12, marginBottom: 12 }}>No knowledge yet.</div>
                  <button onClick={handleGenerate} disabled={scaffolding}
                    style={{
                      padding: '8px 16px', borderRadius: 8, border: '1px solid var(--ws-border-strong)',
                      background: 'var(--ws-bg-subtle)', color: 'var(--ws-text)', fontSize: 12, fontWeight: 600,
                      fontFamily: 'inherit', cursor: scaffolding ? 'wait' : 'pointer',
                      opacity: scaffolding ? 0.6 : 1, transition: 'all 0.12s',
                      display: 'flex', alignItems: 'center', gap: 6, margin: '0 auto',
                    }}
                  >
                    {scaffolding ? (<><span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', border: '1.5px solid var(--ws-text-tertiary)', borderTopColor: 'transparent', animation: 'twinSpin 0.6s linear infinite' }} />Generating…</>) : (<><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 3h5l1.5 1.5H14v9.5H2z" /></svg>Generate Knowledge</>)}
                  </button>
                </div>
              )}
              {filtered.map(folder => {
                const isOpen = expandedFolders.has(folder.id);
                const hasActive = folder.children?.some(ch => ch.id === activeSnippetId);
                return (
                  <div key={folder.id}>
                    <button className={`${s.folderRow} ${hasActive ? s.folderRowActive : ''}`} onClick={() => toggleFolder(folder.id)}>
                      <svg className={`${s.folderChevron} ${isOpen ? s.folderChevronOpen : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 1l4 4-4 4" /></svg>
                      <span className={s.folderName}>{folder.name}</span>
                      {folder.children && <span className={s.folderCount}>{folder.children.length}</span>}
                    </button>
                    {isOpen && folder.children && (
                      <div className={s.childrenWrap}>
                        {folder.children.map(child => (
                          <button key={child.id}
                            className={`${s.snippetRow} ${child.id === activeSnippetId ? s.snippetRowActive : ''}`}
                            onClick={() => selectSnippet(child.id, folder.id)}>
                            {child.metadata?.icon && <span className={s.snippetIcon}>{getIcon(child.metadata.icon)}</span>}
                            <span className={s.snippetLabel}>{child.name}</span>
                            {child.status === 'trashed' && <span className={s.staleBadge}>stale</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Collapse toggle */}
      <button className={`${s.collapseBtn} ${sidebarCollapsed ? s.collapseBtnVisible : ''}`}
        onClick={() => setSidebarCollapsed(v => !v)} title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
          {sidebarCollapsed ? <path d="M3 1l4 4-4 4" /> : <path d="M7 1L3 5l4 4" />}
        </svg>
      </button>

      {/* ═══ CENTER CONTENT ═══ */}
      <div className={s.contentWrapper}>
        {chatMode && activeSnippet ? (
          <CiroChat
            chat={chat}
            snippetName={activeSnippet.name}
            onBack={() => exitChatMode()}
          />
        ) : (
          <>
            <div ref={contentRef} className={s.content}>
              {activeSnippet ? (
                <>
                  <nav className={s.breadcrumb}>
                    {breadcrumbs.map((crumb, i) => (
                      <React.Fragment key={crumb.id ?? 'root'}>
                        {i > 0 && <span className={s.breadcrumbSep}>›</span>}
                        {i < breadcrumbs.length - 1 ? (
                          <span className={s.breadcrumbItem} onClick={() => crumb.id ? toggleFolder(crumb.id) : onBack()}>{crumb.name}</span>
                        ) : (
                          <span className={s.breadcrumbActive}>{crumb.name}</span>
                        )}
                      </React.Fragment>
                    ))}
                  </nav>
                  <h1 className={s.contentTitle}>{activeSnippet.name}</h1>
                  {activeSnippet.metadata?.description && (
                    <div className={s.descStrip}><span className={s.descText}>{activeSnippet.metadata.description}</span></div>
                  )}
                  {sections.map((sec, idx) => (
                    <div key={`${sec.id}-${idx}`} data-section-id={sec.id} className={s.section}>
                      <h2 className={s.sectionTitle}>{sec.title}</h2>
                      <SectionRenderer section={sec} />
                    </div>
                  ))}
                </>
              ) : (
                <div className={s.emptyContent}>
                  <div className={s.emptyIcon}>◎</div>
                  <div className={s.emptyTitle}>{tree.length === 0 ? 'No knowledge yet' : 'Select a snippet'}</div>
                  <div className={s.emptyDesc}>{tree.length === 0 ? 'Generate the knowledge structure from your digital twin.' : 'Choose from the sidebar to explore your digital twin.'}</div>
                  {tree.length === 0 && (
                    <button onClick={handleGenerate} disabled={scaffolding}
                      style={{ marginTop: 16, padding: '10px 24px', borderRadius: 10, border: '1px solid var(--ws-border-strong)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: scaffolding ? 'wait' : 'pointer', opacity: scaffolding ? 0.6 : 1, transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: 8, boxShadow: '0 1px 4px var(--ws-shadow)' }}>
                      {scaffolding ? (<><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', border: '2px solid var(--ws-text-tertiary)', borderTopColor: 'transparent', animation: 'twinSpin 0.6s linear infinite' }} />Generating knowledge…</>) : (<><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 3h5l1.5 1.5H14v9.5H2z" /><path d="M5 8h6M5 10.5h4" /></svg>Generate from Twin</>)}
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeSnippet && (
              <div className={s.floatingInput}>
                <div className={s.floatingInputInner}>
                  <input ref={floatingInputRef} className={s.floatingInputField} type="text"
                    placeholder={`Ask Ciro about ${activeSnippet.name}`}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleFloatingSend(); } }}
                  />
                  <button className={s.floatingInputSend} title="Send" onClick={handleFloatingSend}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M14 8L2 14V9l7-1-7-1V2l12 6z" fill="currentColor" /></svg>
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ═══ RIGHT TOC ═══ */}
      <div className={s.toc}>
        {chatMode && activeSnippet ? (
          <>
            <div className={s.tocHeader}>Chat active</div>
            <button className={s.tocItem} onClick={() => exitChatMode()} style={{ color: 'var(--ws-text-secondary)' }}>
              ← Back to content
            </button>
            {chat.messages.filter(m => m.role === 'user').length > 0 && (
              <div className={s.tocMeta}>
                <div className={s.tocMetaTitle}>Session</div>
                <div className={s.tocMetaRow}>
                  <span className={s.tocMetaLabel}>Questions</span>
                  <span className={s.tocMetaValue}>{chat.messages.filter(m => m.role === 'user').length}</span>
                </div>
                {chat.totalUsage.outputTokens > 0 && (
                  <div className={s.tocMetaRow}>
                    <span className={s.tocMetaLabel}>Tokens</span>
                    <span className={s.tocMetaValue}>{(chat.totalUsage.inputTokens + chat.totalUsage.outputTokens).toLocaleString()}</span>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            {sections.length > 0 && (
              <>
                <div className={s.tocHeader}>On this page</div>
                {sections.map((sec, idx) => (
                  <button key={`${sec.id}-${idx}`} className={`${s.tocItem} ${activeSection === sec.id ? s.tocItemActive : ''}`} onClick={() => scrollTo(sec.id)}>{sec.title}</button>
                ))}
              </>
            )}
            {activeSnippet && (
              <div className={s.tocMeta}>
                <div className={s.tocMetaTitle}>Snippet info</div>
                {activeSnippet.metadata?.category && <div className={s.tocMetaRow}><span className={s.tocMetaLabel}>Category</span><span className={s.tocMetaValue}>{activeSnippet.metadata.category}</span></div>}
                {activeSnippet.graphLabel && <div className={s.tocMetaRow}><span className={s.tocMetaLabel}>Source</span><span className={s.tocMetaValue}>{activeSnippet.graphLabel}</span></div>}
                {activeSnippet.metadata?.healthScore != null && <div className={s.tocMetaRow}><span className={s.tocMetaLabel}>Health</span><span className={`${s.tocMetaValue} ${activeSnippet.metadata.healthScore < 0.5 ? s.healthBad : activeSnippet.metadata.healthScore < 0.7 ? s.healthWarn : s.healthGood}`}>{(activeSnippet.metadata.healthScore * 100).toFixed(0)}%</span></div>}
                {activeSnippet.metadata?.hubScore != null && <div className={s.tocMetaRow}><span className={s.tocMetaLabel}>Hub Score</span><span className={s.tocMetaValue}>{activeSnippet.metadata.hubScore}</span></div>}
                <div className={s.tocMetaRow}><span className={s.tocMetaLabel}>Auto-managed</span><span className={s.tocMetaValue}>{activeSnippet.autoManaged ? 'Yes' : 'No'}</span></div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// SECTION RENDERERS
// ════════════════════════════════════════════════════════════════

function SectionRenderer({ section }: { section: SnippetSection }) {
  switch (section.type) {
    case 'text': return <p className={s.bodyText}>{section.content}</p>;
    case 'diagram': return <MermaidDiagram chart={section.content} title={section.title} />;

    case 'chart': {
      const spec = section.content as ChartSpec | null;
      if (!spec || !spec.type || !spec.data) return null;
      return (
        <div className={s.knowledgeChartSection}>
          <ChartRenderer spec={spec} showTable={true} styles={s} />
        </div>
      );
    }

    case 'map': {
      const spec = section.content as MapSpec | null;
      if (!spec || !spec.type) return null;
      // Validate: must have points or choropleth regions
      const hasData = (spec.points && spec.points.length > 0) ||
                      (spec.choropleth?.regions && spec.choropleth.regions.length > 0);
      if (!hasData) return null;
      return (
        <div className={s.knowledgeMapSection || s.knowledgeChartSection}>
          <MapRenderer spec={spec} showTable={true} styles={s} />
        </div>
      );
    }

    case 'table': {
      const { headers, rows } = section.content as { headers: string[]; rows: string[][] };
      if (!headers?.length || !rows?.length) return null;
      return (<div className={s.tableWrap}><table className={s.dataTable}><thead><tr>{headers.map((h, i) => <th key={i} className={s.dataTableTh}>{h}</th>)}</tr></thead><tbody>{rows.map((row, ri) => <tr key={ri} className={s.dataTableRow}>{row.map((cell, ci) => <td key={ci} className={ci === 0 ? s.dataTableTdFirst : s.dataTableTd}>{cell}</td>)}</tr>)}</tbody></table></div>);
    }
    case 'metrics': return (<div className={s.metricsGrid}>{section.content.map((m: any, i: number) => <div key={i} className={s.metricCard}><div className={s.metricValue}>{m.v}</div><div className={s.metricLabel}>{m.l}</div></div>)}</div>);
    case 'schema': return (<div className={s.schemaWrap}>{[['Columns', section.content.cols], ['Primary Key', section.content.pk], ['Foreign Keys', section.content.fks], ['Completeness', section.content.completeness]].map(([k, v]: any, i: number) => <div key={i} className={s.schemaRow}><span className={s.schemaKey}>{k}</span>{k === 'Primary Key' ? <code className={s.schemaCode}>{v}</code> : <span className={s.schemaVal}>{v}</span>}</div>)}</div>);
    case 'segments': return (<div className={s.segmentsWrap}>{section.content.map((seg: any, i: number) => <div key={i} className={s.segmentRow}><span className={s.segmentName}>{seg.name}</span><div className={s.segmentBarBg}><div className={s.segmentBarFill} style={{ width: `${Math.min(seg.pct, 100)}%` }} /></div><span className={s.segmentPct}>{seg.pct.toFixed(0)}%</span></div>)}</div>);
    case 'connections': return (<div className={s.connectionsWrap}>{section.content.map((r: any, i: number) => <div key={i} className={s.connectionRow}><span className={s.connectionTarget}>{r.target}</span><span className={`${s.connectionBadge} ${r.str === 'strong' ? s.strengthStrong : r.str === 'partial' ? s.strengthPartial : s.strengthWeak}`}>{r.rel}</span><span className={s.connectionStrength}>{r.str}</span></div>)}</div>);
    default: return <p className={s.bodyText}>{String(section.content)}</p>;
  }
}