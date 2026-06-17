// ═══════════════════════════════════════════════════════════════════
// components/workspace/GlobalSearchModal.tsx — v2.1
// Node-style global search modal (Ctrl+K / Search icon)
// v2.1: Removed Globe (no longer a tab type)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace, type TabType } from './WorkspaceShell';
import { Search } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import OrphanIndicator from '@/components/sources/OrphanIndicator';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface SearchResult {
  id: string;
  category: 'app' | 'objectType' | 'object' | 'file';
  name: string;
  subtitle?: string;
  path?: string;
  color?: string;
  icon?: string;
  badge?: string;
  metadata?: Record<string, any> | null;
  nav: { type: TabType; deepState?: Record<string, any> };
}

// ═══════════════════════════════════════════════════════════════════
// FILE → APP NAVIGATION — mirrors the per-type dispatch in FilesTab's
// search dropdown so clicking a result opens the artifact in its OWN app
// (a pipeline → Pipelines, a graph → Graph Designer, …) instead of just
// landing in the file browser. Returns null when the satellite id needed
// to open the artifact is missing.
// ═══════════════════════════════════════════════════════════════════

function fileNav(f: {
  id: string; name: string; type: string; projectId?: string; parentId?: string | null;
  sourceId?: string | null; metadata?: Record<string, any> | null;
}): { type: TabType; deepState?: Record<string, any> } | null {
  const meta = f.metadata || {};
  switch (f.type) {
    // The three file-set artifacts open in their integral DataAssetView
    // (the 'media-set' route), kind-discriminated — same target as
    // openProjectFile, NOT the Datasets-tab browser. A dataset's source_id is
    // its credential id, so its backing dataset rides in metadata.dataset_id.
    case 'dataset':       return { type: 'media-set',  deepState: { kind: 'dataset',              mediaSetFileId: f.id, mediaSetName: f.name, datasetId: meta.dataset_id, projectId: f.projectId } };
    case 'media_set':     return { type: 'media-set',  deepState: { kind: 'media_set',            mediaSetFileId: f.id, mediaSetName: f.name, datasetId: f.sourceId || meta.dataset_id, projectId: f.projectId } };
    case 'unstructured_dataset': return { type: 'media-set', deepState: { kind: 'unstructured_dataset', mediaSetFileId: f.id, mediaSetName: f.name, datasetId: f.sourceId || meta.dataset_id, projectId: f.projectId } };
    case 'training_run':
    case 'trained_model': return { type: 'studio',     deepState: { mlModelFileId: f.id, mlModelName: f.name, mlModelProjectId: f.projectId, mlModelMetadata: f.metadata } };
    case 'object_type': {
      const ot = f.sourceId || meta.objectTypeId || meta.object_type_id;
      return ot ? { type: 'model', deepState: { objectTypeId: ot } } : null;
    }
    case 'page':          return { type: 'pages',      deepState: { fileId: f.id, projectId: f.projectId } };
    case 'graph':         return { type: 'twin',       deepState: { graphId: f.id, graphName: f.name } };
    case 'lineage': {
      const g = f.sourceId || meta.node_graph_id;
      return g ? { type: 'graph', deepState: { graphId: g, graphName: f.name } } : null;
    }
    case 'workflow':      return { type: 'workflows',  deepState: { fileId: f.id, projectId: f.projectId } };
    case 'dashboard':     return { type: 'dashboards', deepState: { fileId: f.id, projectId: f.projectId } };
    case 'notebook':      return { type: 'jupyter',    deepState: { notebookId: f.id, notebookName: f.name, projectId: f.projectId } };
    case 'pipeline': {
      const p = f.sourceId || meta.pipeline_id;
      return p ? { type: 'pipelines', deepState: { view: 'editor', pipelineId: p } } : null;
    }
    case 'map':           return { type: 'map',        deepState: { mapFileId: f.id, projectId: f.projectId } };
    // Everything else (folder / link / source / sync / shared_property / …)
    // opens at its location in Project & Files.
    default:              return { type: 'files',      deepState: { projectId: f.projectId, fileId: f.id, fileName: f.name, parentId: f.parentId } };
  }
}

// ═══════════════════════════════════════════════════════════════════
// WORKSPACE APPS (static)
// ═══════════════════════════════════════════════════════════════════

const APPS: Array<{ id: string; name: string; desc: string; color: string; bpIcon: string; navType: TabType }> = [
  { id: 'files',        name: 'Files',           desc: 'File & folder manager',                                                          color: '#4FC3F7', bpIcon: 'folder-open',  navType: 'files' },
  { id: 'model',        name: 'Ontology Manager', desc: 'Define and manage ontology paradigms',           color: '#E07B39', bpIcon: 'cube',          navType: 'model' },
  { id: 'nerve-center', name: 'Graphs',    desc: 'Visualize and create relationships between objects and explore your data lineage.',        color: '#CF3F38', bpIcon: 'layout',        navType: 'graph' },
  { id: 'twin',         name: 'Graph Designer',    desc: 'Build navigable graphs over your data — explore, model and investigate connections.', color: '#2d72d2', bpIcon: 'graph',         navType: 'twin' },
  { id: 'canvas',       name: 'Workflow Builder',          desc: 'Design and orchestrate automated workflows with a visual editor.',               color: '#F59E0B', bpIcon: 'flow-branch',   navType: 'workflows' },
  { id: 'dashboards',   name: 'Dashboard',      desc: 'Visualize, analyze, and build interactive dashboards from object and time series data.', color: '#7c3aed', bpIcon: 'timeline-area-chart', navType: 'dashboards' },
  { id: 'integrations', name: 'Data Connection', desc: 'Connect to external data sources and configure live sync integrations.',          color: '#2D8659', bpIcon: 'database',      navType: 'integrations' },
  { id: 'studio',       name: 'Training Studio', desc: 'Train, fine-tune, and evaluate machine learning models.',                        color: '#8B5CF6', bpIcon: 'layers',        navType: 'studio' },
  { id: 'pages',        name: 'Notepad',        desc: 'Create rich-text documents, embed charts and data widgets, and generate reports.', color: '#2d72d2', bpIcon: 'page-layout',     navType: 'pages' },
  { id: 'datasets',     name: 'Dataset',        desc: 'Browse, inspect, filter, and iterate on all your datasets.',                     color: '#2D8659', bpIcon: 'th',            navType: 'datasets' },
];

// ═══════════════════════════════════════════════════════════════════
// THEME TOKENS — all colors derived from dark boolean
// ═══════════════════════════════════════════════════════════════════

const T = (dark: boolean) => ({
  overlay:       dark ? 'rgba(0,0,0,0.55)'               : 'rgba(0,0,0,0.18)',
  card:          dark ? '#1e1e20'                         : '#ffffff',
  cardBorder:    dark ? 'rgba(255,255,255,0.08)'          : 'rgba(0,0,0,0.08)',
  cardShadow:    dark
    ? '0 24px 80px rgba(0,0,0,0.5), 0 0 1px rgba(255,255,255,0.1)'
    : '0 24px 80px rgba(0,0,0,0.12), 0 0 1px rgba(0,0,0,0.04)',
  divider:       dark ? 'rgba(255,255,255,0.06)'          : 'rgba(0,0,0,0.06)',
  dividerLight:  dark ? 'rgba(255,255,255,0.04)'          : 'rgba(0,0,0,0.04)',
  text:          dark ? '#f0f0f0'                         : '#1d1d1f',
  textSecondary: dark ? 'rgba(255,255,255,0.35)'          : 'rgba(0,0,0,0.4)',
  textTertiary:  dark ? 'rgba(255,255,255,0.25)'          : 'rgba(0,0,0,0.3)',
  textQuaternary:dark ? 'rgba(255,255,255,0.15)'          : 'rgba(0,0,0,0.18)',
  hover:         dark ? 'rgba(255,255,255,0.05)'          : 'rgba(0,0,0,0.03)',
  bgSecondary:   dark ? 'rgba(255,255,255,0.06)'          : 'rgba(0,0,0,0.04)',
  accent:        '#6366f1',
  kbdBg:         dark ? 'rgba(255,255,255,0.08)'          : 'rgba(0,0,0,0.06)',
  kbdText:       dark ? 'rgba(255,255,255,0.3)'           : 'rgba(0,0,0,0.3)',
  inputPlaceholder: dark ? 'rgba(255,255,255,0.25)'       : 'rgba(0,0,0,0.3)',
});

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useUser();
  const { darkMode } = useDarkMode();
  const ws = useWorkspace();
  const userId = user?.id;
  const t = T(darkMode);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const persistRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastHitsRef = useRef<number>(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Recent *searches* live in the same `user_recents` table as navigational
  // recents, namespaced by `key = 'search:<lowercased query>'` and tagged with
  // `iconType === 'search'`. We re-use ws.trackRecent so workspace scoping,
  // RLS, dedupe and 30-row cap all come for free. The rail flyout filters
  // these out — they're only surfaced here in the omni-search empty state.
  const recentSearches = useMemo(() => {
    return ws.recents
      .filter(r => r.iconType === 'search' && typeof r.nav?.query === 'string' && r.nav.query.trim().length > 0)
      .slice(0, 5);
  }, [ws.recents]);

  const persistSearch = useCallback((rawQuery: string, hits: number) => {
    const q = rawQuery.trim();
    if (q.length < 2) return;
    ws.trackRecent({
      key:      `search:${q.toLowerCase()}`,
      iconType: 'search',
      label:    q,
      path:     hits > 0 ? `${hits} result${hits === 1 ? '' : 's'}` : 'No results',
      nav: {
        viewType:  'search' as TabType,  // synthetic — never routed; clicking a recent refills the input.
        viewLabel: q,
        query:     q,
      },
    });
  }, [ws]);

  useEffect(() => {
    if (open) {
      setQuery(''); setResults([]); setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // ── Search ──
  const doSearch = useCallback(async (term: string) => {
    const q = term.toLowerCase().trim();
    const items: SearchResult[] = [];

    // Content-first order: files/objects/types precede apps. Apps are not the
    // primary target of omni-search — they are a fallback navigation aid.
    if (q.length >= 2 && userId) {
      setSearching(true);
      try {
        const res = await fetch(`/api/omni-search?userId=${userId}&q=${encodeURIComponent(term)}&limit=10`);
        if (res.ok) {
          const data = await res.json();
          for (const f of (data.files || [])) {
            const nav = fileNav(f);
            if (!nav) continue; // satellite id missing — skip rather than mis-open
            const badge = (f.type === 'training_run' || f.type === 'trained_model') ? 'ML Models'
              : f.type === 'dataset' ? 'Datasets' : 'Files';
            items.push({ id: `file-${f.id}`, category: 'file', name: f.name, path: f.type, badge, metadata: f.metadata, nav });
          }
          for (const o of (data.objects || [])) {
            items.push({ id: `obj-${o.id}`, category: 'object', name: o.name, subtitle: o.objectTypeName, color: o.objectTypeColor, icon: o.objectTypeIcon || o.icon || 'cube', badge: 'Objects', nav: { type: 'model', deepState: { objectTypeId: o.objectTypeId, objectId: o.id, objectName: o.name } } });
          }
          for (const tp of (data.objectTypes || [])) {
            items.push({ id: `type-${tp.id}`, category: 'objectType', name: tp.name, subtitle: 'Object type', color: tp.color, icon: tp.icon || 'cube', badge: 'Object Types', nav: { type: 'model', deepState: { objectTypeId: tp.id } } });
          }
          // Notepad content matches — pages whose body text contains the
          // search term. Shown in a dedicated "Pages" group with a snippet.
          for (const pg of (data.pages || [])) {
            items.push({
              id: `page-${pg.id}`,
              category: 'file',
              name: pg.name,
              subtitle: pg.snippet || undefined,
              path: 'page',
              badge: 'Pages',
              icon: 'page-layout',
              color: '#2d72d2',
              metadata: pg.metadata,
              nav: { type: 'pages', deepState: { fileId: pg.id, projectId: pg.projectId } },
            });
          }
        }
      } catch (err) { console.error('[GlobalSearch]', err); }
      finally { setSearching(false); }
    }

    // Apps are only surfaced when the user actually types and at least one
    // app matches — they are a fallback, not the face of omni-search. The
    // empty state is rendered separately below (recent searches).
    if (q) {
      for (const app of APPS) {
        if (app.name.toLowerCase().includes(q) || app.desc.toLowerCase().includes(q)) {
          items.push({
            id: `app-${app.id}`, category: 'app', name: app.name,
            subtitle: app.desc, color: app.color, badge: 'Apps',
            nav: { type: app.navType },
          });
        }
      }
    }

    setResults(items);
    setActiveIdx(0);
    // Count only real hits (ignore the app fallback); used by the persist
    // debounce below so "Recent searches" can display `N results`.
    lastHitsRef.current = items.filter(i => i.category !== 'app').length;
  }, [userId]);

  useEffect(() => {
    if (!open) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => doSearch(query), 180);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, open, doSearch]);

  // Persist the query itself as a recent search once the user pauses for
  // 1.2s with a stable input ≥ 2 chars. Independent of whether they click
  // a result — typos still pollute less because very short strings are
  // ignored and the DB upsert dedupes by lowercase.
  useEffect(() => {
    if (!open) return;
    if (persistRef.current) clearTimeout(persistRef.current);
    const q = query.trim();
    if (q.length < 2) return;
    persistRef.current = setTimeout(() => {
      persistSearch(q, lastHitsRef.current);
    }, 1200);
    return () => { if (persistRef.current) clearTimeout(persistRef.current); };
  }, [query, open, persistSearch]);

  const handleSelect = useCallback((item: SearchResult) => {
    // Always bump the current query to the top of recents on a successful
    // navigation — this is the strongest possible signal that the search
    // "worked", regardless of whether the 1.2s debounce had fired yet.
    const q = query.trim();
    if (q.length >= 2) persistSearch(q, lastHitsRef.current);
    onClose();
    ws.navigateTo({ id: `${item.nav.type}-${Date.now()}`, type: item.nav.type, label: item.name, deepState: item.nav.deepState } as any);
  }, [ws, onClose, query, persistSearch]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && results[activeIdx]) { e.preventDefault(); handleSelect(results[activeIdx]); }
    else if (e.key === 'Escape') { onClose(); }
  }, [results, activeIdx, handleSelect, onClose]);

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.children[activeIdx] as HTMLElement;
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const grouped = useMemo(() => {
    const map = new Map<string, SearchResult[]>();
    for (const r of results) {
      const key = r.badge || 'Results';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map.entries());
  }, [results]);

  const isFileType = (type?: string) => !!type;

  if (!open) return null;

  let flatIdx = 0;

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: t.overlay,
      backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      paddingTop: 'min(15vh, 120px)',
      animation: 'gsmFadeIn 0.12s ease',
    }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{`
        @keyframes gsmFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes gsmSlideDown { from { opacity: 0; transform: translateY(-12px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>

      <div style={{
        width: '100%', maxWidth: 680,
        background: t.card,
        border: `1px solid ${t.cardBorder}`,
        borderRadius: 14,
        boxShadow: t.cardShadow,
        display: 'flex', flexDirection: 'column',
        maxHeight: 'min(70vh, 560px)',
        overflow: 'hidden',
        animation: 'gsmSlideDown 0.15s ease',
      }} onKeyDown={handleKeyDown}>

        {/* ── Search input ── */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '14px 18px',
          borderBottom: `1px solid ${t.divider}`,
        }}>
          <Search size={20} style={{ color: t.textSecondary, flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search apps, objects, files, page content…"
            spellCheck={false}
            style={{
              flex: 1, background: 'transparent', border: 'none', outline: 'none',
              fontSize: 16, fontWeight: 400, fontFamily: 'inherit',
              color: t.text,
            }}
          />
          {query && (
            <button onClick={() => setQuery('')} style={{
              background: 'none', border: 'none', cursor: 'pointer', padding: 4,
              color: t.textTertiary, fontSize: 13, fontWeight: 500, fontFamily: 'inherit',
            }}>Clear</button>
          )}
          <button onClick={onClose} style={{
            background: t.kbdBg, border: 'none', borderRadius: 6,
            padding: '3px 8px', cursor: 'pointer',
            fontSize: 11, fontWeight: 600, fontFamily: 'monospace', color: t.kbdText,
          }}>ESC</button>
        </div>

        {/* ── "All search results" link ── */}
        {query.length >= 2 && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 18px',
            borderBottom: `1px solid ${t.dividerLight}`,
            fontSize: 12, color: t.accent, cursor: 'pointer',
          }}>
            <Search size={13} />
            <span>All search results for &lsquo;{query}&rsquo;</span>
            <span style={{ marginLeft: 'auto', fontSize: 11, opacity: 0.5, color: t.textTertiary }}>↵ to see all results</span>
          </div>
        )}

        {/* ── Results ── */}
        <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
          {searching && results.length === 0 && (
            <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textTertiary }}>Searching…</div>
          )}
          {!searching && query.length >= 2 && results.length === 0 && (
            <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textTertiary }}>No results for &ldquo;{query}&rdquo;</div>
          )}

          {/* ── Empty state — recent searches ── */}
          {query.length === 0 && (
            recentSearches.length === 0 ? (
              <div style={{ padding: '40px 18px', textAlign: 'center' }}>
                <Search size={22} style={{ color: t.textQuaternary, marginBottom: 8 }} />
                <div style={{ fontSize: 13, fontWeight: 500, color: t.textSecondary }}>Start typing to search</div>
                <div style={{ fontSize: 11.5, color: t.textTertiary, marginTop: 4, lineHeight: 1.5 }}>Look up anything across your workspace.</div>
              </div>
            ) : (
              <div>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '8px 18px 4px',
                  fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                  letterSpacing: '0.08em', color: t.textQuaternary,
                }}>
                  <span>Recent</span>
                  <span style={{ fontSize: 10, fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>Searches</span>
                </div>
                {recentSearches.map((r) => (
                  <button
                    key={r.key}
                    onClick={() => { setQuery(r.nav.query || r.label); inputRef.current?.focus(); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      width: '100%', padding: '9px 18px',
                      border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                      textAlign: 'left', background: 'transparent',
                      transition: 'background 0.06s',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = t.hover; }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    <div style={{ width: 28, height: 28, borderRadius: 7, background: t.bgSecondary, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Search size={13} style={{ color: t.textSecondary }} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</div>
                      <div style={{ fontSize: 11, color: t.textQuaternary, marginTop: 1 }}>{r.path}</div>
                    </div>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 7px', borderRadius: 4, background: t.bgSecondary, color: t.textTertiary, flexShrink: 0 }}>Search</span>
                  </button>
                ))}
              </div>
            )
          )}

          {grouped.map(([groupLabel, items]) => (
            <div key={groupLabel}>
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 18px 4px',
                fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                letterSpacing: '0.08em', color: t.textQuaternary,
              }}>
                <span>Jump to</span>
                <span style={{ fontSize: 10, fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>{groupLabel}</span>
              </div>

              {items.map(item => {
                const idx = flatIdx++;
                const isActive = idx === activeIdx;
                const appDef = item.category === 'app' ? APPS.find(a => item.id === `app-${a.id}`) : null;
                const isFile = item.category === 'file' && isFileType(item.path);

                return (
                  <button
                    key={item.id}
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setActiveIdx(idx)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      width: '100%', padding: '9px 18px',
                      border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                      textAlign: 'left',
                      background: isActive ? t.hover : 'transparent',
                      transition: 'background 0.06s',
                    }}
                  >
                    {item.category === 'app' && appDef && (
                      <div style={{ width: 28, height: 28, borderRadius: 7, background: `${item.color}15`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {renderIconByName(appDef.bpIcon, 14, item.color || '#8E8E93')}
                      </div>
                    )}
                    {(item.category === 'objectType' || item.category === 'object') && (
                      <div style={{ width: 28, height: 28, borderRadius: 7, background: (item.color || '#E07B39') + '14', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {renderIconByName(item.icon || 'cube', 14, item.color || '#E07B39')}
                      </div>
                    )}
                    {isFile && (() => {
                      // Icon resolution is delegated to the shared <FileTypeIcon>
                      // (same component the Files table, FileBrowserModal and the
                      // FilesTab search dropdown use). The container box keeps its
                      // 28×28 chip styling: tinted with the object accent color
                      // when the row carries one (object_type / object rows ship
                      // metadata.color from enrichObjectFiles), neutral surface
                      // for everything else.
                      //
                      // Note: the file category uses `item.path` as the file type
                      // discriminator (it is set to `f.type` at line 131-133, the
                      // search response shape just happens to call it `path`).
                      const fileType = item.path || '';
                      const meta = item.metadata;
                      const tintColor = (fileType === 'object_type' || fileType === 'object') ? meta?.color : null;
                      const bg = tintColor ? `${tintColor}14` : t.bgSecondary;
                      return (
                        <div style={{ width: 28, height: 28, borderRadius: 7, background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <FileTypeIcon type={fileType} metadata={meta} size={14} />
                        </div>
                      );
                    })()}

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</span>
                        {/* Orphan badge — only fires for dataset/sync file rows
                            whose project_files.metadata.orphaned is true. The
                            shared component returns null otherwise so the
                            other categories (apps, object types, etc.) stay
                            cost-free. */}
                        <OrphanIndicator
                          orphaned={
                            item.category === 'file' &&
                            (item.path === 'dataset' || item.path === 'sync') &&
                            item.metadata?.orphaned === true
                          }
                          size={11}
                        />
                        {item.subtitle && item.badge !== 'Pages' && <span style={{ fontWeight: 400, marginLeft: 6, fontSize: 11, color: t.textTertiary }}>{item.subtitle}</span>}
                      </div>
                      {/* Page content snippet — rendered as a second line with
                          italic styling to distinguish body-match from title-match. */}
                      {item.badge === 'Pages' && item.subtitle && (
                        <div style={{ fontSize: 11.5, color: t.textTertiary, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontStyle: 'italic', lineHeight: 1.4 }}>
                          {item.subtitle}
                        </div>
                      )}
                      {item.path && item.category === 'file' && item.badge !== 'Pages' && (
                        <div style={{ fontSize: 11, color: t.textQuaternary, marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.path}</div>
                      )}
                    </div>

                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 7px', borderRadius: 4, background: t.bgSecondary, color: t.textTertiary, flexShrink: 0 }}>{item.badge}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* ── Footer hotkeys ── */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 16,
          padding: '8px 18px',
          borderTop: `1px solid ${t.divider}`,
          fontSize: 10.5, fontWeight: 500, color: t.textQuaternary,
        }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <kbd style={{ padding: '1px 5px', borderRadius: 3, background: t.kbdBg, fontSize: 10, fontFamily: 'monospace', color: t.kbdText }}>↑↓</kbd> Move
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <kbd style={{ padding: '1px 5px', borderRadius: 3, background: t.kbdBg, fontSize: 10, fontFamily: 'monospace', color: t.kbdText }}>↵</kbd> Select
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <kbd style={{ padding: '1px 5px', borderRadius: 3, background: t.kbdBg, fontSize: 10, fontFamily: 'monospace', color: t.kbdText }}>esc</kbd> Close
          </span>
        </div>
      </div>
    </div>
  );
}
