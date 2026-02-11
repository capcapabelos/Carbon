// components/dashboard/map/Datamap.tsx
// Nerve Center — Main Dashboard Shell
// v2.0: Real-time streaming integrated (Step 8)
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import styles from './Datamap.module.css';
import { useRealtimeIntegration } from '@/hooks/useRealtimeIntegration';
import { RealtimeToasts, ConnectionIndicator } from './RealtimeOverlay';

// Dynamic import — ViewportSwitch handles 2D graph + 3D globe + hybrid
const ViewportSwitch = dynamic(() => import('./graph/three/ViewportSwitch'), { ssr: false });
const TimelineTray = dynamic(() => import('./timeline/TimelineTray'), { ssr: false });
const ActivityFeed = dynamic(() => import('./activity/ActivityFeed'), { ssr: false });

// ============================================================================
// TYPES — mirrors graph/route.ts v2.0 response
// ============================================================================

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  source_name: string | null;
  target_name: string | null;
}

interface GraphPattern {
  id: string;
  pattern_type: string;
  title: string;
  description: string;
  confidence: number;
  priority: number;
  status: string;
  created_at: string;
}

interface ProposedAction {
  id: string;
  action: string;
  rationale: string;
  execution_type: string;
  execution_details: Record<string, any>;
  priority: string;
  impact: string;
  status: string;
  created_at: string;
}

interface OntologyType {
  id: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

interface OntologyLinkType {
  id: string;
  display_name: string;
  source_type_id: string;
  target_type_id: string;
  cardinality: string;
  inverse_name: string;
  instance_count: number;
}

interface OntologyProposal {
  id: string;
  proposal_type: string;
  target_type_id: string;
  confidence: number;
  impact: string;
  proposed_changes: Record<string, any>;
  evidence: Record<string, any>;
  created_at: string;
}

interface GraphData {
  objects: GraphObject[];
  links: GraphLink[];
  patterns: GraphPattern[];
  actions: ProposedAction[];
  ontology: {
    types: OntologyType[];
    link_types: OntologyLinkType[];
    interfaces: any[];
    proposals: OntologyProposal[];
  } | null;
  health: {
    total_objects: number;
    total_links: number;
    total_patterns: number;
    pending_actions: number;
    untyped_objects: number;
    type_distribution: Record<string, number>;
    pending_ontology_proposals: number;
  };
}

type LeftPanel = 'none' | 'explorer' | 'ontology';
type RightPanel = 'none' | 'inspector' | 'proposals';
type BottomPanel = 'none' | 'timeline' | 'activity';

// ============================================================================
// PROPS
// ============================================================================

interface DataMapProps {
  darkMode: boolean;
  userId: string;
}

// ============================================================================
// TYPE VISUAL DEFAULTS
// ============================================================================

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
};

const TYPE_ICONS: Record<string, string> = {
  person: '⬡', company: '⬢', product: '◈', transaction: '◇',
  document: '▣', event: '◉', location: '◎', supplier: '⬟', employee: '⬡',
};

function typeColor(typeId: string, ontologyTypes?: OntologyType[]): string {
  const ot = ontologyTypes?.find(t => t.id === typeId);
  return ot?.color || TYPE_COLORS[typeId] || '#607D8B';
}

function typeIcon(typeId: string, ontologyTypes?: OntologyType[]): string {
  const ot = ontologyTypes?.find(t => t.id === typeId);
  return ot?.icon || TYPE_ICONS[typeId] || '◇';
}

function typeName(typeId: string, ontologyTypes?: OntologyType[]): string {
  const ot = ontologyTypes?.find(t => t.id === typeId);
  return ot?.display_name || typeId || 'untyped';
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function DataMap({ darkMode, userId }: DataMapProps) {

  // ── Data ──
  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  // ── UI state ──
  const [left, setLeft] = useState<LeftPanel>('explorer');
  const [right, setRight] = useState<RightPanel>('none');
  const [bottom, setBottom] = useState<BottomPanel>('none');
  const [selected, setSelected] = useState<GraphObject | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const refreshRef = useRef<NodeJS.Timeout | null>(null);

  // ── Fetch ──
  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/data-map/graph?ontology=true', {
        headers: { 'X-User-Id': userId },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed');
      setData(json.data);
      setError(null);
      setLastSync(new Date());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchData();
    refreshRef.current = setInterval(fetchData, 60_000);
    return () => { if (refreshRef.current) clearInterval(refreshRef.current); };
  }, [fetchData]);

  // ── Real-time stream integration ──
  const realtime = useRealtimeIntegration({
    enabled: !loading && !error,
    userId,
    onRequestRefetch: fetchData,
    refetchDebounceMs: 3_000,
  });

  // ── Handlers ──
  const selectObject = useCallback((obj: GraphObject) => {
    setSelected(obj);
    setRight('inspector');
  }, []);

  const deselectObject = useCallback(() => {
    setSelected(null);
    if (right === 'inspector') setRight('none');
  }, [right]);

  const toggleLeft = (p: LeftPanel) => setLeft(v => v === p ? 'none' : p);
  const toggleRight = (p: RightPanel) => setRight(v => v === p ? 'none' : p);
  const toggleBottom = (p: BottomPanel) => setBottom(v => v === p ? 'none' : p);

  // ── Derived ──
  const otypes = data?.ontology?.types || [];
  const health = data?.health || {
    total_objects: 0, total_links: 0, total_patterns: 0,
    pending_actions: 0, untyped_objects: 0, type_distribution: {},
    pending_ontology_proposals: 0,
  };

  const filtered = (data?.objects || []).filter(o => {
    if (typeFilter && o.type_id !== typeFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return o.name.toLowerCase().includes(q)
        || o.type_id?.toLowerCase().includes(q)
        || o.description?.toLowerCase().includes(q)
        || Object.values(o.properties || {}).some(v => String(v).toLowerCase().includes(q));
    }
    return true;
  });

  const pendingTotal = health.pending_actions + (data?.ontology?.proposals?.length || 0);
  const criticalPatterns = (data?.patterns || []).filter(p => p.priority <= 1).length;

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={`${styles.root} ${darkMode ? styles.dark : styles.light}`}>

      {/* ═══════════ REAL-TIME TOASTS ═══════════ */}
      <RealtimeToasts toasts={realtime.toasts} onDismiss={realtime.dismissToast} />

      {/* ═══════════ TOP BAR ═══════════ */}
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <span className={styles.logo}>◆</span>
          <span className={styles.title}>NERVE CENTER</span>
          <span className={styles.version}>v5</span>
        </div>

        <nav className={styles.vitals}>
          <Vital label="Entities" value={health.total_objects} />
          <VitalSep />
          <Vital label="Links" value={health.total_links} />
          <VitalSep />
          <Vital label="Patterns" value={health.total_patterns} warn={criticalPatterns > 0} pulse={!!realtime.healthPulse && Date.now() - realtime.healthPulse.timestamp < 5000} />
          <VitalSep />
          <Vital label="Actions" value={health.pending_actions} warn={health.pending_actions > 0} />
          <VitalSep />
          <Vital label="Proposals" value={data?.ontology?.proposals?.length || 0} warn={pendingTotal > 0} />
        </nav>

        <div className={styles.topRight}>
          <div className={styles.searchWrap}>
            <svg className={styles.searchSvg} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
            <input
              className={styles.searchInput}
              placeholder="Search entities…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              spellCheck={false}
            />
            {search && <button className={styles.searchClear} onClick={() => setSearch('')}>×</button>}
          </div>
          <button className={styles.iconBtn} onClick={fetchData} title="Refresh">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 4v6h6"/><path d="M23 20v-6h-6"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4-4.64 4.36A9 9 0 0 1 3.51 15"/></svg>
          </button>
          <ConnectionIndicator
            status={realtime.connectionStatus}
            eventCount={realtime.eventCount}
            syncStatus={realtime.syncStatus}
            signalsProcessed={realtime.signalsProcessed}
            onReconnect={realtime.reconnect}
          />
          {lastSync && <span className={styles.syncTime}>{lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>
      </header>

      {/* ═══════════ BODY ═══════════ */}
      <div className={styles.body}>

        {/* ─── LEFT RAIL ─── */}
        <div className={styles.leftRail}>
          <button className={`${styles.railBtn} ${left === 'explorer' ? styles.railActive : ''}`} onClick={() => toggleLeft('explorer')} title="Explorer">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
          </button>
          <button className={`${styles.railBtn} ${left === 'ontology' ? styles.railActive : ''}`} onClick={() => toggleLeft('ontology')} title="Ontology">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          </button>
        </div>

        {/* ─── LEFT PANEL ─── */}
        <aside className={`${styles.sidePanel} ${styles.leftPanel} ${left !== 'none' ? styles.panelVisible : ''}`}>
          {left === 'explorer' && (
            <ExplorerPanel
              objects={filtered}
              typeDistribution={health.type_distribution}
              otypes={otypes}
              typeFilter={typeFilter}
              onTypeFilter={setTypeFilter}
              onSelect={selectObject}
              selectedId={selected?.id || null}
            />
          )}
          {left === 'ontology' && (
            <OntologyPanel
              types={otypes}
              linkTypes={data?.ontology?.link_types || []}
              interfaces={data?.ontology?.interfaces || []}
            />
          )}
        </aside>

        {/* ─── CANVAS ─── */}
        <main className={styles.canvas} ref={canvasRef}>
          {loading ? (
            <div className={styles.centerState}>
              <div className={styles.spinner}><div/><div/><div/></div>
              <p className={styles.stateTitle}>Initializing Nerve Center</p>
              <p className={styles.stateSub}>Loading knowledge graph…</p>
            </div>
          ) : error ? (
            <div className={styles.centerState}>
              <span className={styles.stateIcon}>⚠</span>
              <p className={styles.stateTitle}>{error}</p>
              <button className={styles.retryBtn} onClick={fetchData}>Retry</button>
            </div>
          ) : data && data.objects.length === 0 ? (
            <div className={styles.centerState}>
              <span className={styles.stateIcon}>◇</span>
              <p className={styles.stateTitle}>No entities yet</p>
              <p className={styles.stateSub}>Connect data sources to start building your knowledge graph.</p>
            </div>
          ) : data ? (
            /* ═══ VIEWPORT SWITCH — auto 2D/3D/hybrid ═══ */
            <ViewportSwitch
              objects={data.objects}
              links={data.links}
              ontologyTypes={otypes}
              darkMode={darkMode}
              selectedObjectId={selected?.id || null}
              searchQuery={search}
              typeFilter={typeFilter}
              onSelectObject={selectObject}
              onDeselectObject={deselectObject}
              positionFrames={realtime.positionFrames}
            />
          ) : null}
        </main>

        {/* ─── RIGHT PANEL ─── */}
        <aside className={`${styles.sidePanel} ${styles.rightPanel} ${right !== 'none' ? styles.panelVisible : ''}`}>
          {right === 'inspector' && (
            <InspectorPanel
              object={selected}
              links={data?.links || []}
              otypes={otypes}
              onClose={deselectObject}
              onNavigate={(id) => {
                const obj = data?.objects.find(o => o.id === id);
                if (obj) selectObject(obj);
              }}
            />
          )}
          {right === 'proposals' && (
            <ProposalsPanel
              actions={data?.actions || []}
              proposals={data?.ontology?.proposals || []}
              patterns={data?.patterns || []}
              userId={userId}
              onRefresh={fetchData}
            />
          )}
        </aside>

        {/* ─── RIGHT RAIL ─── */}
        <div className={styles.rightRail}>
          <button className={`${styles.railBtn} ${right === 'inspector' ? styles.railActive : ''}`} onClick={() => toggleRight('inspector')} title="Inspector">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </button>
          <button className={`${styles.railBtn} ${right === 'proposals' ? styles.railActive : ''}`} onClick={() => toggleRight('proposals')} title="Proposals">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            {pendingTotal > 0 && <span className={styles.railBadge}>{pendingTotal}</span>}
          </button>
        </div>
      </div>

      {/* ═══════════ BOTTOM BAR ═══════════ */}
      <footer className={styles.bottomBar}>
        <div className={styles.bottomTabs}>
          <button className={`${styles.bTab} ${bottom === 'timeline' ? styles.bTabActive : ''}`} onClick={() => toggleBottom('timeline')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.bTabSvg}><line x1="2" y1="12" x2="22" y2="12"/><circle cx="7" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="17" cy="12" r="2"/></svg>
            Timeline
          </button>
          <button className={`${styles.bTab} ${bottom === 'activity' ? styles.bTabActive : ''}`} onClick={() => toggleBottom('activity')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.bTabSvg}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            Activity
          </button>
        </div>

        <div className={`${styles.bottomTray} ${bottom !== 'none' ? styles.trayOpen : ''}`}>
          {bottom === 'timeline' && (
            <TimelineTray
              objects={data?.objects || []}
              patterns={data?.patterns || []}
              actions={data?.actions || []}
              typeColorFn={(t: string) => typeColor(t, otypes)}
              typeIconFn={(t: string) => typeIcon(t, otypes)}
              typeNameFn={(t: string) => typeName(t, otypes)}
              selectedObjectId={selected?.id || null}
              onSelectObject={(id: string) => {
                const obj = (data?.objects || []).find(o => o.id === id);
                if (obj) selectObject(obj);
              }}
              darkMode={darkMode}
            />
          )}
          {bottom === 'activity' && (
            <ActivityFeed
              objects={data?.objects || []}
              patterns={data?.patterns || []}
              actions={data?.actions || []}
              proposals={data?.ontology?.proposals || []}
              typeColorFn={(t: string) => typeColor(t, otypes)}
              typeNameFn={(t: string) => typeName(t, otypes)}
              selectedObjectId={selected?.id || null}
              onSelectObject={(id: string) => {
                const obj = (data?.objects || []).find(o => o.id === id);
                if (obj) selectObject(obj);
              }}
              darkMode={darkMode}
            />
          )}
        </div>

        <div className={styles.statusRow}>
          <div className={styles.statusLeft}>
            <span className={`${styles.statusDot} ${
              realtime.connectionStatus === 'connected'
                ? (realtime.syncStatus.state === 'processing' ? styles.statusProc : styles.statusOk)
                : realtime.connectionStatus === 'error' || realtime.connectionStatus === 'disconnected'
                  ? styles.statusErr
                  : styles.statusWarn
            }`} />
            <span>{
              realtime.connectionStatus === 'connected'
                ? (realtime.syncStatus.state === 'processing'
                    ? `Processing${realtime.syncStatus.signal_count ? ` ${realtime.syncStatus.signal_count} signals` : '…'}`
                    : 'Live')
                : realtime.connectionStatus === 'error' || realtime.connectionStatus === 'disconnected'
                  ? 'Offline'
                  : loading ? 'Loading…' : 'Connecting…'
            }</span>
            {realtime.eventCount > 0 && (
              <span className={styles.eventCounter}>{realtime.eventCount} events</span>
            )}
          </div>
          <div className={styles.statusRight}>
            {typeFilter && (
              <button className={styles.chip} onClick={() => setTypeFilter(null)}>
                {typeName(typeFilter, otypes)} ×
              </button>
            )}
            {search && <span className={styles.chip}>{filtered.length} results</span>}
          </div>
        </div>
      </footer>
    </div>
  );
}

// ============================================================================
// VITALS
// ============================================================================

function Vital({ label, value, warn, pulse }: { label: string; value: number; warn?: boolean; pulse?: boolean }) {
  return (
    <div className={`${styles.vital} ${warn ? styles.vitalWarn : ''} ${pulse ? styles.vitalPulse : ''}`}>
      <span className={styles.vitalVal}>{value.toLocaleString()}</span>
      <span className={styles.vitalLbl}>{label}</span>
    </div>
  );
}

function VitalSep() {
  return <span className={styles.vitalSep} />;
}

// ============================================================================
// LEFT: Explorer
// ============================================================================

function ExplorerPanel({ objects, typeDistribution, otypes, typeFilter, onTypeFilter, onSelect, selectedId }: {
  objects: GraphObject[];
  typeDistribution: Record<string, number>;
  otypes: OntologyType[];
  typeFilter: string | null;
  onTypeFilter: (t: string | null) => void;
  onSelect: (o: GraphObject) => void;
  selectedId: string | null;
}) {
  return (
    <div className={styles.panelInner}>
      <h3 className={styles.panelHead}>Explorer</h3>

      <div className={styles.typeChips}>
        <button className={`${styles.tChip} ${!typeFilter ? styles.tChipOn : ''}`} onClick={() => onTypeFilter(null)}>
          All ({objects.length})
        </button>
        {Object.entries(typeDistribution).sort(([,a],[,b]) => b - a).map(([tid, count]) => (
          <button
            key={tid}
            className={`${styles.tChip} ${typeFilter === tid ? styles.tChipOn : ''}`}
            onClick={() => onTypeFilter(typeFilter === tid ? null : tid)}
            style={{ '--tc': typeColor(tid, otypes) } as React.CSSProperties}
          >
            <span className={styles.tChipDot} />
            {typeName(tid, otypes)} ({count})
          </button>
        ))}
      </div>

      <div className={styles.objList}>
        {objects.slice(0, 120).map(o => (
          <button key={o.id} className={`${styles.objRow} ${selectedId === o.id ? styles.objRowSel : ''}`} onClick={() => onSelect(o)}>
            <span className={styles.objDot} style={{ background: typeColor(o.type_id, otypes) }} />
            <div className={styles.objInfo}>
              <span className={styles.objName}>{o.name}</span>
              <span className={styles.objMeta}>{typeName(o.type_id, otypes)}</span>
            </div>
            <span className={styles.objConf}>{Math.round(o.confidence * 100)}%</span>
          </button>
        ))}
        {objects.length > 120 && <p className={styles.listMore}>+{objects.length - 120} more</p>}
        {objects.length === 0 && <p className={styles.listEmpty}>No matching entities</p>}
      </div>
    </div>
  );
}

// ============================================================================
// LEFT: Ontology
// ============================================================================

function OntologyPanel({ types, linkTypes, interfaces }: {
  types: OntologyType[];
  linkTypes: OntologyLinkType[];
  interfaces: any[];
}) {
  return (
    <div className={styles.panelInner}>
      <h3 className={styles.panelHead}>Ontology</h3>

      <section className={styles.ontSec}>
        <h4 className={styles.ontSecTitle}>Types <span className={styles.ontCount}>{types.length}</span></h4>
        {types.map(t => (
          <div key={t.id} className={styles.ontRow}>
            <span className={styles.ontDot} style={{ background: t.color || typeColor(t.id) }} />
            <div className={styles.ontInfo}>
              <span className={styles.ontName}>
                {t.display_name}
                {t.is_system && <span className={styles.sysBadge}>SYS</span>}
              </span>
              <span className={styles.ontMeta}>{t.instance_count} instances · {t.expected_properties?.length || 0} props</span>
            </div>
          </div>
        ))}
      </section>

      {linkTypes.length > 0 && (
        <section className={styles.ontSec}>
          <h4 className={styles.ontSecTitle}>Link Types <span className={styles.ontCount}>{linkTypes.length}</span></h4>
          {linkTypes.map(lt => (
            <div key={lt.id} className={styles.ontLinkRow}>
              <span className={styles.ontLinkLabel}>{lt.display_name}</span>
              <span className={styles.ontLinkFlow}>{lt.source_type_id} → {lt.target_type_id}</span>
            </div>
          ))}
        </section>
      )}

      {interfaces.length > 0 && (
        <section className={styles.ontSec}>
          <h4 className={styles.ontSecTitle}>Interfaces <span className={styles.ontCount}>{interfaces.length}</span></h4>
          {interfaces.map((i: any) => (
            <div key={i.id} className={styles.ontRow}>
              <div className={styles.ontInfo}>
                <span className={styles.ontName}>{i.display_name}</span>
                <span className={styles.ontMeta}>{i.required_properties?.map((p: any) => p.name).join(', ')}</span>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ============================================================================
// RIGHT: Inspector
// ============================================================================

function InspectorPanel({ object, links, otypes, onClose, onNavigate }: {
  object: GraphObject | null;
  links: GraphLink[];
  otypes: OntologyType[];
  onClose: () => void;
  onNavigate: (id: string) => void;
}) {
  if (!object) return (
    <div className={styles.panelInner}>
      <div className={styles.emptyInspector}>
        <span className={styles.emptyGlyph}>⬡</span>
        <p>Select an entity to inspect</p>
      </div>
    </div>
  );

  const conns = links.filter(l => l.source_object_id === object.id || l.target_object_id === object.id);
  const propEntries = Object.entries(object.properties || {});

  return (
    <div className={styles.panelInner}>
      <div className={styles.inspHead}>
        <span className={styles.inspBadge} style={{ background: typeColor(object.type_id, otypes) }}>
          {typeIcon(object.type_id, otypes)}
        </span>
        <div className={styles.inspHeadInfo}>
          <h3 className={styles.inspName}>{object.name}</h3>
          <span className={styles.inspType}>{typeName(object.type_id, otypes)}</span>
        </div>
        <button className={styles.inspClose} onClick={onClose}>×</button>
      </div>

      {object.description && <p className={styles.inspDesc}>{object.description}</p>}

      <section className={styles.inspSec}>
        <h4 className={styles.inspSecTitle}>Properties</h4>
        {propEntries.length > 0 ? (
          <div className={styles.propGrid}>
            {propEntries.map(([k, v]) => (
              <div key={k} className={styles.propRow}>
                <span className={styles.propK}>{k}</span>
                <span className={styles.propV}>{String(v)}</span>
              </div>
            ))}
          </div>
        ) : <p className={styles.muted}>No properties</p>}
      </section>

      {object.tags?.length > 0 && (
        <section className={styles.inspSec}>
          <h4 className={styles.inspSecTitle}>Tags</h4>
          <div className={styles.tagRow}>
            {object.tags.map((t, i) => <span key={i} className={styles.tag}>{t.tag}</span>)}
          </div>
        </section>
      )}

      <section className={styles.inspSec}>
        <h4 className={styles.inspSecTitle}>Connections ({conns.length})</h4>
        {conns.length > 0 ? (
          <div className={styles.connList}>
            {conns.map(l => {
              const out = l.source_object_id === object.id;
              const otherId = out ? l.target_object_id : l.source_object_id;
              const otherName = out ? l.target_name : l.source_name;
              return (
                <button key={l.id} className={styles.connRow} onClick={() => onNavigate(otherId)}>
                  <span className={styles.connDir}>{out ? '→' : '←'}</span>
                  <span className={styles.connName}>{otherName || otherId.slice(0, 8)}</span>
                  <span className={styles.connRel}>{l.relationship}</span>
                </button>
              );
            })}
          </div>
        ) : <p className={styles.muted}>No connections</p>}
      </section>

      <section className={styles.inspSec}>
        <h4 className={styles.inspSecTitle}>Meta</h4>
        <div className={styles.propGrid}>
          <div className={styles.propRow}><span className={styles.propK}>Confidence</span><span className={styles.propV}>{Math.round(object.confidence * 100)}%</span></div>
          <div className={styles.propRow}><span className={styles.propK}>Sources</span><span className={styles.propV}>{object.source_count}</span></div>
          <div className={styles.propRow}><span className={styles.propK}>Created</span><span className={styles.propV}>{new Date(object.created_at).toLocaleDateString()}</span></div>
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// RIGHT: Proposals
// ============================================================================

function ProposalsPanel({ actions, proposals, patterns, userId, onRefresh }: {
  actions: ProposedAction[];
  proposals: OntologyProposal[];
  patterns: GraphPattern[];
  userId: string;
  onRefresh: () => void;
}) {
  const handleProposal = async (id: string, action: 'approve_proposal' | 'reject_proposal') => {
    try {
      await fetch('/api/data-map/ontology', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ action, proposal_id: id }),
      });
      onRefresh();
    } catch {}
  };

  const criticals = patterns.filter(p => p.priority <= 2);
  const empty = actions.length === 0 && proposals.length === 0 && criticals.length === 0;

  return (
    <div className={styles.panelInner}>
      <h3 className={styles.panelHead}>Proposals</h3>

      {proposals.length > 0 && (
        <section className={styles.propSection}>
          <h4 className={styles.propSecTitle}>Ontology <span className={styles.propSecCount}>{proposals.length}</span></h4>
          {proposals.map(p => (
            <div key={p.id} className={styles.proposalCard}>
              <div className={styles.proposalTop}>
                <span className={`${styles.impactBadge} ${styles['impact_' + p.impact]}`}>{p.impact}</span>
                <span className={styles.proposalType}>{p.proposal_type.replace(/_/g, ' ')}</span>
                <span className={styles.proposalConf}>{Math.round(p.confidence * 100)}%</span>
              </div>
              <p className={styles.proposalName}>{p.proposed_changes?.display_name || p.target_type_id}</p>
              <div className={styles.proposalBtns}>
                <button className={styles.btnApprove} onClick={() => handleProposal(p.id, 'approve_proposal')}>✓ Approve</button>
                <button className={styles.btnReject} onClick={() => handleProposal(p.id, 'reject_proposal')}>× Reject</button>
              </div>
            </div>
          ))}
        </section>
      )}

      {actions.length > 0 && (
        <section className={styles.propSection}>
          <h4 className={styles.propSecTitle}>Actions <span className={styles.propSecCount}>{actions.length}</span></h4>
          {actions.map(a => (
            <div key={a.id} className={`${styles.actionCard} ${styles['pri_' + a.priority]}`}>
              <div className={styles.actionTop}>
                <span className={styles.actionPri}>{a.priority}</span>
                <span className={styles.actionExType}>{a.execution_type.replace(/_/g, ' ')}</span>
              </div>
              <p className={styles.actionText}>{a.action}</p>
              {a.rationale && <p className={styles.actionRat}>{a.rationale}</p>}
            </div>
          ))}
        </section>
      )}

      {criticals.length > 0 && (
        <section className={styles.propSection}>
          <h4 className={styles.propSecTitle}>Insights</h4>
          {criticals.map(p => (
            <div key={p.id} className={styles.insightCard}>
              <span className={styles.insightType}>{p.pattern_type.replace('inference:', '')}</span>
              <p className={styles.insightTitle}>{p.title}</p>
            </div>
          ))}
        </section>
      )}

      {empty && (
        <div className={styles.emptyProposals}>
          <p>No pending proposals</p>
          <p className={styles.muted}>The system will surface insights as it processes your data.</p>
        </div>
      )}
    </div>
  );
}