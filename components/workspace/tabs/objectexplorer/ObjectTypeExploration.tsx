// components/workspace/tabs/objectexplorer/ObjectTypeExploration.tsx
// ═══════════════════════════════════════════════════════════════════
// Object type exploration — the "Analyze {type}" view (Foundry-style).
//
// Explore mode = a chart-building canvas. Results mode = a flat table of
// objects. Right rail = a results list + linked object types.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import PlotShell from '@/components/workspace/tabs/studio/mlclassic/experiments/PlotShell';

// Lazy — MapLibre (~hundreds of KB) loads only when a geo chart is shown.
const GeoChart = dynamic(() => import('./GeoChart'), {
  ssr: false,
  loading: () => <div style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, color: '#8a94a0' }}>Loading map…</div>,
});
import {
  Search, ChevronDown, PlusCircle, Undo2, Redo2, RefreshCw, Share2, Eye,
  BarChart3, List, ArrowRight, SlidersHorizontal, Columns3,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getDataTypeMeta } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getCompatGroup } from '@/lib/types/base-types';
import { EASE, formatCount, useExplorerTokens, type Tokens } from './tokens';
import { buildPropertyChart, buildGroupedChart, prettyDateLabel, fmtNum, type PropertyChart, type Bar, type GroupedChart } from './aggregate';
import ObjectResultsTable from './ObjectResultsTable';
import SelectionPreview from './SelectionPreview';
import AddChartModal, { type TypeRef } from './AddChartModal';
import PropertyPicker, { type PropertyPickerHandle } from './PropertyPicker';
import ConfigureChartModal from './ConfigureChartModal';
import DarkTooltip from './DarkTooltip';
import { CARDINALITY_LABEL, cardinalityIconName, orientCardinality } from '@/lib/ontology/cardinality';
import { defaultChartConfig, sortApplies, COLOR_SCALES, DISPLAY_AS_LABEL, type ChartConfig, type ChartTypeId, type DisplayAs } from './chartTypes';
import { type ObjectType } from './ObjectDetail';
import { useObjectFavorites } from './objectFavorites';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';

const CTA_BLUE = '#2d72d2';
const SAMPLE_PAGE = 200;
const SAMPLE_MAX_PAGES = 5;

interface Prop {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role?: string | null;
  enabled?: boolean;
  sort_order?: number;
}

// A chart authored from the property picker — a property of the current type
// or of a linked type (whose sample is fetched lazily).
interface ChartSpec {
  id: string;
  typeId: string;
  typeName: string;
  typeIcon: string;
  typeColor: string;
  prop: Prop;
  config: ChartConfig;
}

// Serialize the persistable chart definitions (everything except the server
// id) so unsaved changes to widgets/config can be detected — drives the Save
// button's green (clean) vs blue (dirty) state.
function serializeCharts(cs: ChartSpec[]): string {
  return JSON.stringify(cs.map(c => ({ typeId: c.typeId, typeName: c.typeName, typeIcon: c.typeIcon, typeColor: c.typeColor, prop: c.prop, config: c.config })));
}

function namespaceTag(name: string): string | null {
  const m = name.match(/^\[([^\]]+)\]/);
  return m ? m[1] : null;
}

// ── Default chart map ─────────────────────────────────────────────────────
// On first open (nothing saved) Explore shows a ready-made map of charts: all
// properties if ≤5, otherwise a per-type-stable 5–9 of them, never more than 9.
function defaultChartCount(seed: string, available: number): number {
  if (available <= 5) return available;
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return Math.min(available, 5 + (h % 5)); // 5..9, capped at available
}

// The most elegant + accurate default chart for a property. A primary key is
// all-distinct, so a frequency chart is noise → show it as a single stat.
function defaultChartFor(prop: Prop): ChartConfig {
  const cfg = defaultChartConfig(prop.data_type);
  if (prop.role === 'primary' || prop.role === 'both') return { ...cfg, chartType: 'single_stat' };
  return cfg;
}

function buildDefaultCharts(
  props: Prop[], typeId: string, typeName: string, typeIcon: string, typeColor: string,
  idRef: React.MutableRefObject<number>,
): ChartSpec[] {
  return props.slice(0, defaultChartCount(typeId, props.length)).map(prop => ({
    id: `c${++idRef.current}`, typeId, typeName, typeIcon, typeColor, prop, config: defaultChartFor(prop),
  }));
}

// Card-level range filter — drops objects whose charted value falls outside the
// numeric [min,max] or date [start,end] window (only when a bound is set).
function rangeFilter(dataType: string, col: string, samples: any[], cfg: ChartConfig): any[] {
  const g = getCompatGroup(dataType);
  if (g === 'numeric' || g === 'decimal') {
    const { rangeMin: lo, rangeMax: hi } = cfg;
    if (lo == null && hi == null) return samples;
    return samples.filter(o => {
      const n = Number(o?.properties?.[col]);
      return Number.isFinite(n) && (lo == null || n >= lo) && (hi == null || n <= hi);
    });
  }
  if (g === 'date' || g === 'timestamp' || g === 'datetime') {
    const s = cfg.dateStart ? new Date(cfg.dateStart).getTime() : null;
    const e = cfg.dateEnd ? new Date(cfg.dateEnd).getTime() : null;
    if (s == null && e == null) return samples;
    return samples.filter(o => {
      const t = new Date(o?.properties?.[col]).getTime();
      return !isNaN(t) && (s == null || t >= s) && (e == null || t <= e);
    });
  }
  return samples;
}

interface Props {
  darkMode: boolean;
  objectTypeId: string;
  name: string;
  icon: string;
  color: string;
  onOpenObject: (id: string, name: string, siblings?: { id: string; name: string }[], index?: number, total?: number) => void;
  // Cross-type opener (for the Selection Preview's "Open in tab" + linked objects).
  onOpenTyped: (id: string, name: string, type: ObjectType) => void;
  // Navigate the Explore view to a different object type (linked-objects rows).
  onOpenType: (type: { id: string; name: string; icon: string; color: string }) => void;
}

// ============================================================================
// DATA
// ============================================================================

function useExploration(objectTypeId: string) {
  const [props, setProps] = useState<Prop[]>([]);
  const [links, setLinks] = useState<any[]>([]);
  const [objects, setObjects] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [approximate, setApproximate] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    setLoading(true); setProps([]); setLinks([]); setObjects([]); setTotal(0); setApproximate(false);

    (async () => {
      const meta = await fetch(`/api/model?objectTypeId=${objectTypeId}`, { signal: ac.signal })
        .then(r => r.ok ? r.json() : null).catch(() => null);
      if (!alive) return;
      const allProps: Prop[] = (meta?.properties || []).filter((p: any) => p.enabled !== false);
      allProps.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      setProps(allProps);
      setLinks(meta?.links || []);

      const first = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&page=1&limit=${SAMPLE_PAGE}`, { signal: ac.signal })
        .then(r => r.ok ? r.json() : null).catch(() => null);
      if (!alive) return;
      const tot = first?.total ?? (first?.objects?.length ?? 0);
      let objs: any[] = first?.objects || [];
      const pages = Math.ceil(Math.min(tot, SAMPLE_PAGE * SAMPLE_MAX_PAGES) / SAMPLE_PAGE);
      if (pages > 1) {
        const rest = await Promise.all(
          Array.from({ length: pages - 1 }, (_, i) => i + 2).map(p =>
            fetch(`/api/model/objects?objectTypeId=${objectTypeId}&page=${p}&limit=${SAMPLE_PAGE}`, { signal: ac.signal })
              .then(r => r.ok ? r.json() : null).catch(() => null)),
        );
        if (!alive) return;
        for (const r of rest) if (r?.objects) objs = objs.concat(r.objects);
      }
      setObjects(objs);
      setTotal(tot);
      setApproximate(tot > objs.length);
      setLoading(false);
    })();

    return () => { alive = false; ac.abort(); };
  }, [objectTypeId]);

  return { props, links, objects, total, approximate, loading };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ObjectTypeExploration({ darkMode, objectTypeId, name, icon, color, onOpenObject, onOpenTyped, onOpenType }: Props) {
  const t = useExplorerTokens(darkMode);
  const statusOf = useObjectTypeStatus();
  const { props, links, objects, total, approximate } = useExploration(objectTypeId);
  const [view, setView] = useState<'explore' | 'results'>('explore');
  const [addChartOpen, setAddChartOpen] = useState(false);
  // Inline property search in the header — opens the shared PropertyPicker as a
  // dropdown so any property (current or linked type) becomes a chart directly.
  const [propQuery, setPropQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<PropertyPickerHandle>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) setPickerOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [pickerOpen]);

  // Charts authored from the property picker. Linked-type samples are fetched
  // lazily and cached; the current type reuses the already-loaded sample.
  const [charts, setCharts] = useState<ChartSpec[]>([]);
  const [configuringId, setConfiguringId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedLoaded, setSavedLoaded] = useState(false);
  // Unsaved-changes tracking: the Save button is green while the layout matches
  // what's persisted/seeded and turns blue the moment a widget or its config
  // changes. Baseline is reset on load, default-seed, and successful save.
  const [baseline, setBaseline] = useState<string>('[]');
  const dirty = serializeCharts(charts) !== baseline;
  const chartIdRef = useRef(0);
  const defaultsRef = useRef(false);
  const [extraSamples, setExtraSamples] = useState<Record<string, any[]>>({});
  const fetchedRef = useRef<Set<string>>(new Set());

  // Rehydrate the saved chart layout for this object type (one-time on open).
  useEffect(() => {
    let alive = true;
    fetch(`/api/object-explorer-charts?objectTypeId=${objectTypeId}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => {
        if (!alive) return;
        if (j?.charts?.length) {
          chartIdRef.current = Math.max(chartIdRef.current, j.charts.length);
          const loaded = j.charts.map((row: any) => ({ id: row.id, ...row.chart }));
          // Don't clobber charts the user already added while this was in flight.
          setCharts(prev => (prev.length ? prev : loaded));
          setBaseline(serializeCharts(loaded));
        }
        setSavedLoaded(true);
      });
    return () => { alive = false; };
  }, [objectTypeId]);

  // Seed a default chart map the first time a type is opened with nothing saved
  // — so Explore is never empty. A handful of the type's properties, each with
  // its most elegant default chart (chartTypes engine), capped at 9.
  useEffect(() => {
    if (!savedLoaded || defaultsRef.current || props.length === 0) return;
    defaultsRef.current = true;
    if (charts.length > 0) return; // saved layout already present
    const defaults = buildDefaultCharts(props, objectTypeId, name, icon, color, chartIdRef);
    setCharts(defaults);
    setBaseline(serializeCharts(defaults));
  }, [savedLoaded, props, charts.length, objectTypeId, name, icon, color]);

  const saveCharts = async () => {
    setSaveState('saving');
    try {
      const payload = {
        objectTypeId,
        charts: charts.map(c => ({
          chart: { typeId: c.typeId, typeName: c.typeName, typeIcon: c.typeIcon, typeColor: c.typeColor, prop: c.prop, config: c.config },
        })),
      };
      const r = await fetch('/api/object-explorer-charts', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error(await r.text());
      const j = await r.json();
      const saved = j?.charts ? j.charts.map((row: any) => ({ id: row.id, ...row.chart })) : charts;
      setCharts(saved);
      setBaseline(serializeCharts(saved));
      setSaveState('saved');
      setTimeout(() => setSaveState(s => (s === 'saved' ? 'idle' : s)), 2000);
    } catch {
      setSaveState('error');
      setTimeout(() => setSaveState(s => (s === 'error' ? 'idle' : s)), 2800);
    }
  };

  useEffect(() => {
    for (const c of charts) {
      if (c.typeId === objectTypeId || fetchedRef.current.has(c.typeId)) continue;
      fetchedRef.current.add(c.typeId);
      fetch(`/api/model/objects?objectTypeId=${c.typeId}&page=1&limit=${SAMPLE_PAGE}`)
        .then(r => (r.ok ? r.json() : null)).catch(() => null)
        .then(j => { if (j) setExtraSamples(prev => ({ ...prev, [c.typeId]: j.objects || [] })); });
    }
  }, [charts, objectTypeId]);

  const samplesFor = (typeId: string) => (typeId === objectTypeId ? objects : (extraSamples[typeId] || []));

  const builtCharts = useMemo(() => charts.map(c => {
    const fromCurrent = c.typeId === objectTypeId;
    const raw = samplesFor(c.typeId);
    const approx = fromCurrent ? approximate : raw.length >= SAMPLE_PAGE;
    const col = c.prop.column_name;
    const samples = rangeFilter(c.prop.data_type, col, raw, c.config);
    const values = samples.map(o => o.properties?.[col]);
    const opts = { approximate: approx, interval: c.config.interval, binCount: c.config.binCount, bucket: c.config.bucket };
    const grouped = c.config.chartType === 'histogram' && c.config.yProperty
      ? buildGroupedChart(c.prop.data_type, values, samples.map(o => o.properties?.[c.config.yProperty!]), opts)
      : null;
    return {
      spec: c,
      values,
      samples,
      grouped,
      pending: !fromCurrent && !(c.typeId in extraSamples),
      chart: buildPropertyChart(c.prop.data_type, values, opts),
    };
  }), [charts, objects, extraSamples, approximate, objectTypeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addChart = (type: TypeRef, prop: Prop) => {
    setCharts(prev => [...prev, {
      id: `c${++chartIdRef.current}`, typeId: type.id, typeName: type.name,
      typeIcon: type.icon, typeColor: type.color, prop, config: defaultChartConfig(prop.data_type),
    }]);
    setAddChartOpen(false);
  };
  const removeChart = (id: string) => setCharts(prev => prev.filter(c => c.id !== id));
  const updateChart = (id: string, prop: Prop, config: ChartConfig) =>
    setCharts(prev => prev.map(c => (c.id === id ? { ...c, prop, config } : c)));
  const patchChartConfig = (id: string, patch: Partial<ChartConfig>) =>
    setCharts(prev => prev.map(c => (c.id === id ? { ...c, config: { ...c.config, ...patch } } : c)));
  const configuringSpec = charts.find(c => c.id === configuringId) || null;

  // Checked objects in Results → the Selection Preview pane. Mount-through-exit
  // animation identical to the home object-type pane: `paneObjs` holds the
  // content through the collapse; `paneOpen` drives the slide + opacity.
  const [selIds, setSelIds] = useState<Set<string>>(new Set());
  const [selObjs, setSelObjs] = useState<{ id: string; name: string }[]>([]);
  const [paneObjs, setPaneObjs] = useState<{ id: string; name: string }[]>([]);
  const [paneOpen, setPaneOpen] = useState(false);
  const clearSelection = () => { setSelIds(new Set()); setSelObjs([]); };
  useEffect(() => { clearSelection(); }, [objectTypeId]);

  useEffect(() => {
    if (selObjs.length > 0) {
      setPaneObjs(selObjs);
      // Double rAF: paint the collapsed (off-screen) state once before opening,
      // otherwise the entry transition is skipped.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setPaneOpen(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setPaneOpen(false);
    const tm = setTimeout(() => setPaneObjs([]), 300);
    return () => clearTimeout(tm);
  }, [selObjs]);

  return (
    <div style={{
      flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
      background: t.pageBg, color: t.text,
    }}>
      {/* ── Header ── */}
      <div style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14, padding: '10px 16px',
        borderBottom: `1px solid ${t.border}`, background: t.surface,
        position: 'relative', zIndex: 20,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexShrink: 0 }}>
          <span style={{
            width: 28, height: 28, borderRadius: 5, background: `${color}18`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>{renderIconByName(icon, 16, color)}</span>
          <span style={{ fontSize: 15, fontWeight: 650, letterSpacing: '-0.01em' }}>{name}</span>
          <ObjectTypeStatusIcon status={statusOf(objectTypeId)} size={14} />
        </div>
        <div ref={searchWrapRef} style={{ flex: 1, position: 'relative' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 9, height: 36, padding: '0 12px',
            borderRadius: 4, background: t.surfaceAlt,
            border: `1px solid ${pickerOpen ? t.accentSolid : t.border}`,
            transition: `border-color 0.12s ${EASE}`,
          }}>
            <Search size={15} style={{ color: t.textFaint, flexShrink: 0 }} />
            <input
              value={propQuery}
              onChange={e => { setPropQuery(e.target.value); setPickerOpen(true); }}
              onFocus={() => setPickerOpen(true)}
              onKeyDown={e => {
                if (e.key === 'Escape') { setPickerOpen(false); (e.target as HTMLInputElement).blur(); return; }
                if (!pickerOpen) setPickerOpen(true);
                pickerRef.current?.handleKeyDown(e);
              }}
              placeholder="Search properties to add a chart…"
              spellCheck={false}
              style={{
                flex: 1, background: 'transparent', border: 'none', outline: 'none',
                fontSize: 13, color: t.text, fontFamily: 'inherit',
              }} />
          </div>
          {pickerOpen && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 6, zIndex: 100,
              height: 380, display: 'flex', flexDirection: 'column',
              borderRadius: 6, overflow: 'hidden', background: t.surface, border: `1px solid ${t.border}`,
              boxShadow: darkMode ? '0 16px 40px rgba(0,0,0,0.5)' : '0 16px 40px rgba(17,20,24,0.18)',
            }}>
              <PropertyPicker
                ref={pickerRef}
                t={t} objectTypeId={objectTypeId} name={name} icon={icon} color={color} links={links}
                query={propQuery} seedProps={props}
                onSelect={(type, prop) => { addChart(type, prop); setPickerOpen(false); setPropQuery(''); }}
              />
            </div>
          )}
        </div>
        <HeaderAction t={t} icon={<Eye size={14} />} label="Automations" />
        <HeaderAction t={t} icon={<Share2 size={14} />} label="Share" />
        <button onClick={saveCharts} disabled={saveState === 'saving'} style={{
          display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 16px', borderRadius: 4,
          border: 'none', cursor: saveState === 'saving' ? 'default' : 'pointer',
          background: saveState === 'error' ? '#c23030' : dirty ? CTA_BLUE : '#15803d', color: '#fff',
          fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', opacity: saveState === 'saving' ? 0.8 : 1,
          transition: `background 0.2s ${EASE}`,
        }}>
          {!dirty && saveState !== 'error' && renderIconByName('tick', 13, '#fff')}
          {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : dirty ? 'Save' : 'Saved'}
        </button>
      </div>

      {/* ── Toolbar ── */}
      <div style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '7px 16px',
        borderBottom: `1px solid ${t.border}`, background: t.surface,
        position: 'relative', zIndex: 2,
      }}>
        <ToolBtn t={t}><Undo2 size={15} /></ToolBtn>
        <ToolBtn t={t}><Redo2 size={15} /></ToolBtn>
        <ToolChip t={t} icon={<Columns3 size={13} />} label="Custom layout" />
        <ToolChip t={t} icon={<SlidersHorizontal size={13} />} label="Compare" />

        <div style={{ flex: 1, display: 'flex', justifyContent: 'center', gap: 4 }}>
          <ViewTab t={t} active={view === 'explore'} onClick={() => setView('explore')} icon={<BarChart3 size={14} />} label="Explore" />
          <ViewTab t={t} active={view === 'results'} onClick={() => setView('results')} icon={<List size={14} />} label="Results" />
        </div>

        <span style={{
          fontSize: 12, fontWeight: 600, color: t.accent, padding: '4px 10px', borderRadius: 4,
          background: t.accentBg, border: `1px solid ${t.border}`,
        }}>{formatCount(total)} Results</span>
        <ToolChip t={t} label="Actions" />
        <ToolBtn t={t}><RefreshCw size={14} /></ToolBtn>
        <ToolChip t={t} label="Open in" />
      </div>

      {/* ── Body ── */}
      {view === 'explore' ? (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ maxWidth: 1320, margin: '0 auto', padding: '20px 28px', display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          {/* Collage */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 16, alignItems: 'stretch' }}>
              {builtCharts.map(({ spec, chart, values, samples, grouped, pending }) => (
                <ChartCard key={spec.id} t={t} darkMode={darkMode}
                  name={spec.prop.display_name || spec.prop.column_name}
                  parentTypeStatus={spec.typeId === objectTypeId ? statusOf(objectTypeId) : statusOf(spec.typeId)}
                  tag={namespaceTag(spec.typeName)}
                  labelColor={getDataTypeMeta(spec.prop.data_type).color || t.text}
                  dataType={spec.prop.data_type} config={spec.config} values={values}
                  samples={samples} grouped={grouped} xCol={spec.prop.column_name}
                  typeId={spec.typeId} typeName={spec.typeName}
                  yLabel={spec.config.yProperty ? (props.find(p => p.column_name === spec.config.yProperty)?.display_name || spec.config.yProperty) : ''}
                  chart={chart} pending={pending}
                  onConfigure={() => setConfiguringId(spec.id)}
                  onConfigChange={(patch) => patchChartConfig(spec.id, patch)}
                  onRemove={() => removeChart(spec.id)} />
              ))}
              <AddChartCard t={t} onClick={() => setAddChartOpen(true)}
                fullWidth={charts.reduce((n, c) => n + (c.config.chartType === 'point_map' || c.config.chartType === 'heatmap' ? 2 : 1), 0) % 2 === 0} />
            </div>
          </div>

          {/* Right rail */}
          <div style={{
            width: 300, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12,
          }}>
            <ResultsRail t={t} objectTypeId={objectTypeId} icon={icon} color={color} total={total} objects={objects}
              onOpenObject={onOpenObject} onViewAll={() => setView('results')} />
            <LinkedObjects t={t} objectTypeId={objectTypeId} links={links} onOpenType={onOpenType} />
          </div>
          </div>
        </div>
      ) : (
        // Results body: table on the left + Selection Preview pane on the right
        // (opens when objects are checked). The table lives in a bounded relative
        // region and fills it as an absolute layer so its wide content can NEVER
        // stretch the column (and thus never push the toolbar/switcher off-screen).
        <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
          <ObjectResultsTable t={t} objectTypeId={objectTypeId} icon={icon} color={color}
            props={props} total={total} selectable selectedIds={selIds}
            onSelectionChange={(ids, objs) => { setSelIds(ids); setSelObjs(objs.map(o => ({ id: o.id, name: o.name }))); }}
            onOpenObject={onOpenObject} />
          {paneObjs.length > 0 && (
            // Right-side overlay — slides in/out exactly like the home object-type
            // pane (translateX + opacity, mount-through-exit). Floats over the table.
            <div style={{
              position: 'absolute', top: 0, right: 0, bottom: 0, width: 780, maxWidth: '90%', zIndex: 5,
              transform: paneOpen ? 'translateX(0)' : 'translateX(100%)',
              opacity: paneOpen ? 1 : 0,
              transition: `transform 0.3s ${EASE}, opacity 0.24s ${EASE}`,
              pointerEvents: paneOpen ? 'auto' : 'none',
              boxShadow: darkMode ? '-10px 0 30px rgba(0,0,0,0.4)' : '-10px 0 30px rgba(17,20,24,0.1)',
            }}>
              <SelectionPreview t={t} objects={paneObjs} typeId={objectTypeId}
                typeName={name} typeIcon={icon} typeColor={color}
                onClose={clearSelection} onOpenTyped={onOpenTyped} />
            </div>
          )}
        </div>
      )}

      {addChartOpen && (
        <AddChartModal
          t={t} darkMode={darkMode}
          objectTypeId={objectTypeId} name={name} icon={icon} color={color} links={links}
          onClose={() => setAddChartOpen(false)}
          onSelectProperty={addChart}
        />
      )}

      {configuringSpec && (
        <ConfigureChartModal
          t={t} darkMode={darkMode}
          typeId={configuringSpec.typeId} typeName={configuringSpec.typeName}
          samples={samplesFor(configuringSpec.typeId)}
          prop={configuringSpec.prop} config={configuringSpec.config}
          onClose={() => setConfiguringId(null)}
          onChange={(prop, config) => updateChart(configuringSpec.id, prop, config)}
        />
      )}
    </div>
  );
}

// ============================================================================
// ADD CHART
// ============================================================================

function AddChartCard({ t, onClick, fullWidth }: { t: Tokens; onClick: () => void; fullWidth?: boolean }) {
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      gridColumn: fullWidth ? '1 / -1' : 'auto',
      // Stay compact at the top of its cell — don't balloon to match a tall
      // chart in the same row (the cards stretch; the placeholder doesn't).
      alignSelf: 'start',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, minHeight: 110,
      borderRadius: 4, border: `1px dashed ${h ? t.accent : t.border}`, cursor: 'pointer',
      background: h ? t.hoverSoft : t.segBg, color: h ? t.accent : t.textMuted,
      fontSize: 13.5, fontWeight: 500, fontFamily: 'inherit', transition: `all 0.15s ${EASE}`,
    }}>
      <PlusCircle size={18} />
      Add chart
    </button>
  );
}

// ============================================================================
// CHART CARD
// ============================================================================

function CardIconBtn({ t, title, icon, onClick }: {
  t: Tokens; title: string; icon: string; onClick: (e: React.MouseEvent) => void;
}) {
  const [h, setH] = useState(false);
  return (
    <button title={title} onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, flexShrink: 0,
      borderRadius: 4, border: 'none', background: h ? t.hover : 'transparent', cursor: 'pointer',
      padding: 0, transition: `background 0.12s ${EASE}`,
    }}>
      {renderIconByName(icon, 14, h ? t.text : t.textFaint)}
    </button>
  );
}

function ChartCard({ t, darkMode, name, parentTypeStatus, tag, labelColor, dataType, config, values, samples, grouped, xCol, typeId, typeName, yLabel, chart, pending, onConfigure, onConfigChange, onRemove }: {
  t: Tokens; darkMode: boolean; name: string; parentTypeStatus?: string | null; tag: string | null; labelColor: string;
  dataType: string; config: ChartConfig; values: any[]; samples: any[]; grouped: GroupedChart | null; xCol: string;
  typeId: string; typeName: string; yLabel: string;
  chart: PropertyChart; pending: boolean;
  onConfigure: () => void; onConfigChange: (patch: Partial<ChartConfig>) => void; onRemove: () => void;
}) {
  const [hover, setHover] = useState(false);
  const ct = config.chartType;

  const sortedBars = useMemo(() => {
    if (!sortApplies(ct, dataType)) return chart.bars;
    const dir = config.sortBy.direction === 'ASC' ? 1 : -1;
    const arr = [...chart.bars];
    if (config.sortBy.field === 'label') arr.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }) * dir);
    else arr.sort((a, b) => (a.count - b.count) * dir);
    return arr;
  }, [chart.bars, ct, dataType, config.sortBy]);

  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{
      // Only maps span the full row (they need the width); every other widget
      // stays in its half-column and just takes whatever height it needs.
      gridColumn: ct === 'point_map' || ct === 'heatmap' ? '1 / -1' : undefined,
      borderRadius: 4, border: `1px solid ${t.border}`, background: t.surface,
      overflow: 'hidden', display: 'flex', flexDirection: 'column',
    }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '13px 18px', borderBottom: `1px solid ${t.borderSoft}` }}>
        <span style={{
          fontSize: 14, fontWeight: 650, color: t.text, letterSpacing: '-0.01em',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{name}</span>
        <ObjectTypeStatusIcon status={parentTypeStatus} size={13} />
        {tag && (
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, padding: '2px 7px',
            borderRadius: 4, fontSize: 11.5, fontWeight: 500, background: 'rgba(200,133,44,0.14)', color: '#b06f1f',
          }}>
            {renderIconByName('book', 11, '#b06f1f')}{tag}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <div style={{
          display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0,
          opacity: hover ? 1 : 0, pointerEvents: hover ? 'auto' : 'none',
          transition: `opacity 0.12s ${EASE}`,
        }}>
          <CardIconBtn t={t} title="Configure chart" icon="cog" onClick={e => { e.stopPropagation(); onConfigure(); }} />
          <span style={{ width: 1, height: 15, background: t.borderSoft, margin: '0 3px', flexShrink: 0 }} />
          <CardIconBtn t={t} title="Remove chart" icon="cross" onClick={e => { e.stopPropagation(); onRemove(); }} />
        </div>
      </div>

      {/* Body */}
      <div style={{
        flex: 1, minHeight: 0,
        padding: ct === 'grid_plot' || ct === 'point_map' || ct === 'heatmap' ? 0 : '15px 18px 16px',
        // Center the visualization vertically so a card stretched to match a
        // taller neighbour sits balanced (no dead space at the bottom). The
        // full-bleed maps/grid fill edge-to-edge instead.
        ...(ct === 'grid_plot' || ct === 'point_map' || ct === 'heatmap'
          ? null
          : { display: 'flex', flexDirection: 'column' as const, justifyContent: 'center' }),
      }}>
        {pending ? (
          <div style={{ padding: '20px 0', textAlign: 'center', fontSize: 12.5, color: t.textFaint }}>Loading…</div>
        ) : ct === 'single_stat' ? (
          <div style={{ padding: '12px 0', textAlign: 'center' }}>
            <div style={{ fontSize: 30, fontWeight: 700, color: t.text, letterSpacing: '-0.02em' }}>{computeStat(values, dataType, config.displayAs)}</div>
            <div style={{ fontSize: 12, color: t.textFaint, marginTop: 2 }}>
              {config.displayAs === 'COUNT' ? `non-empty · ${formatCount(chart.distinct)} distinct` : DISPLAY_AS_LABEL[config.displayAs]}
            </div>
          </div>
        ) : ct === 'stats_table' ? (
          <StatsTable t={t} values={values} />
        ) : ct === 'point_map' || ct === 'heatmap' ? (
          <GeoChart samples={samples} kind={ct === 'heatmap' ? 'heatmap' : 'point_map'} color={CTA_BLUE} darkMode={darkMode} height={300} />
        ) : ct === 'grid_plot' ? (
          <GridPlotBody t={t} config={config} samples={samples} xCol={xCol}
            typeId={typeId} typeName={typeName} yLabel={yLabel}
            onPickGroupBy={(col) => onConfigChange({ yProperty: col })} />
        ) : sortedBars.length === 0 ? (
          <div style={{ padding: '16px 0', textAlign: 'center', fontSize: 12.5, color: t.textFaint }}>No values</div>
        ) : (
          // histogram (bar) · pie · line — all via Plotly
          <DistributionPlot ct={ct} bars={sortedBars} grouped={grouped} labelColor={labelColor} name={name} dataType={dataType} darkMode={darkMode} />
        )}
      </div>
      <RangeFooter t={t} ct={ct} dataType={dataType} config={config} onConfigChange={onConfigChange} />
    </div>
  );
}

// ── Per-chart-type renderers ──────────────────────────────────────────

const PIE_COLORS = ['#2d72d2', '#15b371', '#d9822b', '#8f398f', '#c22762', '#0f9960', '#9179f2', '#d1980b'];

// Grid/zero lines per mode. Dark keeps Plotly's default grid (a faint white on
// the dark canvas); light overrides it with a darker neutral so the lines stay
// visible instead of washing out near-white.
function axisGrid(darkMode: boolean): Record<string, string> {
  return darkMode ? {} : { gridcolor: 'rgba(0,0,0,0.14)', zerolinecolor: 'rgba(0,0,0,0.18)' };
}

// histogram (bar) · pie · line — all rendered through Plotly (PlotShell).
function DistributionPlot({ ct, bars, grouped, labelColor, name, dataType, darkMode }: {
  ct: ChartTypeId; bars: Bar[]; grouped: GroupedChart | null; labelColor: string; name: string; dataType: string; darkMode: boolean;
}) {
  const fig = ct === 'pie' ? pieFigure(bars)
    : ct === 'line' ? lineFigure(bars, dataType, darkMode)
    : grouped ? groupedHistogramFigure(grouped, dataType, darkMode)
    : histogramFigure(bars, labelColor, dataType, darkMode);
  // height in the layout too (not just the container) so Plotly renders to the
  // exact size — its resize handler only tracks the window, not the container.
  return <PlotShell data={fig.data} layout={{ ...fig.layout, height: fig.height }} config={{ displayModeBar: false }} style={{ height: fig.height }} ariaLabel={`${ct} chart of ${name}`} />;
}

// Numeric distributions and date timelines have an INTRINSICALLY ORDERED axis
// → vertical columns. Categoricals → horizontal bars (readable long labels).
function isOrdered(dataType: string): boolean {
  const g = getCompatGroup(dataType);
  return g === 'numeric' || g === 'decimal' || g === 'date' || g === 'timestamp' || g === 'datetime';
}
function isDateType(dataType: string): boolean {
  const g = getCompatGroup(dataType);
  return g === 'date' || g === 'timestamp' || g === 'datetime';
}
function xLabelsFor(labels: string[], dataType: string): string[] {
  return isDateType(dataType) ? labels.map(prettyDateLabel) : labels;
}

// Plotly right-aligns y category tick labels against the axis, so first
// characters land on a ragged edge. For horizontal bar charts we hide the tick
// labels and re-draw them as left-anchored annotations in a fixed-width gutter,
// so every label's first character sits on one straight vertical line.
const LABEL_CHAR_W = 6.4, LABEL_PAD = 10, LABEL_MAX = 22;
function leftLabelGutter(labels: string[], color?: string) {
  const longest = Math.min(LABEL_MAX, Math.max(1, ...labels.map(l => l.length)));
  const width = Math.ceil(longest * LABEL_CHAR_W) + LABEL_PAD;
  const annotations = labels.map(label => ({
    xref: 'paper', x: 0, xanchor: 'left', xshift: -width + 2,
    yref: 'y', y: label, yanchor: 'middle',
    text: label.length > LABEL_MAX ? label.slice(0, LABEL_MAX - 1) + '…' : label,
    showarrow: false, font: { size: 11, color },
  }));
  return { width, annotations };
}

function histogramFigure(bars: Bar[], labelColor: string, dataType: string, darkMode: boolean) {
  const g = axisGrid(darkMode);
  if (isOrdered(dataType)) {
    const data = [{
      type: 'bar', x: xLabelsFor(bars.map(b => b.label), dataType), y: bars.map(b => b.count),
      marker: { color: CTA_BLUE },
      hovertemplate: '%{x}: %{y}<extra></extra>', cliponaxis: false,
    }];
    const layout = {
      margin: { l: 42, r: 12, t: 8, b: 54 },
      xaxis: { type: 'category', automargin: true, tickfont: { size: 9.5 }, tickangle: bars.length > 8 ? -45 : 0, showgrid: false, ...g },
      yaxis: { tickfont: { size: 10 }, showgrid: true, zeroline: true, rangemode: 'tozero', fixedrange: true, ...g },
      bargap: 0.12,
    };
    return { data, layout, height: 240 };
  }

  const top = bars.slice(0, 15);
  const rev = [...top].reverse(); // Plotly stacks horizontal bars bottom→top
  const data = [{
    type: 'bar', orientation: 'h',
    x: rev.map(b => b.count), y: rev.map(b => b.label),
    marker: { color: CTA_BLUE },
    text: rev.map(b => formatCount(b.count)), textposition: 'auto', textfont: { size: 11 },
    hovertemplate: '%{y}: %{x}<extra></extra>', cliponaxis: false,
  }];
  const gutter = leftLabelGutter(rev.map(b => b.label), labelColor);
  const layout = {
    margin: { l: gutter.width, r: 18, t: 6, b: 22 },
    xaxis: { showgrid: true, zeroline: false, tickfont: { size: 10 }, fixedrange: true, ...g },
    yaxis: { type: 'category', showticklabels: false, fixedrange: true, ...g },
    annotations: gutter.annotations,
    bargap: 0.34,
  };
  return { data, layout, height: Math.max(160, top.length * 26 + 36) };
}

// A histogram stacked by a second property — one bar trace per group series.
function groupedHistogramFigure(grouped: GroupedChart, dataType: string, darkMode: boolean) {
  const legend = { orientation: 'h' as const, y: -0.24, x: 0, font: { size: 10 } };
  const g = axisGrid(darkMode);
  if (isOrdered(dataType)) {
    const xs = xLabelsFor(grouped.xLabels, dataType);
    const data = grouped.series.map((s, i) => ({
      type: 'bar', name: s.key, x: xs, y: s.counts,
      marker: { color: PIE_COLORS[i % PIE_COLORS.length] },
      hovertemplate: `%{x} · ${s.key}: %{y}<extra></extra>`,
    }));
    const layout = {
      barmode: 'stack', bargap: 0.12, showlegend: true, legend,
      margin: { l: 42, r: 12, t: 8, b: 84 },
      xaxis: { type: 'category', automargin: true, tickfont: { size: 9.5 }, tickangle: grouped.xLabels.length > 8 ? -45 : 0, showgrid: false, ...g },
      yaxis: { tickfont: { size: 10 }, showgrid: true, zeroline: true, rangemode: 'tozero', fixedrange: true, ...g },
    };
    return { data, layout, height: 290 };
  }
  const ys = grouped.xLabels;
  const data = grouped.series.map((s, i) => ({
    type: 'bar', orientation: 'h', name: s.key, y: ys, x: s.counts,
    marker: { color: PIE_COLORS[i % PIE_COLORS.length] },
    hovertemplate: `%{y} · ${s.key}: %{x}<extra></extra>`,
  }));
  const gutter = leftLabelGutter(ys);
  const layout = {
    barmode: 'stack', bargap: 0.34, showlegend: true, legend,
    margin: { l: gutter.width, r: 18, t: 6, b: 64 },
    xaxis: { showgrid: true, zeroline: false, tickfont: { size: 10 }, fixedrange: true, ...g },
    yaxis: { type: 'category', showticklabels: false, fixedrange: true, ...g },
    annotations: gutter.annotations,
  };
  return { data, layout, height: Math.max(210, ys.length * 26 + 84) };
}

function pieFigure(bars: Bar[]) {
  const cap = bars.slice(0, 7);
  const rest = bars.slice(7).reduce((a, b) => a + b.count, 0);
  const slices = rest > 0 ? [...cap, { label: 'Other', count: rest }] : cap;
  const data = [{
    type: 'pie',
    labels: slices.map(s => s.label), values: slices.map(s => s.count),
    marker: { colors: PIE_COLORS },
    textinfo: 'percent', textposition: 'inside', insidetextorientation: 'horizontal',
    hovertemplate: '%{label}: %{value} (%{percent})<extra></extra>',
    sort: false, hole: 0, textfont: { size: 11 },
  }];
  const layout = {
    margin: { l: 8, r: 8, t: 8, b: 8 },
    showlegend: true,
    legend: { orientation: 'v', x: 1.02, y: 0.5, font: { size: 11 } },
  };
  return { data, layout, height: 230 };
}

function lineFigure(bars: Bar[], dataType: string, darkMode: boolean) {
  const g = axisGrid(darkMode);
  const data = [{
    type: 'scatter', mode: 'lines+markers',
    x: xLabelsFor(bars.map(b => b.label), dataType), y: bars.map(b => b.count),
    line: { color: CTA_BLUE, width: 2 }, marker: { color: CTA_BLUE, size: 5 },
    fill: 'tozeroy', fillcolor: 'rgba(45,114,210,0.12)',
    hovertemplate: '%{x}: %{y}<extra></extra>',
  }];
  const layout = {
    margin: { l: 38, r: 16, t: 8, b: 30 },
    xaxis: { type: 'category', tickfont: { size: 10 }, showgrid: false, fixedrange: true, ...g },
    yaxis: { tickfont: { size: 10 }, showgrid: true, zeroline: true, rangemode: 'tozero', fixedrange: true, ...g },
  };
  return { data, layout, height: 210 };
}

// Grid plot = a 2-D cross-tab (X property × Y "group by" property). Until a Y
// property is chosen it shows the empty state, mirroring Foundry.
function GridPlotBody({ t, config, samples, xCol, typeId, typeName, yLabel, onPickGroupBy }: {
  t: Tokens; config: ChartConfig; samples: any[]; xCol: string;
  typeId: string; typeName: string; yLabel: string; onPickGroupBy: (col: string) => void;
}) {
  return (
    <div>
      <GroupByBar t={t} typeId={typeId} typeName={typeName} value={config.yProperty} valueLabel={yLabel} onPick={onPickGroupBy} />
      {config.yProperty ? (
        <div style={{ padding: '12px 14px 14px' }}>
          <PlotlyHeatmap t={t} samples={samples} xCol={xCol} yCol={config.yProperty} yLabel={yLabel} config={config} />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8, padding: '30px 16px 34px' }}>
          <span style={{ opacity: 0.4 }}>{renderIconByName('heat-grid', 30, t.textFaint)}</span>
          <div style={{ fontSize: 14, fontWeight: 650, color: t.textMuted }}>Select Y-Axis Property</div>
          <div style={{ fontSize: 12, color: t.textFaint, maxWidth: 300, lineHeight: 1.5 }}>
            Select a property to group by on the y-axis in order to view the grid plot.
          </div>
        </div>
      )}
    </div>
  );
}

// In-card searchable Y-axis ("group by") picker — a full-width band that reads
// "+ Group by" until a property is chosen, then "Grouped by: <prop>". The
// property list is fetched on first open and the popover is portaled.
function GroupByBar({ t, typeId, typeName, value, valueLabel, onPick }: {
  t: Tokens; typeId: string; typeName: string; value?: string; valueLabel: string; onPick: (col: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [props, setProps] = useState<{ column_name: string; display_name: string }[]>([]);
  const [q, setQ] = useState('');
  const barRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const fetchedRef = useRef(false);

  const openMenu = () => { const r = barRef.current?.getBoundingClientRect(); if (r) { setRect(r); setQ(''); setOpen(true); } };
  useEffect(() => {
    if (!open) return;
    if (!fetchedRef.current) {
      fetchedRef.current = true;
      fetch(`/api/model?objectTypeId=${typeId}`).then(r => (r.ok ? r.json() : null)).catch(() => null).then(meta => {
        const all = (meta?.properties || []).filter((p: any) => p.enabled !== false)
          .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
          .map((p: any) => ({ column_name: p.column_name, display_name: p.display_name || p.column_name }));
        setProps(all);
      });
    }
    const onDoc = (e: Event) => { const tg = e.target as Node; if (barRef.current?.contains(tg) || popRef.current?.contains(tg)) return; setOpen(false); };
    const reposition = () => { const r = barRef.current?.getBoundingClientRect(); if (r) setRect(r); };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('resize', reposition); window.addEventListener('scroll', reposition, true);
    return () => { document.removeEventListener('mousedown', onDoc); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true); };
  }, [open, typeId]);

  const ql = q.trim().toLowerCase();
  const filtered = ql ? props.filter(p => p.display_name.toLowerCase().includes(ql)) : props;

  return (
    <>
      <button ref={barRef} onClick={() => (open ? setOpen(false) : openMenu())} style={{
        display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '9px 18px',
        border: 'none', borderBottom: `1px solid ${t.borderSoft}`, background: 'transparent',
        cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
      }}>
        {value
          ? <><span style={{ fontSize: 13, color: t.textMuted }}>Grouped by:</span><span style={{ fontSize: 13, fontWeight: 600, color: t.accent }}>{valueLabel}</span></>
          : <span style={{ fontSize: 13, fontWeight: 600, color: t.accent }}>+ Group by</span>}
        <ChevronDown size={13} style={{ color: t.accent }} />
      </button>
      {open && rect && typeof document !== 'undefined' && createPortal(
        <div ref={popRef} style={{
          position: 'fixed', left: rect.left + 16, top: rect.bottom + 4, width: 300, zIndex: 1200,
          borderRadius: 6, background: t.surface, border: `1px solid ${t.border}`,
          boxShadow: '0 12px 34px rgba(17,20,24,0.22)', overflow: 'hidden',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px', borderBottom: `1px solid ${t.borderSoft}` }}>
            <Search size={14} style={{ color: t.textFaint, flexShrink: 0 }} />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Type to search…" spellCheck={false}
              style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 13, color: t.text, fontFamily: 'inherit' }} />
          </div>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: t.textFaint, padding: '9px 11px 5px' }}>
            Properties of {typeName}
          </div>
          <div style={{ maxHeight: 240, overflowY: 'auto', padding: '0 5px 6px' }}>
            {filtered.map(p => {
              const active = p.column_name === value;
              return (
                <button key={p.column_name} onClick={() => { onPick(p.column_name); setOpen(false); }} style={{
                  display: 'flex', alignItems: 'center', width: '100%', padding: '8px 8px', borderRadius: 4,
                  border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                  background: active ? t.accentBg : 'transparent',
                  fontSize: 13, fontWeight: active ? 600 : 500, color: active ? t.text : t.textMuted,
                }}
                  onMouseEnter={e => { if (!active) e.currentTarget.style.background = t.hover; }}
                  onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent'; }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.display_name}</span>
                </button>
              );
            })}
            {filtered.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12.5, color: t.textFaint }}>No properties.</div>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// Cross-tab counts of X × Y. Values beyond the axis limits fold into an
// "Other" bucket (row/column), Foundry-style, so the tail never disappears.
function buildGrid(samples: any[], xCol: string, yCol: string, xLimit: number, yLimit: number) {
  const xTot = new Map<string, number>(), yTot = new Map<string, number>();
  for (const o of samples) {
    const xv = o?.properties?.[xCol], yv = o?.properties?.[yCol];
    if (xv === null || xv === undefined || xv === '' || yv === null || yv === undefined || yv === '') continue;
    xTot.set(String(xv), (xTot.get(String(xv)) || 0) + 1);
    yTot.set(String(yv), (yTot.get(String(yv)) || 0) + 1);
  }
  const topX = [...xTot.entries()].sort((a, b) => b[1] - a[1]).slice(0, xLimit).map(e => e[0]);
  const topY = [...yTot.entries()].sort((a, b) => b[1] - a[1]).slice(0, yLimit).map(e => e[0]);
  const xLabels = xTot.size > topX.length ? [...topX, 'Other'] : topX;
  const yLabels = yTot.size > topY.length ? [...topY, 'Other'] : topY;
  const xset = new Set(topX), yset = new Set(topY);
  const xi = new Map(xLabels.map((l, i) => [l, i] as const));
  const yi = new Map(yLabels.map((l, i) => [l, i] as const));
  const cells = yLabels.map(() => xLabels.map(() => 0));
  for (const o of samples) {
    const xv = o?.properties?.[xCol], yv = o?.properties?.[yCol];
    if (xv === null || xv === undefined || xv === '' || yv === null || yv === undefined || yv === '') continue;
    const bx = xset.has(String(xv)) ? String(xv) : 'Other';
    const by = yset.has(String(yv)) ? String(yv) : 'Other';
    const ci = xi.get(bx), ri = yi.get(by);
    if (ci !== undefined && ri !== undefined) cells[ri][ci]++;
  }
  let max = 1;
  for (const row of cells) for (const c of row) if (c > max) max = c;
  return { xLabels, yLabels, cells, max };
}

// Professional render via Plotly (react-plotly.js, lazy-loaded through the
// shared PlotShell): a colour-scaled heatmap with a colorbar legend and
// in-cell value annotations.
function PlotlyHeatmap({ t, samples, xCol, yCol, yLabel, config }: {
  t: Tokens; samples: any[]; xCol: string; yCol: string; yLabel: string; config: ChartConfig;
}) {
  const { xLabels, yLabels, cells, max } = useMemo(
    () => buildGrid(samples, xCol, yCol, config.xLimit ?? 10, config.yLimit ?? 10),
    [samples, xCol, yCol, config.xLimit, config.yLimit]);

  if (!xLabels.length || !yLabels.length) {
    return <div style={{ padding: '16px 0', textAlign: 'center', fontSize: 12.5, color: t.textFaint }}>No overlapping values</div>;
  }

  const ramp = COLOR_SCALES[config.colorScale || 'sunset'] || COLOR_SCALES.sunset;
  const colorscale = ramp.map((c, i) => [i / (ramp.length - 1), c] as [number, string]);
  const z = cells.map(row => row.map(c => (c === 0 ? null : c)));
  const showLabels = config.showValueLabels !== false;

  const annotations = showLabels
    ? cells.flatMap((row, yi) => row.map((c, xi) => (c > 0 ? {
        x: xLabels[xi], y: yLabels[yi], text: formatCount(c), showarrow: false,
        font: { size: 10, color: c / max > 0.5 ? '#ffffff' : '#33373d' },
      } : null))).filter(Boolean)
    : [];

  const data = [{
    type: 'heatmap', x: xLabels, y: yLabels, z, colorscale, zmin: 1, zmax: max, xgap: 3, ygap: 3,
    showscale: true,
    colorbar: {
      thickness: 11, len: 0.55, x: 1.02, outlinewidth: 0, ticks: 'outside', ticklen: 3,
      tickvals: max > 1 ? [1, max] : [1], ticktext: max > 1 ? ['1', String(max)] : ['1'], tickfont: { size: 10 },
    },
    hovertemplate: '%{x} · %{y}: %{z}<extra></extra>',
  }];
  // Height ceñida al nº de filas. Set on BOTH the Plotly layout (so Plotly
  // renders to exactly this, not whatever its window-only resize handler last
  // measured — that mismatch was the white space) and the container style.
  const height = Math.max(200, yLabels.length * 28 + 96);
  const layout = {
    height,
    margin: { l: 64, r: 66, t: 6, b: 78 },
    xaxis: { type: 'category', tickangle: -90, automargin: true, tickfont: { size: 10 }, showgrid: false, zeroline: false, ticks: '' },
    yaxis: { type: 'category', autorange: 'reversed', automargin: true, tickfont: { size: 10 }, showgrid: false, zeroline: false, ticks: '' },
    annotations,
  };

  return <PlotShell data={data} layout={layout} config={{ displayModeBar: false }} style={{ height }} ariaLabel={`Grid plot grouped by ${yLabel}`} />;
}

function StatsTable({ t, values }: { t: Tokens; values: any[] }) {
  const stats = useMemo(() => {
    const nonNull = values.filter(v => v !== null && v !== undefined && v !== '');
    const nums = nonNull.map(Number).filter(n => Number.isFinite(n));
    if (nums.length === 0) return null;
    const n = nums.length;
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = sum / n;
    const sorted = [...nums].sort((a, b) => a - b);
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const std = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    return { count: nonNull.length, distinct: new Set(nonNull.map(String)).size, min: sorted[0], max: sorted[n - 1], sum, mean, median, std };
  }, [values]);

  if (!stats) return <div style={{ padding: '16px 0', textAlign: 'center', fontSize: 12.5, color: t.textFaint }}>No numeric values</div>;

  const rows: [string, string][] = [
    ['Count', formatCount(stats.count)], ['Distinct', formatCount(stats.distinct)],
    ['Min', fmtNum(stats.min)], ['Max', fmtNum(stats.max)],
    ['Mean', fmtNum(stats.mean)], ['Median', fmtNum(stats.median)],
    ['Std dev', fmtNum(stats.std)], ['Sum', fmtNum(stats.sum)],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {rows.map(([label, value], i) => (
        <div key={label} style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 2px',
          borderTop: i ? `1px solid ${t.borderSoft}` : 'none',
        }}>
          <span style={{ fontSize: 12.5, color: t.textMuted }}>{label}</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: t.text, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
        </div>
      ))}
    </div>
  );
}

// Card-footer range filter — min/max (numeric) or start/end (date), restricting
// the charted window. Only on a histogram of a continuous property.
function RangeFooter({ t, ct, dataType, config, onConfigChange }: {
  t: Tokens; ct: ChartTypeId; dataType: string; config: ChartConfig; onConfigChange: (patch: Partial<ChartConfig>) => void;
}) {
  const g = getCompatGroup(dataType);
  const numeric = g === 'numeric' || g === 'decimal';
  const date = g === 'date' || g === 'timestamp' || g === 'datetime';
  if (ct !== 'histogram' || (!numeric && !date)) return null;

  const input: React.CSSProperties = {
    flex: 1, minWidth: 0, height: 30, padding: '0 9px', borderRadius: 4,
    border: `1px solid ${t.border}`, background: t.surfaceAlt, color: t.text,
    fontSize: 12, fontFamily: 'inherit', outline: 'none',
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderTop: `1px solid ${t.borderSoft}` }}>
      {numeric ? (
        <>
          <input type="number" placeholder="min value" value={config.rangeMin ?? ''} style={input}
            onChange={e => onConfigChange({ rangeMin: e.target.value === '' ? undefined : Number(e.target.value) })} />
          <span style={{ color: t.textFaint, fontSize: 12 }}>–</span>
          <input type="number" placeholder="max value" value={config.rangeMax ?? ''} style={input}
            onChange={e => onConfigChange({ rangeMax: e.target.value === '' ? undefined : Number(e.target.value) })} />
        </>
      ) : (
        <>
          <input type="date" value={config.dateStart || ''} style={input}
            onChange={e => onConfigChange({ dateStart: e.target.value || undefined })} />
          <span style={{ color: t.textFaint, fontSize: 12 }}>–</span>
          <input type="date" value={config.dateEnd || ''} style={input}
            onChange={e => onConfigChange({ dateEnd: e.target.value || undefined })} />
        </>
      )}
    </div>
  );
}

function computeStat(values: any[], dataType: string, displayAs: DisplayAs): string {
  const nonNull = values.filter(v => v !== null && v !== undefined && v !== '');
  if (displayAs === 'COUNT') return formatCount(nonNull.length);
  if (displayAs === 'COUNT_DISTINCT') return formatCount(new Set(nonNull.map(String)).size);
  const group = getCompatGroup(dataType);
  if (group === 'date' || group === 'timestamp' || group === 'datetime') {
    const times = nonNull.map(v => new Date(v as any).getTime()).filter(n => !isNaN(n));
    if (!times.length) return '—';
    return new Date(displayAs === 'MIN' ? Math.min(...times) : Math.max(...times)).toLocaleDateString();
  }
  const nums = nonNull.map(Number).filter(n => Number.isFinite(n));
  if (!nums.length) return '—';
  if (displayAs === 'SUM') return fmtNum(nums.reduce((a, b) => a + b, 0));
  if (displayAs === 'AVG') return fmtNum(nums.reduce((a, b) => a + b, 0) / nums.length);
  if (displayAs === 'MIN') return fmtNum(Math.min(...nums));
  if (displayAs === 'MAX') return fmtNum(Math.max(...nums));
  return formatCount(nonNull.length);
}

// ============================================================================
// RIGHT RAIL
// ============================================================================

function ResultsRail({ t, objectTypeId, icon, color, total, objects, onOpenObject, onViewAll }: {
  t: Tokens; objectTypeId: string; icon: string; color: string; total: number; objects: any[];
  onOpenObject: (id: string, name: string, siblings?: { id: string; name: string }[], index?: number, total?: number) => void; onViewAll: () => void;
}) {
  const fav = useObjectFavorites();
  // Favorited objects float to the top of the list.
  const ordered = useMemo(
    () => [...objects].sort((a, b) => (fav.has(b.id) ? 1 : 0) - (fav.has(a.id) ? 1 : 0)),
    [objects, fav.version]);
  const siblings = ordered.map((x: any) => ({ id: x.id, name: x.name }));
  return (
    <div style={{ borderRadius: 6, border: `1px solid ${t.border}`, background: t.surface, overflow: 'hidden' }}>
      <style>{`.oeFavBtn{opacity:0;transition:opacity .12s ease}.oeResRow:hover .oeFavBtn{opacity:1}.oeFavBtn.oeFavOn{opacity:1}`}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 12px', borderBottom: `1px solid ${t.borderSoft}` }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Results</span>
        <span style={{ fontSize: 11, fontWeight: 600, color: t.textFaint, padding: '1px 7px', borderRadius: 3, background: t.segBg }}>{formatCount(total)}</span>
      </div>
      <div style={{ padding: 6 }}>
        {ordered.slice(0, 8).map((o, i) => {
          const isFav = fav.has(o.id);
          return (
            <div key={o.id} className="oeResRow" onClick={() => onOpenObject(o.id, o.name, siblings, i, total)} style={{
              display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 8px',
              borderRadius: 4, cursor: 'pointer', textAlign: 'left',
            }}
              onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
              <span style={{ width: 24, height: 24, borderRadius: 4, flexShrink: 0, background: `${color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {renderIconByName(icon, 13, color)}
              </span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name || o.id}</span>
              <button onClick={e => { e.stopPropagation(); fav.toggle(o.id, { name: o.name || o.id, icon, color, typeId: objectTypeId }); }} title={isFav ? 'Remove from favorites' : 'Add to favorites'} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, flexShrink: 0,
                borderRadius: 4, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
              }} className={`oeFavBtn${isFav ? ' oeFavOn' : ''}`}>
                {renderIconByName(isFav ? 'star' : 'star-empty', 13, isFav ? '#f59e0b' : t.textFaint)}
              </button>
            </div>
          );
        })}
        {objects.length === 0 && <div style={{ padding: '14px 8px', fontSize: 12, color: t.textFaint }}>No objects.</div>}
      </div>
      <button onClick={onViewAll} style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%',
        padding: '9px 0', border: 'none', borderTop: `1px solid ${t.borderSoft}`, background: 'transparent',
        cursor: 'pointer', color: t.accent, fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit',
      }}>
        View all results <ArrowRight size={13} />
      </button>
    </div>
  );
}

function LinkedObjects({ t, objectTypeId, links, onOpenType }: { t: Tokens; objectTypeId: string; links: any[]; onOpenType: (type: { id: string; name: string; icon: string; color: string }) => void }) {
  const statusOf = useObjectTypeStatus();
  const related = useMemo(() => {
    const seen = new Set<string>();
    const out: { id: string; name: string; icon: string; color: string; card: string }[] = [];
    for (const lt of links) {
      const currentIsSource = lt.source_type_id === objectTypeId;
      const r = currentIsSource ? lt.target_type : lt.source_type;
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({
        id: r.id, name: r.name, icon: r.icon || 'cube', color: r.color || '#6366f1',
        card: orientCardinality(lt.cardinality, currentIsSource),
      });
    }
    return out;
  }, [links, objectTypeId]);

  if (related.length === 0) return null;
  return (
    <div style={{ borderRadius: 6, border: `1px solid ${t.border}`, background: t.surface, overflow: 'hidden' }}>
      <div style={{ padding: '11px 12px', borderBottom: `1px solid ${t.borderSoft}`, fontSize: 13, fontWeight: 600 }}>Linked objects</div>
      <div style={{ padding: 6 }}>
        {related.map(r => (
          <div key={r.id} onClick={() => onOpenType({ id: r.id, name: r.name, icon: r.icon, color: r.color })} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 8px', borderRadius: 4, cursor: 'pointer' }}
            onMouseEnter={e => (e.currentTarget.style.background = t.hover)}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
            <span style={{ width: 24, height: 24, borderRadius: 4, flexShrink: 0, background: `${r.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {renderIconByName(r.icon, 13, r.color)}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
            <DarkTooltip label={CARDINALITY_LABEL[r.card] || r.card}>
              <span style={{ display: 'flex', flexShrink: 0 }}>{renderIconByName(cardinalityIconName(r.card), 14, t.textMuted)}</span>
            </DarkTooltip>
            <ObjectTypeStatusIcon status={statusOf(r.id)} size={12} style={{ marginLeft: 'auto' }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// SMALL CHROME PIECES
// ============================================================================

function HeaderAction({ t, icon, label }: { t: Tokens; icon: React.ReactNode; label: string }) {
  const [h, setH] = useState(false);
  return (
    <button onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px', borderRadius: 4,
      border: 'none', background: h ? t.hover : 'transparent', cursor: 'pointer',
      color: t.textMuted, fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit', whiteSpace: 'nowrap',
    }}>
      {icon}{label}
    </button>
  );
}

function ToolBtn({ t, children }: { t: Tokens; children: React.ReactNode }) {
  const [h, setH] = useState(false);
  return (
    <button onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, borderRadius: 4,
      border: 'none', background: h ? t.hover : 'transparent', cursor: 'pointer', color: t.textMuted,
    }}>{children}</button>
  );
}

function ToolChip({ t, icon, label }: { t: Tokens; icon?: React.ReactNode; label: string }) {
  const [h, setH] = useState(false);
  return (
    <button onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 11px', borderRadius: 4,
      border: `1px solid ${t.border}`, background: h ? t.hover : t.surface, cursor: 'pointer',
      color: t.textMuted, fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit', whiteSpace: 'nowrap',
    }}>
      {icon}{label}<ChevronDown size={12} style={{ opacity: 0.6 }} />
    </button>
  );
}

function ViewTab({ t, active, onClick, icon, label }: {
  t: Tokens; active: boolean; onClick: () => void; icon: React.ReactNode; label: string;
}) {
  return (
    <button onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px',
      border: 'none', borderBottom: `2px solid ${active ? t.accentSolid : 'transparent'}`,
      background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
      fontSize: 13, fontWeight: active ? 600 : 500, color: active ? t.text : t.textMuted,
    }}>
      {icon}{label}
    </button>
  );
}
