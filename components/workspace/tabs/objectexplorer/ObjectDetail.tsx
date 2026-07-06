// components/workspace/tabs/objectexplorer/ObjectDetail.tsx
// ═══════════════════════════════════════════════════════════════════
// Single-object detail view (Foundry-style) — the unified object page.
//
// Sections (each conditional on the object's data):
//   • Map        — only if the object has locatable properties (reuses
//                  ObjectMapView, the SAME component the Model Manager
//                  uses → this view and the MM object view converge).
//   • Properties — a 2-col grid of the object's property values, with
//                  PK/title role badges and type-aware formatting.
//   • Linked objects — instance-level links grouped by link type (left
//                  rail with counts + a table of the related objects);
//                  empty state when the object has no links.
//
// Opened as its own chrome tab inside Object Explorer, with a prev/next
// "X of N" pager over the sibling result set.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import {
  ChevronLeft, ChevronRight, ChevronDown, RefreshCw, Search, MoreHorizontal,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';
import { getCompatGroup } from '@/lib/types/base-types';
import { EASE, formatCount, useExplorerTokens, type Tokens } from './tokens';
import { useObjectFavorites } from './objectFavorites';
import { orientCardinality } from '@/lib/ontology/cardinality';
import CardinalityBadge from '@/components/workspace/shared/CardinalityBadge';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import SaveToProjectModal from '@/components/workspace/tabs/lineage/graph/SaveToProjectModal';
import mm from '@/components/workspace/tabs/modelmanager/objects/objects.module.css';

const ObjectMapView = dynamic(
  () => import('@/components/workspace/tabs/modelmanager/objects/ObjectMapView'),
  { ssr: false },
);

interface Prop {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role?: string | null;
  sort_order?: number;
}

interface LinkRow {
  id: string;
  linkTypeId: string;
  linkTypeName: string;
  otherObjectId: string;
  otherObjectName: string;
  otherTypeId: string;
  otherTypeName: string;
  otherTypeColor: string;
  otherTypeIcon: string;
  otherProperties: Record<string, any>;
}

// A link type defined on the source object type's schema — the "parangon"
// for instance links. Resolved to the OTHER end relative to the current type
// so a single object type's rail reads outward (Flight → Aircraft, Airport…),
// and carries the count even when zero instances are linked.
interface LinkTypeDef {
  linkTypeId: string;
  linkTypeName: string;
  cardinality: string;
  sourceIsCurrent: boolean;
  otherTypeId: string;
  otherTypeName: string;
  otherTypeColor: string;
  otherTypeIcon: string;
}

export interface ObjectType {
  typeId: string;
  typeName: string;
  typeIcon: string;
  typeColor: string;
}

interface Props extends ObjectType {
  darkMode: boolean;
  objectId: string;
  objectName: string;
  siblings?: { id: string; name: string }[];
  total?: number;
  initialIndex?: number;
  onTitleChange?: (name: string) => void;
  onOpenObject?: (id: string, name: string, type?: ObjectType) => void;
  // Enables the instance link builder (empty-state "Create a new link" button +
  // the top-right new-link icon + the reopen-canvas shortcut). Set in both the
  // Model Manager and the Object Explorer object detail; omitted only where no
  // link authoring should be offered (e.g. read-only previews).
  showCreateLinkButton?: boolean;
  userId?: string;
}

// ============================================================================
// DATA
// ============================================================================

export function useObjectData(typeId: string, objectId: string) {
  const [propDefs, setPropDefs] = useState<Prop[]>([]);
  const [object, setObject] = useState<any | null>(null);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeDef[]>([]);
  const [loading, setLoading] = useState(true);
  const defsCache = useRef<Record<string, Prop[]>>({});
  const ltCache = useRef<Record<string, LinkTypeDef[]>>({});

  // Property defs depend only on the type — cache across object navigation.
  useEffect(() => {
    if (!typeId) return;
    if (defsCache.current[typeId]) { setPropDefs(defsCache.current[typeId]); return; }
    let alive = true;
    fetch(`/api/model?objectTypeId=${typeId}`).then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => {
        if (!alive) return;
        const defs: Prop[] = (j?.properties || []).slice().sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
        defsCache.current[typeId] = defs;
        setPropDefs(defs);
      });
    return () => { alive = false; };
  }, [typeId]);

  // Schema link types of the source type — also type-scoped and cached. These
  // seed the linked-objects rail so a link type with zero linked instances
  // still appears (Foundry shows it with a 0 count).
  useEffect(() => {
    if (!typeId) { setLinkTypes([]); return; }
    if (ltCache.current[typeId]) { setLinkTypes(ltCache.current[typeId]); return; }
    let alive = true;
    fetch(`/api/model/objects/links/types?objectTypeId=${typeId}`).then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => {
        if (!alive) return;
        const defs: LinkTypeDef[] = (j?.linkTypes || []).map((lt: any) => {
          const sourceIsCurrent = lt.source_type_id === typeId;
          return {
            linkTypeId: lt.id,
            linkTypeName: lt.display_name || lt.name || 'Linked',
            cardinality: lt.cardinality || 'many_to_one',
            sourceIsCurrent,
            otherTypeId: sourceIsCurrent ? lt.target_type_id : lt.source_type_id,
            otherTypeName: (sourceIsCurrent ? lt.target_type_name : lt.source_type_name) || '',
            otherTypeColor: (sourceIsCurrent ? lt.target_type_color : lt.source_type_color) || '#6366f1',
            otherTypeIcon: (sourceIsCurrent ? lt.target_type_icon : lt.source_type_icon) || 'cube',
          };
        });
        ltCache.current[typeId] = defs;
        setLinkTypes(defs);
      });
    return () => { alive = false; };
  }, [typeId]);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    setLoading(true); setObject(null); setLinks([]);
    Promise.all([
      fetch(`/api/model/objects?objectId=${objectId}`, { signal: ac.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(`/api/model/objects/links?objectId=${objectId}`, { signal: ac.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]).then(([o, l]) => {
      if (!alive) return;
      setObject(o?.object || null);
      setLinks(l?.links || []);
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; ac.abort(); };
  }, [objectId]);

  return { propDefs, object, links, linkTypes, loading };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ObjectDetail({
  darkMode, objectId, objectName, typeId, typeName, typeIcon, typeColor,
  siblings, total, initialIndex, onTitleChange, onOpenObject,
  showCreateLinkButton, userId,
}: Props) {
  const t = useExplorerTokens(darkMode);
  const fav = useObjectFavorites();
  const statusOf = useObjectTypeStatus();
  const ws = useWorkspace();
  const [index, setIndex] = useState(initialIndex ?? 0);
  const [curId, setCurId] = useState(objectId);
  const [curName, setCurName] = useState(objectName);
  const [showNewCanvasSave, setShowNewCanvasSave] = useState(false);

  const { propDefs, object, links, linkTypes, loading } = useObjectData(typeId, curId);

  const navTo = useCallback((nextIdx: number) => {
    if (!siblings || nextIdx < 0 || nextIdx >= siblings.length) return;
    const s = siblings[nextIdx];
    setIndex(nextIdx);
    setCurId(s.id);
    setCurName(s.name);
    onTitleChange?.(s.name);
  }, [siblings, onTitleChange]);

  // "New link" shortcut — avoid spawning a fresh canvas every time:
  //   · no relationships yet → open the new-canvas modal.
  //   · relationships exist → they were authored on a canvas that holds this
  //     object as a node; reopen that artifact (most-recent) so the user keeps
  //     building there. Falls back to a new canvas if it was deleted/missing.
  const handleCreateLink = useCallback(async () => {
    if (links.length === 0) { setShowNewCanvasSave(true); return; }
    try {
      const res = await fetch(`/api/node/graphs?containsObject=${curId}`);
      const data = res.ok ? await res.json() : null;
      const graph = data?.graphs?.[0];
      if (graph?.id) {
        ws.navigateTo({
          type: 'graph', label: graph.name || `${curName} — Graph`,
          deepState: {
            graphId: graph.id, linkBuilderMode: true,
            linkBuilderSourceNode: { objectId: curId, objectName: curName, objectTypeId: typeId, objectTypeName: typeName, objectTypeColor: typeColor, objectTypeIcon: typeIcon },
          },
        });
        return;
      }
    } catch { /* fall through to a new canvas */ }
    setShowNewCanvasSave(true);
  }, [links.length, curId, curName, typeId, typeName, typeColor, typeIcon, ws]);

  const displayName = object?.name || curName || objectId;
  const totalN = total ?? siblings?.length ?? 1;
  const pos = (siblings && siblings.length) ? index : 0;
  const canPrev = !!siblings && pos > 0;
  const canNext = !!siblings && pos < siblings.length - 1;
  const hasPager = !!siblings && siblings.length > 1;

  return (
    <div style={{
      flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
      background: t.pageBg, color: t.text,
    }}>
      {/* ── Header ── */}
      <div style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px',
        borderBottom: `1px solid ${t.border}`, background: t.surface, position: 'relative', zIndex: 2,
      }}>
        <span style={{
          width: 30, height: 30, borderRadius: 5, flexShrink: 0, background: `${typeColor}18`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>{renderIconByName(typeIcon, 17, typeColor)}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{
              fontSize: 15, fontWeight: 650, color: t.text, letterSpacing: '-0.01em',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>{displayName}</span>
            <button onClick={() => fav.toggle(curId, { name: displayName, icon: typeIcon, color: typeColor, typeId, typeName })} title={fav.has(curId) ? 'Remove from favorites' : 'Add to favorites'} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 5,
              border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: 0, padding: 0,
            }}>
              {renderIconByName(fav.has(curId) ? 'star' : 'star-empty', 15, fav.has(curId) ? '#f59e0b' : t.textFaint)}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 1 }}>
            <span style={{ fontSize: 11.5, color: t.textMuted }}>{typeName}</span>
            <ObjectTypeStatusIcon status={statusOf(typeId)} size={13} />
          </div>
        </div>

        {/* Pager — only when opened over a sibling result set */}
        {hasPager && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
              <PagerBtn t={t} disabled={!canPrev} onClick={() => navTo(index - 1)}><ChevronLeft size={16} /></PagerBtn>
              <span style={{ fontSize: 12.5, color: t.textMuted, padding: '0 6px', whiteSpace: 'nowrap' }}>
                {pos + 1} of {formatCount(totalN)}
              </span>
              <PagerBtn t={t} disabled={!canNext} onClick={() => navTo(index + 1)}><ChevronRight size={16} /></PagerBtn>
            </div>
            <div style={{ width: 1, height: 20, background: t.border, margin: '0 4px', flexShrink: 0 }} />
          </>
        )}
        <HBtn t={t}><RefreshCw size={15} /></HBtn>
        <HBtn t={t}><Search size={15} /></HBtn>
        <button style={{
          display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 9px', borderRadius: 4,
          border: 'none', background: 'transparent', cursor: 'pointer', color: t.textMuted,
          fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit', flexShrink: 0,
        }}
          onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
          More <MoreHorizontal size={14} />
        </button>
      </div>

      {/* ── Body ── */}
      <ObjectPreviewBody
        t={t} objectId={curId} displayName={displayName}
        object={object} links={links} linkTypes={linkTypes} propDefs={propDefs} loading={loading}
        typeId={typeId} typeName={typeName} typeColor={typeColor} typeIcon={typeIcon} onOpenObject={onOpenObject}
        onCreateLink={showCreateLinkButton ? handleCreateLink : undefined}
      />

      {/* Instance link builder (Model Manager only) — saves a new canvas
          artifact seeded with this object, then opens it in link-builder mode. */}
      {showCreateLinkButton && showNewCanvasSave && (
        <SaveToProjectModal
          userId={userId || ''}
          defaultName={`${displayName} — Graph`}
          graphData={{
            nodes: [{
              id: `node-${curId}-${Date.now()}`, objectId: curId, objectTypeId: typeId, objectTypeName: typeName,
              color: typeColor, icon: typeIcon, label: displayName, properties: object?.properties || {}, x: 400, y: 300,
            }],
            edges: [], viewport: { x: 0, y: 0, zoom: 1 },
          }}
          onSaved={(result) => {
            setShowNewCanvasSave(false);
            ws.navigateTo({
              type: 'graph', label: result.name,
              deepState: {
                graphId: result.graphId, linkBuilderMode: true,
                linkBuilderSourceNode: { objectId: curId, objectName: displayName, objectTypeId: typeId, objectTypeName: typeName, objectTypeColor: typeColor, objectTypeIcon: typeIcon },
              },
            });
          }}
          onClose={() => setShowNewCanvasSave(false)}
        />
      )}
    </div>
  );
}

// Shared body of the object view — map (if locatable) + properties + linked
// objects. Rendered full-width by ObjectDetail and in a narrow column by the
// Object Explorer Selection Preview, so both stay visually identical.
export function ObjectPreviewBody({
  t, objectId, displayName, object, links, linkTypes = [], propDefs, loading, typeId, typeName, typeColor, typeIcon = 'cube',
  onOpenObject, onCreateLink, contentMaxWidth = 1120, contentPadding = '24px 28px 56px',
}: {
  t: Tokens; objectId: string; displayName: string; object: any | null;
  links: LinkRow[]; linkTypes?: LinkTypeDef[]; propDefs: Prop[]; loading: boolean; typeId: string; typeName: string; typeColor: string; typeIcon?: string;
  onOpenObject?: (id: string, name: string, type?: ObjectType) => void;
  onCreateLink?: () => void;
  contentMaxWidth?: number | string; contentPadding?: string;
}) {
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <div style={{ maxWidth: contentMaxWidth, margin: '0 auto', padding: contentPadding, display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Map (self-hides when the object has no locatable properties) */}
        {!loading && object && (
          <ObjectMapView
            selfObject={{ id: objectId, name: displayName, properties: object.properties || {} }}
            linkedObjects={links.map(l => ({
              id: l.otherObjectId, name: l.otherObjectName, properties: l.otherProperties || {},
              typeColor: l.otherTypeColor || typeColor, typeName: l.otherTypeName || typeName,
              typeIcon: l.otherTypeIcon || 'cube',
            }))}
            typeColor={typeColor}
            typeName={typeName}
            typeIcon={typeIcon}
          />
        )}

        {/* Properties */}
        <Card t={t} icon="properties" title="Properties" bodyStyle={{ padding: 0 }}>
          {loading ? <SkeletonGrid t={t} /> : <PropertyGrid t={t} propDefs={propDefs} values={object?.properties || {}} typeId={typeId} />}
        </Card>

        {/* Linked objects */}
        <LinkedObjectsPanel t={t} links={links} linkTypes={linkTypes} loading={loading} objectName={displayName} typeIcon={typeIcon} typeColor={typeColor} onOpenObject={onOpenObject} onCreateLink={onCreateLink} />
      </div>
    </div>
  );
}

// ============================================================================
// PROPERTIES
// ============================================================================

function formatValue(value: any, dataType: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const group = getCompatGroup(dataType);
  if (group === 'boolean') {
    const truthy = value === true || value === 1 || String(value).toLowerCase() === 'true';
    return truthy ? 'True' : 'False';
  }
  if (Array.isArray(value)) return value.map(x => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function PropertyGrid({ t, propDefs, values, typeId }: { t: Tokens; propDefs: Prop[]; values: Record<string, any>; typeId: string }) {
  const statusOf = useObjectTypeStatus();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Prefer the type's declared property order; fall back to whatever keys the
  // object actually carries (objects synced before a prop was added, etc.).
  const rows = useMemo(() => {
    if (propDefs.length > 0) {
      return propDefs.map(p => ({ key: p.column_name, label: p.display_name || p.column_name, value: values[p.column_name], dataType: p.data_type }));
    }
    return Object.keys(values || {}).map(k => ({ key: k, label: prettify(k), value: values[k], dataType: 'String' }));
  }, [propDefs, values]);

  if (rows.length === 0) {
    return <div style={{ padding: '14px 18px', fontSize: 13, color: t.textFaint }}>No properties.</div>;
  }

  const toggle = (k: string) => setExpanded(prev => {
    const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n;
  });

  // Reuses the Model Manager's propsHero grid (objects.module.css) — same
  // bordered 2-col label-over-value layout, so this view and the MM converge.
  return (
    <div className={mm.propsHero} style={{ border: 'none', borderRadius: 0, margin: 0 }}>
      {rows.map(r => {
        const val = formatValue(r.value, r.dataType);
        const long = val !== null && val.length > 160;
        const exp = expanded.has(r.key);
        return (
          <div key={r.key} className={mm.propsHeroItem}>
            <div className={mm.propsHeroLabel} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
              <ObjectTypeStatusIcon status={statusOf(typeId)} size={12} />
            </div>
            {val === null
              ? <span className={mm.propsHeroEmpty}>No value</span>
              : <div className={long && !exp ? `${mm.propsHeroValue} ${mm.propsHeroValueCollapsed}` : mm.propsHeroValue}>{val}</div>}
            {long && (
              <button className={mm.propsHeroShowMore} onClick={() => toggle(r.key)}>
                {exp ? 'Show less' : 'Show more'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// LINKED OBJECTS
// ============================================================================

interface LinkGroup {
  linkTypeId: string;
  linkTypeName: string;
  otherTypeId: string;
  otherTypeName: string;
  icon: string;
  color: string;
  cardinality: string;
  items: LinkRow[];
}

// Green "Create a new link" CTA — the instance link builder. Restored from the
// legacy Model Manager object view; shown only when onCreateLink is provided.
function CreateLinkBtn({ onClick, name }: { onClick: () => void; name?: string }) {
  return (
    <button onClick={onClick} title={name ? `Create a new link to ${name}` : 'Create a new link'} style={{
      padding: '7px 16px', borderRadius: 4, border: '1px solid #238551', background: '#238551',
      color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
      display: 'inline-flex', alignItems: 'center', gap: 7, transition: 'all .15s',
    }}
      onMouseEnter={e => { e.currentTarget.style.background = '#1c6e42'; e.currentTarget.style.borderColor = '#1c6e42'; }}
      onMouseLeave={e => { e.currentTarget.style.background = '#238551'; e.currentTarget.style.borderColor = '#238551'; }}>
      {renderIconByName('link', 14, '#fff')}
      {name ? `Create a new link to ${name}` : 'Create a new link'}
    </button>
  );
}

function LinkedObjectsPanel({ t, links, linkTypes = [], loading, objectName, typeIcon = 'cube', typeColor = '#6366f1', onOpenObject, onCreateLink }: {
  t: Tokens; links: LinkRow[]; linkTypes?: LinkTypeDef[]; loading: boolean; objectName?: string;
  typeIcon?: string; typeColor?: string;
  onOpenObject?: (id: string, name: string, type?: ObjectType) => void;
  onCreateLink?: () => void;
}) {
  const statusOf = useObjectTypeStatus();
  const [query, setQuery] = useState('');

  // The rail is seeded by the source type's schema link types, then filled
  // with this object's instance links per link type. A link type with zero
  // instances still gets a row (count 0). Instance links whose link type the
  // schema lookup didn't return are appended defensively so nothing is hidden.
  const groups = useMemo<LinkGroup[]>(() => {
    // Group by the LINKED OBJECT TYPE — the rail lists every object type this
    // object can link to (seeded from the schema link types so a type with a
    // link type but zero linked objects still shows with a 0 count), and each
    // row carries that type's icon, cardinality, and the count of actually-
    // linked objects of that type. Multiple link types to the same type — and
    // reciprocal forward/reverse rows — collapse into one row by construction.
    const order: string[] = [];
    const byType = new Map<string, LinkGroup>();

    for (const lt of linkTypes) {
      if (byType.has(lt.otherTypeId)) continue;
      order.push(lt.otherTypeId);
      byType.set(lt.otherTypeId, {
        linkTypeId: lt.otherTypeId,        // group key = object type id
        linkTypeName: lt.otherTypeName,    // label = object type name
        otherTypeId: lt.otherTypeId, otherTypeName: lt.otherTypeName,
        icon: lt.otherTypeIcon, color: lt.otherTypeColor,
        cardinality: orientCardinality(lt.cardinality, lt.sourceIsCurrent),
        items: [],
      });
    }

    // Attach linked objects to their type, deduped by object (a relationship
    // stored as forward + reverse instance rows points to the same object).
    const seenObj = new Set<string>();
    for (const l of links) {
      const typeId = l.otherTypeId;
      let g = byType.get(typeId);
      if (!g) {
        order.push(typeId);
        g = {
          linkTypeId: typeId, linkTypeName: l.otherTypeName || 'Linked',
          otherTypeId: typeId, otherTypeName: l.otherTypeName || '',
          icon: l.otherTypeIcon || 'cube', color: l.otherTypeColor || '#6366f1',
          cardinality: 'many_to_one', items: [],
        };
        byType.set(typeId, g);
      }
      const k = `${typeId}|${l.otherObjectId}`;
      if (seenObj.has(k)) continue;
      seenObj.add(k);
      g.items.push(l);
    }

    return order.map(id => byType.get(id)!);
  }, [links, linkTypes]);

  const [view, setView] = useState<'list' | 'grid'>('list');
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  // Default to the first populated type so the table opens with data.
  const sel = groups.find(g => g.linkTypeId === activeGroup) || groups.find(g => g.items.length > 0) || groups[0] || null;

  // Right-pane search over the selected type's linked objects. Reset when the
  // selected type changes so the query doesn't carry across rail rows.
  const selectGroup = (id: string) => { setActiveGroup(id); setQuery(''); };
  const shownItems = useMemo(() => {
    if (!sel) return [];
    const q = query.trim().toLowerCase();
    return q ? sel.items.filter(it => (it.otherObjectName || '').toLowerCase().includes(q)) : sel.items;
  }, [sel, query]);

  // Table columns come from the LINKED object type's schema (its defined
  // properties, in sort order) — not from whatever keys happen to be present
  // on the instances. Fetched per selected type and cached.
  const schemaCacheRef = useRef<Record<string, Prop[]>>({});
  const [schemaCols, setSchemaCols] = useState<Prop[]>([]);
  useEffect(() => {
    const tid = sel?.otherTypeId;
    if (!tid) { setSchemaCols([]); return; }
    if (schemaCacheRef.current[tid]) { setSchemaCols(schemaCacheRef.current[tid]); return; }
    let alive = true;
    setSchemaCols([]);
    fetch(`/api/model?objectTypeId=${tid}`).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
      if (!alive) return;
      const defs: Prop[] = ((j?.properties) || []).slice().sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      schemaCacheRef.current[tid] = defs;
      setSchemaCols(defs);
    });
    return () => { alive = false; };
  }, [sel?.otherTypeId]);

  // The empty state appears only when no link type connects this object's
  // type to anything (no bridge built). Once a link type exists the rail
  // shows that object type — even with zero linked objects (count 0), since
  // the bridge is built but no relationships exist yet. `hasLinks` is
  // instance-level and only gates the list/grid view toggle.
  const hasTypes = groups.length > 0;
  const hasLinks = links.length > 0;

  return (
    <Card t={t} icon="link" title="Linked objects" right={
      (hasLinks || (onCreateLink && hasTypes)) ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {hasLinks && (
            <>
              <DarkTooltip label="List view"><ToggleBtn t={t} active={view === 'list'} onClick={() => setView('list')}>{renderIconByName('list', 14, 'currentColor')}</ToggleBtn></DarkTooltip>
              <DarkTooltip label="Grid view"><ToggleBtn t={t} active={view === 'grid'} onClick={() => setView('grid')}>{renderIconByName('grid-view', 14, 'currentColor')}</ToggleBtn></DarkTooltip>
            </>
          )}
          {onCreateLink && hasTypes && (
            <DarkTooltip label={objectName ? `Create a new link to ${objectName}` : 'Create a new link'}>
              <ToggleBtn t={t} active={false} onClick={onCreateLink}>
                {renderIconByName('new-link', 15, 'currentColor')}
              </ToggleBtn>
            </DarkTooltip>
          )}
        </div>
      ) : null
    }>
      {loading ? (
        <div style={{ height: 80 }} />
      ) : !hasTypes ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '40px 0' }}>
          {renderIconByName('link', 30, t.textFaint)}
          <div style={{ fontSize: 13.5, fontWeight: 600, color: t.textMuted }}>{objectName || 'Object'} has no links</div>
          {onCreateLink && <CreateLinkBtn onClick={onCreateLink} name={objectName} />}
        </div>
      ) : (
        <>
        <style>{`
.loScroll::-webkit-scrollbar { width: 9px; height: 9px; }
.loScroll::-webkit-scrollbar-track { background: transparent; }
.loScroll::-webkit-scrollbar-thumb { background: rgba(127,140,158,0.45); border-radius: 999px; border: 3px solid transparent; background-clip: padding-box; }
.loScroll::-webkit-scrollbar-thumb:hover { background: rgba(127,140,158,0.72); border-width: 2px; }
.loScroll::-webkit-scrollbar-corner { background: transparent; }
        `}</style>
        {/* Fixed-height container — the card never changes height with the number
            of rows / cards or their expanded state; content scrolls inside. */}
        <div style={{ display: 'flex', gap: 14, height: 360 }}>
          {/* Left rail: object types linked to the source type via link types */}
          <div className="loScroll" style={{ width: 232, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 3, borderRight: `1px solid ${t.borderSoft}`, paddingRight: 10, overflowY: 'auto' }}>
            {groups.map(g => {
              const active = (sel?.linkTypeId) === g.linkTypeId;
              return (
                <button key={g.linkTypeId || g.linkTypeName} onClick={() => selectGroup(g.linkTypeId)} style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '8px 9px', borderRadius: 5, border: 'none',
                  cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                  background: active ? t.accentBg : 'transparent',
                }}
                  onMouseEnter={e => { if (!active) e.currentTarget.style.background = t.hover; }}
                  onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent'; }}>
                  <CardinalityBadge card={g.cardinality} size={14} color={t.textFaint} />
                  <span style={{ width: 22, height: 22, borderRadius: 4, flexShrink: 0, background: `${g.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {renderIconByName(g.icon, 13, g.color)}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: active ? 600 : 500, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.linkTypeName}</span>
                  <ObjectTypeStatusIcon status={statusOf(g.otherTypeId)} size={12} />
                  <span style={{ fontSize: 11, fontWeight: 600, color: g.items.length ? t.textMuted : t.textFaint, padding: '1px 6px', borderRadius: 3, background: t.segBg, minWidth: 22, textAlign: 'center' }}>{g.items.length}</span>
                </button>
              );
            })}
          </div>
          {/* Right: the linked object type's parangon header (fixed) + a single
              scroll area. The horizontal scrollbar (list view) therefore always
              sits at the bottom of this fixed container, never mid-content. */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {sel && (
              <>
                <RelatedHeader
                  t={t} currentIcon={typeIcon} currentColor={typeColor} group={sel}
                  query={query} onQuery={setQuery}
                />
                <div className="loScroll" style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
                  {shownItems.length === 0
                    ? <RelatedEmpty t={t} />
                    : view === 'list'
                      ? <RelatedTable t={t} group={sel} items={shownItems} schemaCols={schemaCols} onOpenObject={onOpenObject} />
                      : <RelatedGrid t={t} group={sel} items={shownItems} schemaCols={schemaCols} onOpenObject={onOpenObject} />}
                </div>
              </>
            )}
          </div>
        </div>
        </>
      )}
    </Card>
  );
}

// Right-pane header — the link-type "parangon": current object type →
// cardinality → linked object type + name, then a live search over the linked
// objects and an "Open N in" affordance. Rendered for every selected type,
// populated or empty, so the pane chrome never collapses (Foundry parity).
function RelatedHeader({ t, currentIcon, currentColor, group, query, onQuery }: {
  t: Tokens; currentIcon: string; currentColor: string; group: LinkGroup;
  query: string; onQuery: (v: string) => void;
}) {
  const chip = (icon: string, color: string) => (
    <span style={{ width: 24, height: 24, borderRadius: 5, flexShrink: 0, background: `${color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {renderIconByName(icon, 14, color)}
    </span>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 0 10px', borderBottom: `1px solid ${t.borderSoft}`, marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {chip(currentIcon, currentColor)}
        <CardinalityBadge card={group.cardinality} size={16} color={t.textFaint} />
        {chip(group.icon, group.color)}
        <span style={{ fontSize: 13.5, fontWeight: 600, color: t.text, marginLeft: 2, whiteSpace: 'nowrap' }}>{group.linkTypeName}</span>
      </div>
      <div style={{ width: 1, height: 20, background: t.border, flexShrink: 0 }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
        <Search size={15} style={{ color: t.textFaint, flexShrink: 0 }} />
        <input
          value={query} onChange={e => onQuery(e.target.value)} placeholder="Search…"
          style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, color: t.text, flex: 1, minWidth: 0, fontFamily: 'inherit' }}
        />
      </div>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: t.textFaint, fontSize: 12.5, fontWeight: 500, flexShrink: 0, whiteSpace: 'nowrap' }}>
        Open {group.items.length} in <ChevronDown size={13} />
      </span>
    </div>
  );
}

// Right-pane body when the selected type has no (matching) linked objects —
// the bridge (link type) exists but no relationships do yet, or the search
// filtered them all out. Canonical "No results found" empty state.
function RelatedEmpty({ t }: { t: Tokens }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, height: '100%', minHeight: 240, padding: '32px 0' }}>
      {renderIconByName('th', 40, t.textFaint)}
      <div style={{ fontSize: 14, fontWeight: 600, color: t.textMuted }}>No results found</div>
      <div style={{ fontSize: 12.5, color: t.textFaint }}>No objects match your current search</div>
    </div>
  );
}

// Every property the linked objects carry becomes a column (union across all
// rows) — not a fixed subset. The table overflows its container horizontally
// (min-width: max-content) so the user scrolls through them, Datasets-style.
const REL_COL_W = 180;
function relatedCols(items: LinkRow[]): string[] {
  const keys = new Set<string>();
  for (const it of items) for (const k of Object.keys(it.otherProperties || {})) keys.add(k);
  return [...keys];
}

// Columns = the linked type's schema (display names, in sort order), minus the
// title column (the object name is shown on its own). Until the schema loads,
// fall back to whatever keys the instances expose so nothing is ever bare.
function relatedColumns(schemaCols: Prop[], items: LinkRow[]): { key: string; label: string }[] {
  return schemaCols.length
    ? schemaCols.filter(p => p.role !== 'title').map(p => ({ key: p.column_name, label: p.display_name || prettify(p.column_name) }))
    : relatedCols(items).map(k => ({ key: k, label: prettify(k) }));
}

function RelatedTable({ t, group, items, schemaCols, onOpenObject }: { t: Tokens; group: LinkGroup; items: LinkRow[]; schemaCols: Prop[]; onOpenObject?: (id: string, name: string, type?: ObjectType) => void }) {
  const columns = relatedColumns(schemaCols, items);
  const openType: ObjectType = { typeId: group.otherTypeId, typeName: group.otherTypeName || group.linkTypeName, typeIcon: group.icon, typeColor: group.color };
  return (
    <table style={{ width: '100%', minWidth: 'max-content', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead>
          <tr>
            <Th t={t} width={220}>Title</Th>
            {columns.map(c => <Th key={c.key} t={t} width={REL_COL_W}>{c.label}</Th>)}
          </tr>
        </thead>
        <tbody>
          {items.map(it => (
            <tr key={it.id} style={{ borderTop: `1px solid ${t.borderSoft}` }}>
              <td style={{ padding: '8px 10px', width: 220, maxWidth: 220 }}>
                <button onClick={() => onOpenObject?.(it.otherObjectId, it.otherObjectName, openType)} style={{
                  display: 'flex', alignItems: 'center', gap: 7, border: 'none', background: 'transparent', cursor: 'pointer',
                  padding: 0, fontFamily: 'inherit', fontSize: 12.5, fontWeight: 500, color: t.accent, maxWidth: '100%',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  <span style={{ width: 18, height: 18, borderRadius: 3, flexShrink: 0, background: `${group.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderIconByName(group.icon, 11, group.color)}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.otherObjectName}</span>
                </button>
              </td>
              {columns.map(c => (
                <td key={c.key} style={{ padding: '8px 10px', color: t.textMuted, width: REL_COL_W, minWidth: REL_COL_W, maxWidth: REL_COL_W, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cellStr(it.otherProperties?.[c.key])}>
                  {cellStr(it.otherProperties?.[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
    </table>
  );
}

// Grid view — each linked object is a full-width card stacked vertically: the
// object title (clickable) above its properties (the same schema columns the
// list view shows, rendered as label/value rows inside the card).
function RelatedGrid({ t, group, items, schemaCols, onOpenObject }: { t: Tokens; group: LinkGroup; items: LinkRow[]; schemaCols: Prop[]; onOpenObject?: (id: string, name: string, type?: ObjectType) => void }) {
  const columns = relatedColumns(schemaCols, items);
  const openType: ObjectType = { typeId: group.otherTypeId, typeName: group.otherTypeName || group.linkTypeName, typeIcon: group.icon, typeColor: group.color };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.map(it => (
        <RelatedCard key={it.id} t={t} group={group} item={it} columns={columns} openType={openType} onOpenObject={onOpenObject} />
      ))}
    </div>
  );
}

// A single linked-object card. Collapsed to the first few properties by
// default so a type with hundreds of properties stays compact; hovering
// reveals an Expand/Collapse bar and clicking anywhere on the card toggles it.
const RELATED_CARD_PREVIEW = 3;
function RelatedCard({ t, group, item, columns, openType, onOpenObject }: {
  t: Tokens; group: LinkGroup; item: LinkRow; columns: { key: string; label: string }[];
  openType: ObjectType; onOpenObject?: (id: string, name: string, type?: ObjectType) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const expandable = columns.length > RELATED_CARD_PREVIEW;
  const head = columns.slice(0, RELATED_CARD_PREVIEW);
  const rest = columns.slice(RELATED_CARD_PREVIEW);
  const row = (c: { key: string; label: string }) => (
    <div key={c.key} style={{ display: 'flex', gap: 16, fontSize: 12.5, lineHeight: 1.4 }}>
      <span style={{ width: 180, flexShrink: 0, color: t.textMuted }}>{c.label}</span>
      <span style={{ flex: 1, minWidth: 0, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cellStr(item.otherProperties?.[c.key])}>{cellStr(item.otherProperties?.[c.key])}</span>
    </div>
  );
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => { if (expandable) setExpanded(e => !e); }}
      style={{ border: `1px solid ${t.border}`, borderRadius: 8, background: t.surface, overflow: 'hidden', cursor: expandable ? 'pointer' : 'default' }}
    >
      {/* Header — the object title, clickable (independent of expand toggle) */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '9px 14px', borderBottom: `1px solid ${t.borderSoft}` }}>
        <button onClick={e => { e.stopPropagation(); onOpenObject?.(item.otherObjectId, item.otherObjectName, openType); }} style={{
          display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'transparent', cursor: 'pointer',
          padding: 0, fontFamily: 'inherit', fontSize: 13.5, fontWeight: 600, color: t.accent, maxWidth: '100%',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          <span style={{ width: 22, height: 22, borderRadius: 4, flexShrink: 0, background: `${group.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderIconByName(group.icon, 13, group.color)}</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.otherObjectName}</span>
        </button>
      </div>
      {/* Body — the first rows are always shown; the rest reveal with an eased
          height animation (grid-template-rows 0fr→1fr, same EASE as the home
          pane), so expanding/collapsing never hard-cuts. */}
      <div style={{ padding: '10px 14px' }}>
        {columns.length === 0 ? (
          <div style={{ fontSize: 12.5, color: t.textFaint }}>No properties</div>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>{head.map(row)}</div>
            {rest.length > 0 && (
              <div style={{ display: 'grid', gridTemplateRows: expanded ? '1fr' : '0fr', transition: `grid-template-rows 0.3s ${EASE}` }}>
                <div style={{ overflow: 'hidden', minHeight: 0 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7, paddingTop: 7 }}>{rest.map(row)}</div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {/* Hover-revealed Expand / Collapse bar — slides in/out with the same
          easing instead of popping; kept short vertically. */}
      {expandable && (
        <div style={{ display: 'grid', gridTemplateRows: hovered ? '1fr' : '0fr', opacity: hovered ? 1 : 0, transition: `grid-template-rows 0.22s ${EASE}, opacity 0.22s ${EASE}` }}>
          <div style={{ overflow: 'hidden', minHeight: 0 }}>
            <div style={{ borderTop: `1px solid ${t.borderSoft}`, padding: '4px 0', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: 11.5, fontWeight: 500, color: t.accent, background: t.hover }}>
              {expanded ? 'Collapse' : 'Expand'}
              <ChevronDown size={12} style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: `transform 0.22s ${EASE}` }} />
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

function Card({ t, icon, title, right, bodyStyle, children }: { t: Tokens; icon: string; title: string; right?: React.ReactNode; bodyStyle?: React.CSSProperties; children: React.ReactNode }) {
  return (
    <div style={{ borderRadius: 8, border: `1px solid ${t.border}`, background: t.surface, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '13px 18px', borderBottom: `1px solid ${t.borderSoft}` }}>
        {renderIconByName(icon, 15, t.textMuted)}
        <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: t.text }}>{title}</span>
        {right}
      </div>
      <div style={{ padding: '14px 18px', ...bodyStyle }}>{children}</div>
    </div>
  );
}

function Th({ t, children, width }: { t: Tokens; children: React.ReactNode; width?: number }) {
  return (
    <th style={{
      textAlign: 'left', padding: '0 10px 8px', fontSize: 10.5, fontWeight: 600, letterSpacing: '0.04em',
      textTransform: 'uppercase', color: t.textFaint, whiteSpace: 'nowrap',
      ...(width ? { width, minWidth: width, maxWidth: width, overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
    }}>{children}</th>
  );
}

function PagerBtn({ t, disabled, onClick, children }: { t: Tokens; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 5,
      border: 'none', background: 'transparent', cursor: disabled ? 'default' : 'pointer',
      color: disabled ? t.textFaint : t.textMuted, opacity: disabled ? 0.45 : 1,
    }}
      onMouseEnter={e => { if (!disabled) e.currentTarget.style.background = t.hover; }}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
      {children}
    </button>
  );
}

function HBtn({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return (
    <button style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, borderRadius: 5,
      border: 'none', background: 'transparent', cursor: 'pointer', color: t.textMuted, flexShrink: 0,
    }}
      onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
      {children}
    </button>
  );
}

function ToggleBtn({ t, active, onClick, children }: { t: Tokens; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 26, borderRadius: 4,
      border: 'none', cursor: 'pointer', background: active ? t.accentBg : 'transparent', color: active ? t.accent : t.textFaint,
    }}>{children}</button>
  );
}

function SkeletonGrid({ t }: { t: Tokens }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 44, rowGap: 0, padding: '14px 18px' }}>
      {Array.from({ length: 10 }).map((_, i) => (
        <div key={i} style={{ height: 16, margin: '9px 0', borderRadius: 4, background: t.hoverSoft }} />
      ))}
    </div>
  );
}

function prettify(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function cellStr(v: any): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
