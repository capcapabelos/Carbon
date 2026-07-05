// components/workspace/tabs/objectexplorer/ObjectExplorerTab.tsx
// ═══════════════════════════════════════════════════════════════════
// Object Explorer — search, analyze and browse ontology data.
//
// Top-level workspace application, peer of Dashboards / Graphs / Map /
// Pipelines. Wired into WorkspaceShell via the 'object-explorer' TabType.
//
// Identity: data-search icon (Blueprint actions group), indigo accent
// (#6366f1). This file is the parent landing — an Object Explorer search
// surface with a search hero, shortcuts, an object type catalog table,
// and an object set catalog.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace, type RecentItem } from '@/components/workspace/WorkspaceShell';
import { Search, Filter, ChevronDown, Plus, X } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { toCanonicalName } from '@/lib/types/base-types';
import { EASE, formatCount, useExplorerTokens, type Tokens } from './tokens';
import DarkTooltip from './DarkTooltip';
import { CARDINALITY_LABEL, cardinalityIconName } from '@/lib/ontology/cardinality';
import ObjectTypeExploration from './ObjectTypeExploration';
import ObjectDetail from './ObjectDetail';
import ExplorerSearchBar from './ExplorerSearchBar';
import { useObjectFavorites } from './objectFavorites';

export const OBJECT_EXPLORER_ICON = 'data-search';
export const OBJECT_EXPLORER_COLOR = '#6366f1';

// ============================================================================
// TYPES
// ============================================================================

interface ObjectType {
  id: string;
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  status?: string | null;
  object_count: number;
  property_count: number;
  link_count: number;
}

type CatalogTab = 'all' | 'type-group' | 'application';
type ShortcutTab = 'recents' | 'favorites' | 'object-sets';
type SetTab = 'all' | 'mine' | 'shared' | 'favorites';

interface Exploration {
  id: string;
  title: string;
  query: string;
  objectTypeId?: string;
  objectTypeName?: string;
  objectTypeIcon?: string;
  objectTypeColor?: string;
  // Single-object detail tab (objectId set ⇒ render ObjectDetail).
  objectId?: string;
  objectName?: string;
  objectSiblings?: { id: string; name: string }[];
  objectIndex?: number;
  objectTotal?: number;
}

interface ParentType { typeId: string; typeName: string; typeIcon: string; typeColor: string }

// ============================================================================
// DATA
// ============================================================================

function useObjectTypes(userId: string | undefined) {
  const [types, setTypes] = useState<ObjectType[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setLoading(true);
    fetch('/api/model')
      .then(r => r.ok ? r.json() : { objectTypes: [] })
      .then(j => {
        if (!alive) return;
        setTypes((j.objectTypes || []).map((t: any) => ({
          id: t.id, name: t.name, description: t.description, color: t.color,
          icon: t.icon, status: t.status,
          object_count: t.object_count ?? 0,
          property_count: t.property_count ?? 0,
          link_count: t.link_count ?? 0,
        })));
      })
      .catch(() => { if (alive) setTypes([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId]);

  return { types, loading };
}

// ============================================================================
// MAIN
// ============================================================================

export default function ObjectExplorerTab(_props: { deepState?: Record<string, any> }) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const fav = useObjectFavorites();
  const t = useExplorerTokens(darkMode);

  const { types, loading } = useObjectTypes(user?.id);

  const idRef = useRef(1);
  const [tabs, setTabs] = useState<Exploration[]>([{ id: 't1', title: 'New exploration', query: '' }]);
  const [activeId, setActiveId] = useState('t1');
  const active = tabs.find(tb => tb.id === activeId) ?? tabs[0];

  const addTab = useCallback(() => {
    const id = `t${++idRef.current}`;
    setTabs(prev => [...prev, { id, title: 'New exploration', query: '' }]);
    setActiveId(id);
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs(prev => {
      if (prev.length === 1) return [{ id: prev[0].id, title: 'New exploration', query: '' }];
      const idx = prev.findIndex(tb => tb.id === id);
      const next = prev.filter(tb => tb.id !== id);
      if (id === activeId) setActiveId(next[Math.min(idx, next.length - 1)].id);
      return next;
    });
  }, [activeId]);

  const [catFilter, setCatFilter] = useState('');
  const [catTab, setCatTab] = useState<CatalogTab>('all');
  const [shortcutTab, setShortcutTab] = useState<ShortcutTab>('recents');
  const [setTab, setSetTab] = useState<SetTab>('all');
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);

  const filteredTypes = useMemo(() => {
    const q = catFilter.trim().toLowerCase();
    if (!q) return types;
    return types.filter(ot =>
      ot.name.toLowerCase().includes(q) ||
      (ot.description || '').toLowerCase().includes(q));
  }, [types, catFilter]);

  const maxCount = useMemo(
    () => Math.max(1, ...types.map(ot => ot.object_count)),
    [types]);

  // Recents: the last object types / objects the user opened in Object Explorer
  // (persisted server-side via ws.trackRecent → user_recents). Top 4.
  const recentShortcuts = useMemo(
    () => ws.recents.filter(r => {
      const k = r.nav?.deepState?.oeKind;
      return k === 'object-type' || k === 'object';
    }).slice(0, 4),
    [ws.recents]);

  // Favorites: objects starred anywhere in Object Explorer.
  const favShortcuts = useMemo(() => fav.list(), [fav.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedType = useMemo(
    () => types.find(ot => ot.id === selectedTypeId) || null,
    [types, selectedTypeId]);

  const openTypeExploration = useCallback((ot: ObjectType) => {
    const id = `t${++idRef.current}`;
    setTabs(prev => [...prev, {
      id, title: ot.name, query: '',
      objectTypeId: ot.id, objectTypeName: ot.name,
      objectTypeIcon: ot.icon || 'cube', objectTypeColor: ot.color || OBJECT_EXPLORER_COLOR,
    }]);
    setActiveId(id);
    setSelectedTypeId(null);
    ws.trackRecent({
      key: `oe-type:${ot.id}`,
      iconType: 'object_type', iconName: ot.icon || 'cube',
      label: ot.name, path: 'Object Explorer', color: ot.color || OBJECT_EXPLORER_COLOR,
      nav: {
        viewType: 'object-explorer', viewLabel: 'Object Explorer',
        deepState: { oeKind: 'object-type', objectTypeId: ot.id, name: ot.name, icon: ot.icon || 'cube', color: ot.color || OBJECT_EXPLORER_COLOR },
      },
    });
  }, [ws]);

  const openObjectDetail = useCallback((
    objectId: string, objectName: string, parent: ParentType,
    siblings?: { id: string; name: string }[], index?: number, total?: number,
  ) => {
    const id = `t${++idRef.current}`;
    setTabs(prev => [...prev, {
      id, title: objectName || 'Object', query: '',
      objectId, objectName,
      objectTypeId: parent.typeId, objectTypeName: parent.typeName,
      objectTypeIcon: parent.typeIcon || 'cube', objectTypeColor: parent.typeColor || OBJECT_EXPLORER_COLOR,
      objectSiblings: siblings, objectIndex: index, objectTotal: total,
    }]);
    setActiveId(id);
    ws.trackRecent({
      key: `oe-object:${objectId}`,
      iconType: 'object', iconName: parent.typeIcon || 'cube',
      label: objectName || 'Object', path: parent.typeName || 'Object', color: parent.typeColor || OBJECT_EXPLORER_COLOR,
      nav: {
        viewType: 'object-explorer', viewLabel: 'Object Explorer',
        objectId, objectName, typeName: parent.typeName, typeColor: parent.typeColor,
        deepState: { oeKind: 'object', objectId, objectName, typeId: parent.typeId, typeName: parent.typeName, typeIcon: parent.typeIcon || 'cube', typeColor: parent.typeColor || OBJECT_EXPLORER_COLOR },
      },
    });
  }, [ws]);

  // Reopen a recent entry from the Shortcuts → Recents tab.
  const openRecent = useCallback((r: RecentItem) => {
    const ds = r.nav?.deepState || {};
    if (ds.oeKind === 'object-type') {
      const ot = types.find(x => x.id === ds.objectTypeId);
      openTypeExploration(ot || {
        id: ds.objectTypeId, name: ds.name || r.label, icon: ds.icon, color: ds.color,
        description: null, status: null, object_count: 0, property_count: 0, link_count: 0,
      });
    } else if (ds.oeKind === 'object') {
      openObjectDetail(ds.objectId, ds.objectName || r.label, {
        typeId: ds.typeId || '', typeName: ds.typeName || '',
        typeIcon: ds.typeIcon || 'cube', typeColor: ds.typeColor || OBJECT_EXPLORER_COLOR,
      });
    }
  }, [types, openTypeExploration, openObjectDetail]);

  // Expand/collapse animation: keep the pane mounted through the exit so the
  // collapse animates. `paneType` holds the content during the transition;
  // `paneOpen` drives the width/opacity.
  const [paneType, setPaneType] = useState<ObjectType | null>(null);
  const [paneOpen, setPaneOpen] = useState(false);
  useEffect(() => {
    if (selectedType) {
      setPaneType(selectedType);
      // Double rAF: let the browser paint the collapsed (width 0) state once
      // before flipping to open, otherwise the entry transition is skipped.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setPaneOpen(true));
      });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setPaneOpen(false);
    const tm = setTimeout(() => setPaneType(null), 300);
    return () => clearTimeout(tm);
  }, [selectedType]);

  return (
    <div style={{
      height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0,
      background: t.pageBg, color: t.text,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    }}>
      <style>{`@keyframes oeSpin{to{transform:rotate(360deg)}}@keyframes oeShimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}`}</style>

      {/* ═══ CHROME TAB BAR ═══ */}
      <ChromeTabBar
        darkMode={darkMode}
        tabs={tabs}
        activeId={activeId}
        onSelect={setActiveId}
        onClose={closeTab}
        onAdd={addTab}
        right={<PillSelect t={t} label="All Ontologies" />}
      />

      {/* ═══ BODY ═══ */}
      {active?.objectId ? (
        <ObjectDetail
          key={active.id}
          darkMode={darkMode}
          objectId={active.objectId}
          objectName={active.objectName || ''}
          typeId={active.objectTypeId || ''}
          typeName={active.objectTypeName || ''}
          typeIcon={active.objectTypeIcon || 'cube'}
          typeColor={active.objectTypeColor || OBJECT_EXPLORER_COLOR}
          siblings={active.objectSiblings}
          total={active.objectTotal}
          initialIndex={active.objectIndex}
          onTitleChange={(name) => setTabs(prev => prev.map(tb => tb.id === active.id ? { ...tb, title: name, objectName: name } : tb))}
          onOpenObject={(id, n, type) => openObjectDetail(id, n, type || { typeId: active.objectTypeId || '', typeName: active.objectTypeName || '', typeIcon: active.objectTypeIcon || 'cube', typeColor: active.objectTypeColor || OBJECT_EXPLORER_COLOR })}
          showCreateLinkButton
          userId={user?.id}
        />
      ) : active?.objectTypeId ? (
        <ObjectTypeExploration
          key={active.id}
          darkMode={darkMode}
          objectTypeId={active.objectTypeId}
          name={active.objectTypeName || 'Object type'}
          icon={active.objectTypeIcon || 'cube'}
          color={active.objectTypeColor || OBJECT_EXPLORER_COLOR}
          onOpenObject={(id, n, sib, idx, tot) => openObjectDetail(id, n, { typeId: active.objectTypeId || '', typeName: active.objectTypeName || '', typeIcon: active.objectTypeIcon || 'cube', typeColor: active.objectTypeColor || OBJECT_EXPLORER_COLOR }, sib, idx, tot)}
          onOpenTyped={(id, n, type) => openObjectDetail(id, n, type)}
          onOpenType={(ot) => openTypeExploration(
            types.find(x => x.id === ot.id) ||
            { id: ot.id, name: ot.name, icon: ot.icon, color: ot.color, description: null, status: null, object_count: 0, property_count: 0, link_count: 0 }
          )}
        />
      ) : (
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div style={{ maxWidth: 1320, margin: '0 auto', padding: '24px 32px 64px' }}>

          {/* ── Search hero ── */}
          <div style={{
            textAlign: 'center', fontSize: 15, fontWeight: 600, letterSpacing: '-0.01em',
            color: t.text, marginBottom: 16,
          }}>Object Explorer search</div>

          <ExplorerSearchBar
            t={t}
            darkMode={darkMode}
            userId={user?.id}
            types={types}
            onOpenType={(ot) => openTypeExploration(
              types.find(x => x.id === ot.id) ||
              { id: ot.id, name: ot.name, icon: ot.icon, color: ot.color, description: null, status: ot.status ?? null, object_count: ot.object_count ?? 0, property_count: 0, link_count: 0 }
            )}
            onOpenObject={(objectId, objectName, parent) => openObjectDetail(objectId, objectName, parent)}
          />

          {/* ── Shortcuts ── */}
          <SectionHeader
            t={t}
            title="Shortcuts"
            right={
              <Segmented t={t} value={shortcutTab} onChange={v => setShortcutTab(v as ShortcutTab)} options={[
                { value: 'recents', label: 'Recents' },
                { value: 'favorites', label: 'Favorites' },
                { value: 'object-sets', label: 'Your object sets' },
              ]} />
            }
            style={{ marginTop: 36 }}
          />
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: 12, marginTop: 12,
          }}>
            {shortcutTab === 'recents' && (
              recentShortcuts.length > 0
                ? recentShortcuts.map(r => {
                    const ds = r.nav?.deepState || {};
                    const isType = ds.oeKind === 'object-type';
                    return (
                      <MiniShortcutCard key={r.key} t={t}
                        icon={r.iconName || 'cube'} color={r.color || OBJECT_EXPLORER_COLOR}
                        name={r.label}
                        subtitle={isType ? 'Object type' : (ds.typeName || 'Object')}
                        status={isType ? (types.find(x => x.id === ds.objectTypeId)?.status) : undefined}
                        onClick={() => openRecent(r)} />
                    );
                  })
                : <ShortcutEmpty t={t} icon="history" title="No recent views yet"
                    sub="Object types and objects you open will appear here." />
            )}

            {shortcutTab === 'favorites' && (
              favShortcuts.length > 0
                ? favShortcuts.map(f => (
                    <MiniShortcutCard key={f.id} t={t} icon={f.icon} color={f.color}
                      name={f.name} subtitle={f.typeName || 'Object'}
                      onClick={() => openObjectDetail(f.id, f.name, { typeId: f.typeId || '', typeName: f.typeName || '', typeIcon: f.icon, typeColor: f.color })} />
                  ))
                : <ShortcutEmpty t={t} icon="star-empty" title="No favorites yet"
                    sub="Star an object and it will be pinned here." />
            )}

            {shortcutTab === 'object-sets' && (
              <ShortcutEmpty t={t} icon="search-template" title="No object sets yet"
                sub="Save a search as an exploration or build a list — they'll show up here." />
            )}
          </div>

          {/* ── Object type catalog ── */}
          <SectionHeader t={t} title="Object type catalog" style={{ marginTop: 40 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
            <div style={{
              flex: 1, minWidth: 240, display: 'flex', alignItems: 'center', gap: 9,
              height: 38, padding: '0 12px', borderRadius: 4,
              background: t.surface, border: `1px solid ${t.border}`,
            }}>
              <Filter size={14} style={{ color: t.textFaint, flexShrink: 0 }} />
              <input
                value={catFilter}
                onChange={e => setCatFilter(e.target.value)}
                placeholder="Filter for an object type…"
                spellCheck={false}
                style={{
                  flex: 1, background: 'transparent', border: 'none', outline: 'none',
                  fontSize: 13, color: t.text, fontFamily: 'inherit',
                }}
              />
              <span style={{
                fontSize: 11, fontWeight: 500, color: t.textFaint, padding: '2px 7px',
                borderRadius: 3, background: t.segBg, flexShrink: 0,
              }}>{filteredTypes.length} of {types.length}</span>
            </div>
            <button style={{
              display: 'flex', alignItems: 'center', gap: 6, height: 38, padding: '0 12px',
              borderRadius: 4, border: `1px solid ${t.border}`, background: t.surface,
              cursor: 'pointer', color: t.textMuted, fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit',
            }}>
              {renderIconByName('sort', 13, t.textMuted)}
              Relevancy
              <ChevronDown size={12} style={{ opacity: 0.6 }} />
            </button>
            <Segmented t={t} value={catTab} onChange={v => setCatTab(v as CatalogTab)} options={[
              { value: 'all', label: 'All' },
              { value: 'type-group', label: 'Type group' },
              { value: 'application', label: 'Application' },
            ]} />
          </div>

          {/* Table (immobile) with the detail pane as an absolute overlay */}
          <div style={{
            position: 'relative',
            marginTop: 12, borderRadius: 5, overflow: 'hidden',
            border: `1px solid ${t.border}`, background: t.surface,
          }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <CatalogHeaderRow t={t} />
              <div style={{ maxHeight: 440, overflowY: 'auto' }}>
                {loading && filteredTypes.length === 0 && Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} style={{ padding: '10px 16px' }}><Skeleton t={t} height={32} /></div>
                ))}
                {filteredTypes.map(ot => (
                  <CatalogRow key={ot.id} t={t} ot={ot} maxCount={maxCount}
                    selected={ot.id === selectedTypeId}
                    onClick={() => setSelectedTypeId(prev => prev === ot.id ? null : ot.id)} />
                ))}
                {!loading && filteredTypes.length === 0 && (
                  <div style={{ padding: '40px 16px', textAlign: 'center', fontSize: 13, color: t.textFaint }}>
                    {catFilter ? `No object types match "${catFilter}".` : 'No object types found.'}
                  </div>
                )}
              </div>
            </div>
            {paneType && (
              <div style={{
                position: 'absolute', top: 0, right: 0, bottom: 0, width: 400, zIndex: 2,
                transform: paneOpen ? 'translateX(0)' : 'translateX(100%)',
                opacity: paneOpen ? 1 : 0,
                transition: `transform 0.3s ${EASE}, opacity 0.24s ${EASE}`,
                pointerEvents: paneOpen ? 'auto' : 'none',
                boxShadow: darkMode ? '-10px 0 30px rgba(0,0,0,0.4)' : '-10px 0 30px rgba(17,20,24,0.1)',
              }}>
                <ObjectTypeDetailPane
                  key={paneType.id}
                  t={t}
                  ot={paneType}
                  onClose={() => setSelectedTypeId(null)}
                  onAnalyze={() => openTypeExploration(paneType)}
                />
              </div>
            )}
          </div>

          {/* ── Object set catalog ── */}
          <SectionHeader
            t={t}
            title="Object set catalog"
            subtitle="(explorations and lists)"
            style={{ marginTop: 40 }}
            right={
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8, height: 32, padding: '0 11px',
                  borderRadius: 4, background: t.surface, border: `1px solid ${t.border}`, width: 200,
                }}>
                  <Search size={13} style={{ color: t.textFaint, flexShrink: 0 }} />
                  <input placeholder="Search explorations…" spellCheck={false} style={{
                    flex: 1, background: 'transparent', border: 'none', outline: 'none',
                    fontSize: 12.5, color: t.text, fontFamily: 'inherit',
                  }} />
                </div>
                <Segmented t={t} value={setTab} onChange={v => setSetTab(v as SetTab)} options={[
                  { value: 'all', label: 'All' },
                  { value: 'mine', label: 'Created by me' },
                  { value: 'shared', label: 'Shared with me' },
                  { value: 'favorites', label: 'Favorites' },
                ]} />
              </div>
            }
          />
          <div style={{
            marginTop: 12, minHeight: 220, borderRadius: 5,
            border: `1px dashed ${t.border}`, background: t.surfaceAlt,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: 8, padding: 24, textAlign: 'center',
          }}>
            {renderIconByName('search-template', 26, t.textFaint)}
            <div style={{ fontSize: 13.5, fontWeight: 600, color: t.textMuted }}>No object sets yet</div>
            <div style={{ fontSize: 12, color: t.textFaint, maxWidth: 360, lineHeight: 1.5 }}>
              Save a search as an exploration or build a list — they&apos;ll show up here.
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}

// ============================================================================
// PIECES
// ============================================================================

function chromeTokens(dark: boolean) {
  return dark ? {
    barBg: '#101012', border: 'rgba(255,255,255,0.1)',
    tabActiveBg: 'var(--ws-bg, #161618)', tabActiveText: '#e9e9ec',
    tabInactiveText: 'rgba(255,255,255,0.5)', tabHover: 'rgba(255,255,255,0.06)',
    closeHover: 'rgba(255,255,255,0.14)',
  } : {
    barBg: '#e4e7ea', border: 'rgba(17,20,24,0.12)',
    tabActiveBg: 'var(--ws-bg, #f7f8fa)', tabActiveText: '#1b2733',
    tabInactiveText: '#5c6b7a', tabHover: 'rgba(17,20,24,0.05)',
    closeHover: 'rgba(17,20,24,0.1)',
  };
}

function ChromeTabBar({ darkMode, tabs, activeId, onSelect, onClose, onAdd, right }: {
  darkMode: boolean; tabs: Exploration[]; activeId: string;
  onSelect: (id: string) => void; onClose: (id: string) => void; onAdd: () => void;
  right?: React.ReactNode;
}) {
  const c = chromeTokens(darkMode);
  return (
    <div style={{
      flexShrink: 0, height: 46, display: 'flex', alignItems: 'stretch',
      background: c.barBg, borderBottom: `1px solid ${c.border}`,
    }}>
      <div style={{
        width: 52, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        borderRight: `1px solid ${c.border}`,
      }}>
        {renderIconByName(OBJECT_EXPLORER_ICON, 22, OBJECT_EXPLORER_COLOR)}
      </div>
      <div style={{
        flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-end',
        padding: '0 6px', overflowX: 'auto', overflowY: 'hidden',
      }}>
        {tabs.map(tab => (
          <ChromeTab key={tab.id} c={c} tab={tab} active={tab.id === activeId}
            onSelect={() => onSelect(tab.id)} onClose={() => onClose(tab.id)} />
        ))}
        <button onClick={onAdd} title="New exploration" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 28, height: 28, alignSelf: 'center', marginLeft: 4, flexShrink: 0,
          borderRadius: 4, border: 'none', background: 'transparent', cursor: 'pointer',
          color: c.tabInactiveText, transition: `background 0.12s ${EASE}`,
        }}
          onMouseEnter={e => (e.currentTarget.style.background = c.tabHover)}
          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
          <Plus size={16} />
        </button>
      </div>
      {right && (
        <div style={{ display: 'flex', alignItems: 'center', padding: '0 14px', flexShrink: 0 }}>
          {right}
        </div>
      )}
    </div>
  );
}

function ChromeTab({ c, tab, active, onSelect, onClose }: {
  c: ReturnType<typeof chromeTokens>; tab: Exploration; active: boolean;
  onSelect: () => void; onClose: () => void;
}) {
  const [h, setH] = useState(false);
  return (
    <div onClick={onSelect} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 8,
      height: active ? 40 : 33, flex: '0 1 200px', minWidth: 130, maxWidth: 210,
      padding: '0 8px 0 12px', cursor: 'pointer',
      background: active ? c.tabActiveBg : (h ? c.tabHover : 'transparent'),
      color: active ? c.tabActiveText : c.tabInactiveText,
      borderRadius: '6px 6px 0 0',
      borderTop: `1px solid ${active ? c.border : 'transparent'}`,
      borderLeft: `1px solid ${active ? c.border : 'transparent'}`,
      borderRight: `1px solid ${active ? c.border : 'transparent'}`,
      marginBottom: active ? -1 : 0,
      transition: `height 0.12s ${EASE}, background 0.12s ${EASE}`,
    }}>
      <span style={{ display: 'flex', flexShrink: 0 }}>
        {renderIconByName(tab.objectTypeIcon || OBJECT_EXPLORER_ICON, 14, tab.objectTypeColor || OBJECT_EXPLORER_COLOR)}
      </span>
      <span style={{
        flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: active ? 600 : 500,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>{tab.title}</span>
      <button onClick={e => { e.stopPropagation(); onClose(); }} title="Close" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        width: 18, height: 18, flexShrink: 0, borderRadius: 3, border: 'none',
        background: 'transparent', cursor: 'pointer', color: 'inherit',
        opacity: active || h ? 0.75 : 0, transition: `opacity 0.12s ${EASE}, background 0.12s ${EASE}`,
      }}
        onMouseEnter={e => { e.currentTarget.style.background = c.closeHover; e.currentTarget.style.opacity = '1'; }}
        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.opacity = active || h ? '0.75' : '0'; }}>
        <X size={13} />
      </button>
    </div>
  );
}

function PillSelect({ t, label }: { t: Tokens; label: string }) {
  const [h, setH] = useState(false);
  return (
    <button onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', gap: 8, height: 30, padding: '0 12px',
      borderRadius: 4, border: `1px solid ${t.border}`,
      background: h ? t.hover : t.surface, cursor: 'pointer',
      color: t.text, fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit',
      transition: `background 0.12s ${EASE}`,
    }}>
      {label}
      <ChevronDown size={13} style={{ opacity: 0.6 }} />
    </button>
  );
}

function SectionHeader({ t, title, subtitle, right, style }: {
  t: Tokens; title: string; subtitle?: string; right?: React.ReactNode; style?: React.CSSProperties;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, ...style }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 7 }}>
        <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.01em', color: t.text }}>{title}</span>
        {subtitle && <span style={{ fontSize: 12.5, color: t.textFaint }}>{subtitle}</span>}
      </div>
      {right}
    </div>
  );
}

function Segmented<T extends string>({ t, value, onChange, options }: {
  t: Tokens; value: T; onChange: (v: T) => void; options: { value: T; label: string }[];
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 2, padding: 3, borderRadius: 5,
      background: t.segBg, border: `1px solid ${t.borderSoft}`,
    }}>
      {options.map(o => {
        const active = o.value === value;
        return (
          <button key={o.value} onClick={() => onChange(o.value)} style={{
            height: 26, padding: '0 11px', borderRadius: 3, border: 'none', cursor: 'pointer',
            fontSize: 12, fontWeight: active ? 600 : 500, fontFamily: 'inherit', whiteSpace: 'nowrap',
            background: active ? t.surface : 'transparent',
            color: active ? t.text : t.textMuted,
            boxShadow: active ? (t.surface === '#ffffff' ? '0 1px 2px rgba(17,20,24,0.08)' : '0 1px 2px rgba(0,0,0,0.3)') : 'none',
            transition: `all 0.12s ${EASE}`,
          }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// Generic shortcut card for the Recents / Favorites tabs (icon + name + sub).
function MiniShortcutCard({ t, icon, color, name, subtitle, status, onClick }: {
  t: Tokens; icon: string; color: string; name: string; subtitle: string; status?: string | null; onClick: () => void;
}) {
  const [h, setH] = useState(false);
  const c = color || '#6366f1';
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 5,
      border: `1px solid ${h ? `${c}40` : t.border}`, background: t.surface, cursor: 'pointer',
      textAlign: 'left', fontFamily: 'inherit', width: '100%',
      transition: `border-color 0.15s ${EASE}, background 0.15s ${EASE}`,
      boxShadow: h ? (t.surface === '#ffffff' ? '0 2px 10px rgba(17,20,24,0.06)' : '0 2px 10px rgba(0,0,0,0.3)') : 'none',
    }}>
      <div style={{
        width: 38, height: 38, borderRadius: 5, flexShrink: 0,
        background: `${c}18`, border: `1px solid ${c}28`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {renderIconByName(icon || 'cube', 18, c)}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 13.5, fontWeight: 600, color: t.text, letterSpacing: '-0.01em',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{name}</div>
        <div style={{
          fontSize: 11.5, color: t.textFaint, marginTop: 2,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{subtitle}</div>
      </div>
      <ObjectTypeStatusIcon status={status} size={14} style={{ marginLeft: 'auto' }} />
    </button>
  );
}

// Full-width empty state for a Shortcuts tab with nothing to show yet.
function ShortcutEmpty({ t, icon, title, sub }: { t: Tokens; icon: string; title: string; sub: string }) {
  return (
    <div style={{
      gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 8, padding: '32px 24px', textAlign: 'center', borderRadius: 5,
      border: `1px dashed ${t.border}`, background: t.surfaceAlt,
    }}>
      {renderIconByName(icon, 24, t.textFaint)}
      <div style={{ fontSize: 13.5, fontWeight: 600, color: t.textMuted }}>{title}</div>
      <div style={{ fontSize: 12, color: t.textFaint, maxWidth: 360, lineHeight: 1.5 }}>{sub}</div>
    </div>
  );
}

const GRID_FULL = 'minmax(0, 1fr) 70px 120px 150px 150px minmax(0, 1.4fr)';

function CatalogHeaderRow({ t }: { t: Tokens }) {
  const cell: React.CSSProperties = {
    fontSize: 10.5, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase',
    color: t.textFaint,
  };
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: GRID_FULL, gap: 14, alignItems: 'center',
      padding: '10px 16px', background: t.surfaceAlt, borderBottom: `1px solid ${t.border}`,
    }}>
      <span style={cell}>Object type name</span>
      <span style={cell}>Status</span>
      <span style={cell}>Object count</span>
      <span style={cell}>Usage</span>
      <span style={cell}>Type groups</span>
      <span style={cell}>Description</span>
    </div>
  );
}

function CatalogRow({ t, ot, maxCount, selected, onClick }: {
  t: Tokens; ot: ObjectType; maxCount: number; selected?: boolean; onClick: () => void;
}) {
  const [h, setH] = useState(false);
  const color = ot.color || '#6366f1';
  const pct = Math.max(4, Math.round((ot.object_count / maxCount) * 100));
  return (
    <div onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'grid', gridTemplateColumns: GRID_FULL, gap: 14, alignItems: 'center',
      padding: '11px 16px', cursor: 'pointer', borderBottom: `1px solid ${t.borderSoft}`,
      background: selected ? t.accentBg : (h ? t.hover : 'transparent'),
      boxShadow: selected ? `inset 2px 0 0 ${t.accentSolid}` : 'none',
      transition: `background 0.1s ${EASE}`,
    }}>
      {/* Name */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <div style={{
          width: 26, height: 26, borderRadius: 4, flexShrink: 0,
          background: `${color}18`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {renderIconByName(ot.icon || 'cube', 14, color)}
        </div>
        <span style={{
          flex: 1, minWidth: 0, fontSize: 13, fontWeight: 550, color: t.text,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{ot.name}</span>
      </div>
      {/* Status */}
      <span style={{ display: 'flex', alignItems: 'center' }}>
        <ObjectTypeStatusIcon status={ot.status} size={15} />
      </span>
      {/* Object count */}
      <span style={{ fontSize: 12.5, fontWeight: 550, color: t.text }}>{formatCount(ot.object_count)}</span>
      {/* Usage */}
      <div style={{ display: 'flex', alignItems: 'center', height: 8 }}>
        <div style={{ width: '70%', height: 6, borderRadius: 3, background: t.track, overflow: 'hidden' }}>
          <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: color }} />
        </div>
      </div>
      {/* Type groups */}
      <span style={{ fontSize: 12, color: t.textFaint }}>—</span>
      {/* Description */}
      <span style={{
        fontSize: 12, color: t.textMuted,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>{ot.description || ''}</span>
    </div>
  );
}

function Skeleton({ t, height }: { t: Tokens; height: number }) {
  return (
    <div style={{
      height, borderRadius: 4,
      backgroundImage: `linear-gradient(90deg, ${t.hoverSoft} 25%, ${t.hover} 50%, ${t.hoverSoft} 75%)`,
      backgroundSize: '200% 100%', animation: 'oeShimmer 1.4s ease infinite',
    }} />
  );
}

// ============================================================================
// DETAIL PANE
// ============================================================================

const CTA_BLUE = '#2d72d2';

interface OTDetail { properties: any[]; links: any[] }

function ObjectTypeDetailPane({ t, ot, onClose, onAnalyze }: {
  t: Tokens; ot: ObjectType; onClose: () => void; onAnalyze: () => void;
}) {
  const statusOf = useObjectTypeStatus();
  const [detail, setDetail] = useState<OTDetail | null>(null);
  const [objects, setObjects] = useState<any[]>([]);
  const [objIdx, setObjIdx] = useState(0);
  const [objOpen, setObjOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  // Preview dropdown loads objects a page at a time as you scroll (the sample
  // is no longer capped at the first page).
  const [objTotal, setObjTotal] = useState(0);
  const objPageRef = useRef(1);
  const objBusyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    setLoading(true); setDetail(null); setObjects([]); setObjIdx(0); setObjOpen(false);
    setObjTotal(0); objPageRef.current = 1; objBusyRef.current = false;
    Promise.all([
      fetch(`/api/model?objectTypeId=${ot.id}`, { signal: ac.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(`/api/model/objects?objectTypeId=${ot.id}&page=1&limit=25`, { signal: ac.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]).then(([d, o]) => {
      if (!alive) return;
      setDetail({ properties: d?.properties || [], links: d?.links || [] });
      setObjects(o?.objects || []);
      setObjTotal(typeof o?.total === 'number' ? o.total : (o?.objects?.length || 0));
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; ac.abort(); };
  }, [ot.id]);

  const color = ot.color || '#6366f1';
  const tag = (ot.name.match(/^\[([^\]]+)\]/) || [])[1];
  const obj = objects[objIdx];

  // Append the next page of objects to the preview dropdown (infinite scroll).
  const loadMoreObjects = useCallback(async () => {
    if (objBusyRef.current) return;
    objBusyRef.current = true;
    const next = objPageRef.current + 1;
    try {
      const o = await fetch(`/api/model/objects?objectTypeId=${ot.id}&page=${next}&limit=25`).then(r => r.ok ? r.json() : null);
      if (o?.objects?.length) {
        setObjects(prev => {
          const seen = new Set(prev.map((x: any) => x.id));
          return [...prev, ...o.objects.filter((x: any) => !seen.has(x.id))];
        });
        objPageRef.current = next;
        if (typeof o.total === 'number') setObjTotal(o.total);
      }
    } catch { /* ignore */ } finally {
      objBusyRef.current = false;
    }
  }, [ot.id]);
  const propDefs = useMemo(
    () => (detail?.properties || []).slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [detail]);
  const previewRows = useMemo(() => {
    if (!obj) return [] as { label: string; value: string; type: string }[];
    return propDefs
      .map(p => ({ label: p.display_name || p.column_name, value: obj.properties?.[p.column_name], type: p.data_type || 'String' }))
      .filter(r => r.value !== null && r.value !== undefined && r.value !== '')
      .slice(0, 8)
      .map(r => ({ label: r.label, value: String(r.value), type: r.type }));
  }, [obj, propDefs]);
  const links = detail?.links || [];

  return (
    <div style={{
      width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
      borderLeft: `1px solid ${t.border}`, background: t.surface,
    }}>
      {/* Header */}
      <div style={{ padding: '14px 16px', borderBottom: `1px solid ${t.borderSoft}` }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
          <div style={{
            width: 40, height: 40, borderRadius: 5, flexShrink: 0, background: `${color}18`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {renderIconByName(ot.icon || 'cube', 20, color)}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span style={{
                fontSize: 14.5, fontWeight: 650, color: t.text, letterSpacing: '-0.01em',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>{ot.name}</span>
              <ObjectTypeStatusIcon status={ot.status} size={15} />
              {tag && (
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0,
                  padding: '2px 7px', borderRadius: 3, fontSize: 11, fontWeight: 600,
                  background: 'rgba(200,133,44,0.14)', color: '#b06f1f',
                }}>
                  {renderIconByName('tag', 10, '#b06f1f')}{tag}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>
              Object type · {formatCount(ot.object_count)} object{ot.object_count === 1 ? '' : 's'}
            </div>
            <div style={{ fontSize: 11.5, color: t.textFaint, marginTop: 1 }}>Node Ontology</div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            width: 26, height: 26, borderRadius: 4, border: 'none', background: 'transparent',
            cursor: 'pointer', color: t.textFaint, transition: `background 0.12s ${EASE}`,
          }}
            onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
            <X size={16} />
          </button>
        </div>
        <button onClick={onAnalyze} style={{
          width: '100%', marginTop: 12, height: 36, borderRadius: 4, border: 'none', cursor: 'pointer',
          background: CTA_BLUE, color: '#fff', fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          transition: `filter 0.12s ${EASE}`,
        }}
          onMouseEnter={e => (e.currentTarget.style.filter = 'brightness(1.06)')}
          onMouseLeave={e => (e.currentTarget.style.filter = 'none')}>
          Analyze {ot.name}
        </button>
      </div>

      {/* Scrollable content */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px' }}>
        {loading && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton t={t} height={14} /><Skeleton t={t} height={60} /><Skeleton t={t} height={120} />
          </div>
        )}

        {!loading && ot.description && (
          <section style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: t.text, marginBottom: 6 }}>Description</div>
            <div style={{ fontSize: 12.5, color: t.textMuted, lineHeight: 1.6 }}>{ot.description}</div>
          </section>
        )}

        {!loading && obj && (
          <section style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: t.text, marginBottom: 8 }}>Object preview</div>
            <div style={{ border: `1px solid ${t.border}`, borderRadius: 4, padding: 10, background: t.surfaceAlt }}>
              {/* Object selector */}
              <div style={{ position: 'relative' }}>
                <button onClick={() => setObjOpen(o => !o)} style={{
                  display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 32,
                  padding: '0 10px', borderRadius: 3, border: `1px solid ${t.border}`,
                  background: t.surface, cursor: 'pointer', fontFamily: 'inherit',
                }}>
                  {renderIconByName(ot.icon || 'cube', 14, color)}
                  <span style={{
                    flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 500, color: t.text, textAlign: 'left',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{obj.name || `Object ${objIdx + 1}`}</span>
                  <ChevronDown size={13} style={{ color: t.textFaint, flexShrink: 0 }} />
                </button>
                {objOpen && (
                  <div
                    onScroll={e => {
                      const el = e.currentTarget;
                      if (objects.length < objTotal && el.scrollHeight - el.scrollTop - el.clientHeight < 60) void loadMoreObjects();
                    }}
                    style={{
                      position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, zIndex: 20,
                      maxHeight: 240, overflowY: 'auto', padding: 4, borderRadius: 4,
                      background: t.surface, border: `1px solid ${t.border}`,
                      boxShadow: '0 8px 28px rgba(17,20,24,0.16)',
                    }}>
                    {objects.map((o, i) => (
                      <button key={o.id || i} onClick={() => { setObjIdx(i); setObjOpen(false); }} style={{
                        display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 9px',
                        borderRadius: 3, border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                        background: i === objIdx ? t.accentBg : 'transparent',
                      }}
                        onMouseEnter={e => { if (i !== objIdx) e.currentTarget.style.background = t.hover; }}
                        onMouseLeave={e => { if (i !== objIdx) e.currentTarget.style.background = 'transparent'; }}>
                        {renderIconByName(ot.icon || 'cube', 13, color)}
                        <span style={{
                          flex: 1, minWidth: 0, fontSize: 12, color: t.text,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>{o.name || `Object ${i + 1}`}</span>
                      </button>
                    ))}
                    {objects.length < objTotal && (
                      <div style={{ padding: '7px 9px', fontSize: 11.5, color: t.textFaint, textAlign: 'center' }}>
                        Scroll for more · {objects.length} of {formatCount(objTotal)}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {/* Property rows */}
              <div style={{ marginTop: 8 }}>
                {previewRows.length === 0 && (
                  <div style={{ fontSize: 12, color: t.textFaint, padding: '6px 2px' }}>No property values.</div>
                )}
                {previewRows.map((r, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px' }}>
                    <DarkTooltip label={toCanonicalName(r.type)}>
                      <span style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        width: 14, height: 14, flexShrink: 0, opacity: 0.9,
                      }}>
                        {renderDataTypeIcon(r.type, 13)}
                      </span>
                    </DarkTooltip>
                    <span style={{
                      flex: 1, minWidth: 0, fontSize: 12, color: t.textMuted,
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>{r.label}</span>
                    <span style={{
                      maxWidth: '50%', fontSize: 12, fontWeight: 550, color: t.text, textAlign: 'right',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>{r.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {!loading && links.length > 0 && (
          <section>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: t.text, marginBottom: 8 }}>Link types</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {links.map((lt: any) => {
                const src = lt.source_type;
                const tgt = lt.target_type;
                const sc = src?.color || '#6366f1';
                const tc = tgt?.color || '#6366f1';
                const leftLabel = lt.display_name || src?.name || 'Source';
                const rightLabel = lt.metadata?.reverse_display_name || tgt?.name || 'Target';
                const card = lt.cardinality || 'many_to_one';
                return (
                  <div key={lt.id} style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '7px 9px',
                    borderRadius: 3, border: `1px solid ${t.border}`, background: t.surfaceAlt,
                  }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0, maxWidth: '46%' }}>
                      {renderIconByName(src?.icon || 'cube', 14, sc)}
                      <span style={{
                        fontSize: 12.5, color: t.text,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>{leftLabel}</span>
                      <ObjectTypeStatusIcon status={statusOf(src?.id)} size={12} style={{ marginLeft: 'auto' }} />
                    </span>
                    <DarkTooltip label={CARDINALITY_LABEL[card] || card}>
                      <span style={{ display: 'flex', flexShrink: 0 }}>
                        {renderIconByName(cardinalityIconName(card), 16, t.textMuted)}
                      </span>
                    </DarkTooltip>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 auto', minWidth: 0 }}>
                      {renderIconByName(tgt?.icon || 'cube', 14, tc)}
                      <span style={{
                        fontSize: 12.5, color: t.text,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>{rightLabel}</span>
                      <ObjectTypeStatusIcon status={statusOf(tgt?.id)} size={12} style={{ marginLeft: 'auto' }} />
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
