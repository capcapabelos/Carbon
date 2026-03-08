// components/workspace/tabs/twin/folders/TwinKnowledgeView.tsx
// ═══════════════════════════════════════════════════════════════════
// Twin Knowledge View v3.1 — Live enrichment cycle
//
// v3.1: Auto-refresh when twin pipeline completes (warmStatus → 'done').
//       Subtle enrichment indicator in sidebar header.
//       Content transitions smoothly — no flash, no skeleton.
//
// COST: Zero tokens. The scaffold is pure deterministic engineering.
//       This component just re-fetches project_files after scaffold runs.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useTwinKnowledge, type KnowledgeItem, type KnowledgeTree } from '../hooks/useTwinKnowledge';
import MermaidDiagram from './MermaidDiagram';
import s from './twinKnowledge.module.css';

// ════════════════════════════════════════════════════════════════
// SECTION TYPES
// ════════════════════════════════════════════════════════════════

interface SnippetSection {
  id: string;
  title: string;
  type: 'text' | 'metrics' | 'schema' | 'segments' | 'connections' | 'health_bar' | 'diagram' | 'table';
  content: any;
}

// ════════════════════════════════════════════════════════════════
// SECTION BUILDER
// ════════════════════════════════════════════════════════════════

function buildSections(item: KnowledgeItem): SnippetSection[] {
  const meta = item.metadata || {};

  if (meta.content && Array.isArray(meta.content) && meta.content.length > 0) {
    return meta.content.map((sec: any) => ({
      id: sec.id || 'section',
      title: sec.title || 'Content',
      type: sec.type === 'prose' ? 'text'
           : sec.type === 'diagram' ? 'diagram'
           : sec.type === 'table' ? 'table'
           : sec.type === 'keyvalue' ? 'schema'
           : sec.type === 'list' ? 'text'
           : 'text',
      content: sec.type === 'table'
        ? { headers: sec.headers || [], rows: sec.tableRows || [] }
        : (sec.body || sec.items?.join('\n') || ''),
    }));
  }

  const sections: SnippetSection[] = [];

  if (meta.description || meta.reason) {
    sections.push({
      id: 'overview',
      title: 'Overview',
      type: 'text',
      content: meta.description || meta.reason,
    });
  }

  if (meta.focusEntities && meta.focusEntities.length > 0) {
    sections.push({
      id: 'focus',
      title: 'Focus',
      type: 'text',
      content: meta.focusEntities.join(', '),
    });
  }

  if (sections.length === 0) {
    sections.push({
      id: 'default',
      title: 'Summary',
      type: 'text',
      content: meta.reason || 'This snippet will be populated when the twin pipeline runs.',
    });
  }

  return sections;
}

// ════════════════════════════════════════════════════════════════
// ICON MAP
// ════════════════════════════════════════════════════════════════

const ICONS: Record<string, string> = {
  radar: '◎', cube: '◆', link: '⟷', flask: '⚗', pulse: '♡', bolt: '⚡',
  shield: '◈', scope: '◉', workflow: '⇶', report: '▤', chart: '▥',
  settings: '⚙', globe: '◐', alert: '▲', grid: '⊞',
};

function getIcon(icon: string | null): string {
  return icon ? (ICONS[icon] || '◇') : '';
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
  const { tree, activeSnippet, activeSnippetId, breadcrumbs, stats, isLoading, error } = knowledge;

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState('');
  const [scaffolding, setScaffolding] = useState(false);
  // Track if content just refreshed for subtle highlight
  const [justRefreshed, setJustRefreshed] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const prevTreeLenRef = useRef(0);

  // ── Auto-refresh when warm path completes ──
  // When the twin pipeline finishes (warmStatus → 'done'),
  // the scaffold has already written new/updated items to project_files.
  // We just need to re-fetch to pick them up. Zero cost, instant update.
  useEffect(() => {
    if (warmStatus === 'done') {
      knowledge.refetch().then(() => {
        setJustRefreshed(true);
        setTimeout(() => setJustRefreshed(false), 2000);
      });
    }
  }, [warmStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Generate knowledge structure from twin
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

  // Auto-expand first folder on load
  useEffect(() => {
    if (tree.length > 0 && expandedFolders.size === 0) {
      setExpandedFolders(new Set([tree[0].id]));
      if (tree[0].children?.length > 0 && !activeSnippetId) {
        knowledge.selectSnippet(tree[0].children[0].id);
      }
    }
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-expand new folders that appear after refresh
  useEffect(() => {
    if (tree.length > prevTreeLenRef.current && prevTreeLenRef.current > 0) {
      // New folders appeared — expand them
      const newIds = tree
        .filter(f => !expandedFolders.has(f.id))
        .map(f => f.id);
      if (newIds.length > 0) {
        setExpandedFolders(prev => {
          const next = new Set(prev);
          newIds.forEach(id => next.add(id));
          return next;
        });
      }
    }
    prevTreeLenRef.current = tree.length;
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps

  // Build sections from active snippet metadata
  const sections = useMemo(() => {
    if (!activeSnippet) return [];
    return buildSections(activeSnippet);
  }, [activeSnippet]);

  const toggleFolder = useCallback((fid: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      next.has(fid) ? next.delete(fid) : next.add(fid);
      return next;
    });
  }, []);

  const selectSnippet = useCallback((sid: string, fid: string) => {
    knowledge.selectSnippet(sid);
    setExpandedFolders(prev => new Set(prev).add(fid));
    contentRef.current?.scrollTo(0, 0);
  }, [knowledge]);

  // Search filter
  const filtered = useMemo(() => {
    const q = knowledge.searchQuery.trim().toLowerCase();
    if (!q) return tree;
    return tree.map(f => {
      const matchFolder = f.name.toLowerCase().includes(q);
      const matchChildren = (f.children || []).filter(c =>
        c.name.toLowerCase().includes(q) || (c.metadata?.description || '').toLowerCase().includes(q)
      );
      if (matchFolder || matchChildren.length) return { ...f, children: matchChildren.length ? matchChildren : f.children };
      return null;
    }).filter(Boolean) as KnowledgeTree[];
  }, [tree, knowledge.searchQuery]);

  // Scroll spy for TOC
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const handler = () => {
      const nodes = el.querySelectorAll('[data-section-id]');
      let cur = '';
      const rect = el.getBoundingClientRect();
      nodes.forEach(n => {
        if (n.getBoundingClientRect().top - rect.top < 140) cur = n.getAttribute('data-section-id') || '';
      });
      setActiveSection(cur);
    };
    el.addEventListener('scroll', handler, { passive: true });
    return () => el.removeEventListener('scroll', handler);
  }, [sections]);

  const scrollTo = (sid: string) => {
    contentRef.current?.querySelector(`[data-section-id="${sid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Enrichment state for UI indicators
  const isEnriching = warmStatus === 'enriching';

  return (
    <div className={s.root}>
      {/* ═══ LEFT SIDEBAR ═══ */}
      <div className={`${s.sidebar} ${sidebarCollapsed ? s.sidebarCollapsed : ''}`}>
        <div className={s.sidebarHeader}>
          <button className={s.backBtn} onClick={onBack} title="Back to graph">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          <span className={s.sidebarTitle}>Knowledge</span>
          <span className={s.sidebarCount}>{stats.totalSnippets}</span>

          {/* Subtle enrichment indicator */}
          {isEnriching && (
            <span
              title="Twin data is being enriched — knowledge will update automatically"
              style={{
                display: 'inline-block',
                width: 6, height: 6,
                borderRadius: '50%',
                backgroundColor: '#f59e0b',
                marginLeft: 6,
                animation: 'twinSpin 1s linear infinite',
                flexShrink: 0,
              }}
            />
          )}
          {justRefreshed && (
            <span
              style={{
                fontSize: 10,
                color: '#10b981',
                marginLeft: 6,
                opacity: justRefreshed ? 1 : 0,
                transition: 'opacity 0.5s',
              }}
            >
              ✓
            </span>
          )}
        </div>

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
              <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 12, marginBottom: 12 }}>
                No knowledge yet.
              </div>
              <button
                onClick={handleGenerate}
                disabled={scaffolding}
                style={{
                  padding: '8px 16px', borderRadius: 8,
                  border: '1px solid var(--ws-border-strong)',
                  background: 'var(--ws-bg-subtle)', color: 'var(--ws-text)',
                  fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                  cursor: scaffolding ? 'wait' : 'pointer',
                  opacity: scaffolding ? 0.6 : 1, transition: 'all 0.12s',
                  display: 'flex', alignItems: 'center', gap: 6, margin: '0 auto',
                }}
              >
                {scaffolding ? (
                  <>
                    <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', border: '1.5px solid var(--ws-text-tertiary)', borderTopColor: 'transparent', animation: 'twinSpin 0.6s linear infinite' }} />
                    Generating…
                  </>
                ) : (
                  <>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M2 3h5l1.5 1.5H14v9.5H2z" />
                    </svg>
                    Generate Knowledge
                  </>
                )}
              </button>
            </div>
          )}
          {filtered.map(folder => {
            const isOpen = expandedFolders.has(folder.id);
            const hasActive = folder.children?.some(c => c.id === activeSnippetId);
            return (
              <div key={folder.id}>
                <button className={`${s.folderRow} ${hasActive ? s.folderRowActive : ''}`} onClick={() => toggleFolder(folder.id)}>
                  <svg className={`${s.folderChevron} ${isOpen ? s.folderChevronOpen : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M3 1l4 4-4 4" />
                  </svg>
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
      </div>

      {/* Collapse toggle */}
      <button
        className={`${s.collapseBtn} ${sidebarCollapsed ? s.collapseBtnVisible : ''}`}
        onClick={() => setSidebarCollapsed(v => !v)}
        title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
          {sidebarCollapsed ? <path d="M3 1l4 4-4 4" /> : <path d="M7 1L3 5l4 4" />}
        </svg>
      </button>

      {/* ═══ CENTER CONTENT ═══ */}
      <div className={s.contentWrapper}>
        <div ref={contentRef} className={s.content}>
          {activeSnippet ? (
            <>
              {/* Breadcrumb */}
              <nav className={s.breadcrumb}>
                {breadcrumbs.map((crumb, i) => (
                  <React.Fragment key={crumb.id ?? 'root'}>
                    {i > 0 && <span className={s.breadcrumbSep}>›</span>}
                    {i < breadcrumbs.length - 1 ? (
                      <span
                        className={s.breadcrumbItem}
                        onClick={() => crumb.id ? toggleFolder(crumb.id) : onBack()}
                      >
                        {crumb.name}
                      </span>
                    ) : (
                      <span className={s.breadcrumbActive}>{crumb.name}</span>
                    )}
                  </React.Fragment>
                ))}
              </nav>

              <h1 className={s.contentTitle}>{activeSnippet.name}</h1>

              {activeSnippet.metadata?.description && (
                <div className={s.descStrip}>
                  <span className={s.descText}>{activeSnippet.metadata.description}</span>
                </div>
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
              <div className={s.emptyDesc}>
                {tree.length === 0
                  ? 'Generate the knowledge structure from your digital twin.'
                  : 'Choose from the sidebar to explore your digital twin.'}
              </div>
              {tree.length === 0 && (
                <button
                  onClick={handleGenerate}
                  disabled={scaffolding}
                  style={{
                    marginTop: 16, padding: '10px 24px', borderRadius: 10,
                    border: '1px solid var(--ws-border-strong)',
                    background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)',
                    fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
                    cursor: scaffolding ? 'wait' : 'pointer',
                    opacity: scaffolding ? 0.6 : 1, transition: 'all 0.15s',
                    display: 'flex', alignItems: 'center', gap: 8,
                    boxShadow: '0 1px 4px var(--ws-shadow)',
                  }}
                >
                  {scaffolding ? (
                    <>
                      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', border: '2px solid var(--ws-text-tertiary)', borderTopColor: 'transparent', animation: 'twinSpin 0.6s linear infinite' }} />
                      Generating knowledge…
                    </>
                  ) : (
                    <>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                        <path d="M2 3h5l1.5 1.5H14v9.5H2z" />
                        <path d="M5 8h6M5 10.5h4" />
                      </svg>
                      Generate from Twin
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Floating Ciro input */}
        {activeSnippet && (
          <div className={s.floatingInput}>
            <div className={s.floatingInputInner}>
              <input
                className={s.floatingInputField}
                type="text"
                placeholder={`Ask Ciro about ${activeSnippet.name}`}
                onKeyDown={e => {
                  if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) {
                    (e.target as HTMLInputElement).value = '';
                  }
                }}
              />
              <button className={s.floatingInputSend} title="Send">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M14 8L2 14V9l7-1-7-1V2l12 6z" fill="currentColor" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ═══ RIGHT TOC ═══ */}
      <div className={s.toc}>
        {sections.length > 0 && (
          <>
            <div className={s.tocHeader}>On this page</div>
            {sections.map((sec, idx) => (
              <button key={`${sec.id}-${idx}`}
                className={`${s.tocItem} ${activeSection === sec.id ? s.tocItemActive : ''}`}
                onClick={() => scrollTo(sec.id)}>
                {sec.title}
              </button>
            ))}
          </>
        )}
        {activeSnippet && (
          <div className={s.tocMeta}>
            <div className={s.tocMetaTitle}>Snippet info</div>
            {activeSnippet.metadata?.category && (
              <div className={s.tocMetaRow}>
                <span className={s.tocMetaLabel}>Category</span>
                <span className={s.tocMetaValue}>{activeSnippet.metadata.category}</span>
              </div>
            )}
            {activeSnippet.graphLabel && (
              <div className={s.tocMetaRow}>
                <span className={s.tocMetaLabel}>Source</span>
                <span className={s.tocMetaValue}>{activeSnippet.graphLabel}</span>
              </div>
            )}
            {activeSnippet.metadata?.healthScore != null && (
              <div className={s.tocMetaRow}>
                <span className={s.tocMetaLabel}>Health</span>
                <span className={`${s.tocMetaValue} ${activeSnippet.metadata.healthScore < 0.5 ? s.healthBad : activeSnippet.metadata.healthScore < 0.7 ? s.healthWarn : s.healthGood}`}>
                  {(activeSnippet.metadata.healthScore * 100).toFixed(0)}%
                </span>
              </div>
            )}
            {activeSnippet.metadata?.hubScore != null && (
              <div className={s.tocMetaRow}>
                <span className={s.tocMetaLabel}>Hub Score</span>
                <span className={s.tocMetaValue}>{activeSnippet.metadata.hubScore}</span>
              </div>
            )}
            <div className={s.tocMetaRow}>
              <span className={s.tocMetaLabel}>Auto-managed</span>
              <span className={s.tocMetaValue}>{activeSnippet.autoManaged ? 'Yes' : 'No'}</span>
            </div>
          </div>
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
    case 'text':
      return <p className={s.bodyText}>{section.content}</p>;

    case 'diagram':
      return <MermaidDiagram chart={section.content} title={section.title} />;

    case 'table': {
      const { headers, rows } = section.content as { headers: string[]; rows: string[][] };
      if (!headers?.length || !rows?.length) return null;
      return (
        <div className={s.tableWrap}>
          <table className={s.dataTable}>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i} className={s.dataTableTh}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className={s.dataTableRow}>
                  {row.map((cell, ci) => (
                    <td key={ci} className={ci === 0 ? s.dataTableTdFirst : s.dataTableTd}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    case 'metrics':
      return (
        <div className={s.metricsGrid}>
          {section.content.map((m: any, i: number) => (
            <div key={i} className={s.metricCard}>
              <div className={s.metricValue}>{m.v}</div>
              <div className={s.metricLabel}>{m.l}</div>
            </div>
          ))}
        </div>
      );

    case 'schema':
      return (
        <div className={s.schemaWrap}>
          {[
            ['Columns', section.content.cols],
            ['Primary Key', section.content.pk],
            ['Foreign Keys', section.content.fks],
            ['Completeness', section.content.completeness],
          ].map(([k, v]: any, i: number) => (
            <div key={i} className={s.schemaRow}>
              <span className={s.schemaKey}>{k}</span>
              {k === 'Primary Key'
                ? <code className={s.schemaCode}>{v}</code>
                : <span className={s.schemaVal}>{v}</span>}
            </div>
          ))}
        </div>
      );

    case 'segments':
      return (
        <div className={s.segmentsWrap}>
          {section.content.map((seg: any, i: number) => (
            <div key={i} className={s.segmentRow}>
              <span className={s.segmentName}>{seg.name}</span>
              <div className={s.segmentBarBg}>
                <div className={s.segmentBarFill} style={{ width: `${Math.min(seg.pct, 100)}%` }} />
              </div>
              <span className={s.segmentPct}>{seg.pct.toFixed(0)}%</span>
            </div>
          ))}
        </div>
      );

    case 'connections':
      return (
        <div className={s.connectionsWrap}>
          {section.content.map((r: any, i: number) => (
            <div key={i} className={s.connectionRow}>
              <span className={s.connectionTarget}>{r.target}</span>
              <span className={`${s.connectionBadge} ${r.str === 'strong' ? s.strengthStrong : r.str === 'partial' ? s.strengthPartial : s.strengthWeak}`}>
                {r.rel}
              </span>
              <span className={s.connectionStrength}>{r.str}</span>
            </div>
          ))}
        </div>
      );

    default:
      return <p className={s.bodyText}>{String(section.content)}</p>;
  }
}