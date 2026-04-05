// ═══════════════════════════════════════════════════════════════════
// app/dashboard/page.tsx — v5.2 (Digital Twin module card + OmniSearch)
// ═══════════════════════════════════════════════════════════════════
//
//  v5.2 changes:
//   - Digital Twin added to WORKSPACE_APPS (OmniSearch)
//   - Digital Twin ModuleCard in Workspace grid
//   - Digital Twin in Quick Actions
//   - openTwin wired through useWorkspace context
//
//  v5.1: OmniSearch + Isometric Hero, Globe removed
//

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  Network, Zap, Brain, Plug, Search, ArrowRight,
  Activity, Plus, ChevronRight, Layers,
  Target, Cpu, Box, Bell, Link2,
  RefreshCw, Command, Lightbulb, FolderOpen, Cuboid,
} from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';
import s from './page.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface HealthData {
  total_objects: number;
  total_links: number;
  total_patterns: number;
  pending_actions: number;
  untyped_objects: number;
  type_distribution: Record<string, number>;
  pending_ontology_proposals: number;
  recent_operations?: number;
  pending_annotations?: number;
}

interface OntologyType {
  id: string;
  display_name: string;
  icon: string | null;
  color: string | null;
  instance_count: number;
  is_system: boolean;
}

interface RecentEvent {
  id: string;
  type: string;
  title: string;
  timestamp: string;
  object_name?: string;
  object_type?: string;
}

// ============================================================================
// TOKENS
// ============================================================================

const COLORS: Record<string, string> = {
  nerveCenter: '#CF3F38', workflows: '#30D158', aiStudio: '#FF2D92',
  integrations: '#2D8659', canvas: '#F59E0B', accent: '#6366f1',
  success: '#22c55e', warning: '#f59e0b', danger: '#ef4444', info: '#3b82f6',
  files: '#4FC3F7', model: '#E07B39', twin: '#2d72d2',
};

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#7E57C2', asset: '#29B6F6', project: '#9CCC65',
};

const dm = (dark: boolean) => dark ? s.dark : s.light;

// ============================================================================
// CUSTOM ICONS (match sidebar style)
// ============================================================================

function DigitalTwinIcon({ size = 22, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
      <circle cx="11" cy="11" r="8" />
      <circle cx="11" cy="11" r="4.5" />
      <circle cx="11" cy="11" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

function CanvasFlowIcon({ size = 22, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
      <rect x="2" y="3" width="6.5" height="5" rx="1.2" />
      <rect x="13.5" y="14" width="6.5" height="5" rx="1.2" />
      <path d="M8.5 5.5h3a2 2 0 012 2V14" />
      <circle cx="13.5" cy="14" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

// ============================================================================
// DATA HOOK
// ============================================================================

function useHomeData(userId: string | undefined) {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [types, setTypes] = useState<OntologyType[]>([]);
  const [events, setEvents] = useState<RecentEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [graphRes] = await Promise.allSettled([
        fetch('/api/data-map/graph?ontology=true&objects=0&links=0', {
          headers: { 'X-User-Id': userId },
        }),
      ]);

      if (graphRes.status === 'fulfilled' && graphRes.value.ok) {
        const json = await graphRes.value.json();
        if (json.success) {
          setHealth(json.data.health);
          setTypes(
            (json.data.ontology?.types || [])
              .filter((t: any) => !t.is_system)
              .map((t: any) => ({
                id: t.id, display_name: t.display_name,
                icon: t.icon, color: t.color,
                instance_count: t.instance_count, is_system: t.is_system,
              }))
          );
        }
      }

      try {
        const evRes = await fetch('/api/data-map/operations?limit=8', {
          headers: { 'X-User-Id': userId },
        });
        if (evRes.ok) {
          const evJson = await evRes.json();
          setEvents(evJson.operations || []);
        }
      } catch {}
    } catch (e) {
      console.error('[WorkspaceHome] fetch error:', e);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);
  return { health, types, events, loading, refetch: load };
}

// ============================================================================
// HERO GLOBE — MapLibre world cartography
// ============================================================================

const BASEMAP_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const BASEMAP_LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

// Blueprint SVG paths
const BP_TAG_PATH = 'M1 3a2 2 0 012-2h4.584a2 2 0 011.414.586l5.413 5.412a2 2 0 010 2.829L9.827 14.41a2 2 0 01-2.829 0L1.586 8.998A2 2 0 011 7.584zm3.487-.007a1.494 1.494 0 100 2.988 1.494 1.494 0 000-2.988';
const BP_PERSON_PATH = 'M15.68 14.32c-.46-1.05-2.68-1.75-4.16-2.4s-1.28-1.05-1.33-1.59c-.01-.07-.01-.15-.01-.23.51-.45.92-1.07 1.19-1.78 0 0 .01-.04.02-.05.06-.15.11-.32.15-.48.34-.07.54-.44.61-.78.08-.14.23-.48.2-.87-.05-.5-.25-.73-.47-.82v-.09c0-.63-.06-1.55-.17-2.15A3.67 3.67 0 0010.32.72C9.68.25 8.79-.01 8-.01S6.32.24 5.69.72c-.61.47-1.06 1.13-1.28 1.86-.05.17-.09.33-.11.5-.12.6-.17 1.51-.17 2.15v.08c-.24.09-.45.32-.5.83-.03.38.13.72.2.86.08.35.28.72.63.78.04.17.09.33.15.49 0 .01.01.02.01.03l.01.01c.27.72.7 1.35 1.22 1.8 0 .07-.01.14-.01.21-.05.54.1.94-1.37 1.59-1.48.65-3.7 1.35-4.16 2.4s-.27 1.67-.27 1.67h15.92c-.01.01.18-.61-.28-1.66';

// Dot markers (no label)
const HERO_DOTS: [number, number][] = [
  [-73.94, 40.67],   // New York
  [2.35, 48.86],     // Paris
  [13.40, 52.52],    // Berlin
  [37.62, 55.75],    // Moscow
  [28.98, 41.01],    // Istanbul
  [31.24, 30.04],    // Cairo
  [55.27, 25.20],    // Dubai
  [72.88, 19.08],    // Mumbai
  [77.21, 28.61],    // New Delhi
  [100.50, 13.75],   // Bangkok
  [103.85, 1.29],    // Singapore
  [139.69, 35.69],   // Tokyo
  [151.21, -33.87],  // Sydney
  [-46.63, -23.55],  // São Paulo
  [-99.13, 19.43],   // Mexico City
  [36.82, -1.29],    // Nairobi
  [18.42, -33.92],   // Cape Town
  [-118.24, 34.05],  // Los Angeles
];

// Tag label markers at specific strategic positions
const HERO_TAGS: { lng: number; lat: number; text: string }[] = [
  { lng: 117.20, lat: 39.90, text: '' },
];

/** Render BP tag rotated so tip points down */
function createTagImage(size: number, fill: string, stroke: string, personFill: string): ImageData {
  const pad = Math.ceil(size * 0.25);
  const canvasSize = size + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvasSize;
  canvas.height = canvasSize;
  const ctx = canvas.getContext('2d')!;
  const cx = canvasSize / 2;
  const cy = canvasSize / 2;

  // --- Tag (rotated 225° so tip points down) ---
  const tagScale = size / 18;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((225 * Math.PI) / 180);
  ctx.scale(tagScale, tagScale);
  ctx.translate(-8, -8);
  const tag = new Path2D(BP_TAG_PATH);
  ctx.fillStyle = fill;
  ctx.fill(tag, 'evenodd');
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 0.8;
  ctx.stroke(tag);
  ctx.restore();

  // --- Person icon — dead center of the tag ---
  const personScale = size / 48;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(personScale, personScale);
  ctx.translate(-8, -8);
  const person = new Path2D(BP_PERSON_PATH);
  ctx.translate(0.8, -1.5);
  ctx.fillStyle = personFill;
  ctx.fill(person, 'evenodd');
  ctx.restore();

  return ctx.getImageData(0, 0, canvasSize, canvasSize);
}

function addMarkerLayers(map: any, dark: boolean) {
  const dotGeo = {
    type: 'FeatureCollection' as const,
    features: HERO_DOTS.map(([lng, lat]) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [lng, lat] },
      properties: {},
    })),
  };

  const tagGeo = {
    type: 'FeatureCollection' as const,
    features: HERO_TAGS.map(t => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [t.lng, t.lat] },
      properties: { text: t.text },
    })),
  };

  // Clean up
  ['hero-tags', 'hero-markers-dot', 'hero-markers-pulse'].forEach(id => {
    if (map.getLayer(id)) map.removeLayer(id);
  });
  ['hero-dots', 'hero-tags'].forEach(id => {
    if (map.getSource(id)) map.removeSource(id);
  });

  // Register tag icon image
  const tagFill = dark ? 'rgba(140, 140, 150, 0.35)' : 'rgba(160, 160, 170, 0.35)';
  const tagStroke = dark ? 'rgba(160, 160, 170, 0.5)' : 'rgba(130, 130, 140, 0.5)';
  const personColor = dark ? '#238551' : '#238551';
  if (map.hasImage('bp-tag')) map.removeImage('bp-tag');
  map.addImage('bp-tag', createTagImage(96, tagFill, tagStroke, personColor), { pixelRatio: 2 });

  map.addSource('hero-dots', { type: 'geojson', data: dotGeo });
  map.addSource('hero-tags', { type: 'geojson', data: tagGeo });

  // Dot markers — outer ring
  map.addLayer({
    id: 'hero-markers-pulse',
    type: 'circle',
    source: 'hero-dots',
    paint: {
      'circle-radius': 8,
      'circle-color': dark ? 'rgba(99, 102, 241, 0.15)' : 'rgba(99, 102, 241, 0.12)',
      'circle-stroke-width': 1,
      'circle-stroke-color': dark ? 'rgba(99, 102, 241, 0.3)' : 'rgba(99, 102, 241, 0.25)',
    },
  });

  // Dot markers — inner dot
  map.addLayer({
    id: 'hero-markers-dot',
    type: 'circle',
    source: 'hero-dots',
    paint: {
      'circle-radius': 3,
      'circle-color': dark ? '#818cf8' : '#6366f1',
      'circle-stroke-width': 1,
      'circle-stroke-color': dark ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.7)',
    },
  });

  // Tag icon + text labels
  map.addLayer({
    id: 'hero-tags',
    type: 'symbol',
    source: 'hero-tags',
    layout: {
      'icon-image': 'bp-tag',
      'icon-size': 0.65,
      'icon-anchor': 'bottom',
      'icon-offset': [0, 4],
      'text-field': ['get', 'text'],
      'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
      'text-size': 11,
      'text-offset': [0, -2.8],
      'text-anchor': 'bottom',
      'text-allow-overlap': true,
      'icon-allow-overlap': true,
    },
    paint: {
      'text-color': dark ? 'rgba(200, 205, 255, 0.75)' : 'rgba(50, 60, 100, 0.7)',
      'text-halo-color': dark ? 'rgba(20, 20, 30, 0.85)' : 'rgba(255, 255, 255, 0.85)',
      'text-halo-width': 1.5,
    },
  });
}

function HeroMap({ darkMode }: { darkMode: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const styleUrl = darkMode ? BASEMAP_DARK : BASEMAP_LIGHT;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapInstanceRef.current) return;

    import('maplibre-gl').then(({ Map }) => {
      const map = new Map({
        container,
        style: styleUrl,
        center: [20, 30],
        zoom: 2.5,
        interactive: false,
        attributionControl: false,
        renderWorldCopies: true,
      });

      mapInstanceRef.current = map;

      map.on('load', () => {
        // Hide all text labels & add markers
        map.getStyle().layers?.forEach((layer: any) => {
          if (layer.type === 'symbol') {
            map.setLayoutProperty(layer.id, 'visibility', 'none');
          }
        });
        addMarkerLayers(map, darkMode);

        const spin = () => {
          const center = map.getCenter();
          map.easeTo({
            center: [center.lng + 20, center.lat],
            duration: 20000,
            easing: (t: number) => t,
          });
        };
        map.on('moveend', spin);
        spin();
      });
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setStyle(styleUrl);
    map.once('style.load', () => {
      map.getStyle().layers?.forEach((layer: any) => {
        if (layer.type === 'symbol') {
          map.setLayoutProperty(layer.id, 'visibility', 'none');
        }
      });
      addMarkerLayers(map, darkMode);
    });
  }, [darkMode, styleUrl]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}

// ============================================================================
// SEARCH TRIGGER — Opens the global search modal (Ctrl+K)
// ============================================================================

function SearchTrigger({ darkMode }: { darkMode: boolean }) {
  const ws = useWorkspace();
  return (
    <div className={s.searchWrap}>
      <div
        className={`${s.searchBar} ${dm(darkMode)}`}
        onClick={() => ws.openGlobalSearch()}
        style={{ cursor: 'pointer' }}
        role="button"
        tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') ws.openGlobalSearch(); }}
      >
        <Search size={18} className={`${s.searchIcon} ${dm(darkMode)}`} />
        <span className={`${s.searchInput} ${dm(darkMode)}`} style={{ opacity: 0.5, flex: 1 }}>
          Search apps, objects, files, or ask a question…
        </span>
        <div className={`${s.searchKbd} ${dm(darkMode)}`}><Command size={11} /> K</div>
      </div>
    </div>
  );
}

// ============================================================================
// MODULE CARD
// ============================================================================

function ModuleCard({ icon: Icon, customIcon, title, description, color, onClick, stats, darkMode, delayClass }: {
  icon?: any; customIcon?: React.ReactNode; title: string; description: string; color: string;
  onClick: () => void; stats?: string; darkMode: boolean; delayClass?: string;
}) {
  return (
    <button onClick={onClick} className={`${s.moduleCard} ${dm(darkMode)} ${s.fadeIn} ${delayClass || ''}`} style={{ ['--mc-color' as any]: color }}>
      <div className={s.moduleCardGlow} style={{ background: `radial-gradient(circle, ${color}18, transparent)` }} />
      <div className={s.moduleCardHeader}>
        <div className={s.moduleCardIcon} style={{ background: `linear-gradient(135deg, ${color}22, ${color}0d)`, border: `1px solid ${color}28` }}>
          {customIcon ? <div style={{ color }}>{customIcon}</div> : Icon && <Icon size={22} style={{ color }} />}
        </div>
        <ArrowRight size={16} className={`${s.moduleCardArrow} ${dm(darkMode)}`} />
      </div>
      <div>
        <h3 className={`${s.moduleCardTitle} ${dm(darkMode)}`}>{title}</h3>
        <p className={`${s.moduleCardDesc} ${dm(darkMode)}`}>{description}</p>
      </div>
      {stats && <span className={s.moduleCardStats} style={{ color }}>{stats}</span>}
    </button>
  );
}

// ============================================================================
// VITAL METRIC
// ============================================================================

function VitalMetric({ label, value, icon: Icon, color, darkMode, delayClass }: {
  label: string; value: number | string; icon: any; color: string;
  darkMode: boolean; delayClass?: string;
}) {
  return (
    <div className={`${s.vitalCard} ${dm(darkMode)} ${s.fadeIn} ${delayClass || ''}`}>
      <div className={s.vitalIcon} style={{ background: `${color}12` }}><Icon size={18} style={{ color }} /></div>
      <div style={{ flex: 1 }}>
        <div className={`${s.vitalValue} ${dm(darkMode)}`}>{typeof value === 'number' ? value.toLocaleString() : value}</div>
        <div className={`${s.vitalLabel} ${dm(darkMode)}`}>{label}</div>
      </div>
    </div>
  );
}

// ============================================================================
// ONTOLOGY BAR
// ============================================================================

function OntologyBar({ types, darkMode }: { types: OntologyType[]; darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const total = types.reduce((sum, t) => sum + t.instance_count, 0);
  if (total === 0) return null;
  const sorted = [...types].sort((a, b) => b.instance_count - a.instance_count);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className={`${s.ontologyBarTrack} ${dm(darkMode)}`}>
        {sorted.map(t => <div key={t.id} className={s.ontologyBarSegment} style={{ width: `${(t.instance_count / total) * 100}%`, background: t.color || TYPE_COLORS[t.id] || '#607D8B' }} />)}
      </div>
      <div className={s.ontologyTags}>
        {sorted.slice(0, 8).map(t => {
          const color = t.color || TYPE_COLORS[t.id] || '#607D8B';
          return (
            <button key={t.id} onClick={() => openExplorer(t.display_name)} className={`${s.ontologyTag} ${dm(darkMode)}`}>
              <span className={s.ontologyDot} style={{ background: color }} />{t.display_name}<span className={s.ontologyTagCount}>{t.instance_count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// QUICK ACTION
// ============================================================================

function QuickAction({ icon: Icon, label, onClick, color, darkMode }: {
  icon: any; label: string; onClick: () => void; color: string; darkMode: boolean;
}) {
  return (
    <button onClick={onClick} className={`${s.quickAction} ${dm(darkMode)}`}
      onMouseEnter={e => { e.currentTarget.style.color = color; e.currentTarget.style.background = `${color}0c`; }}
      onMouseLeave={e => { e.currentTarget.style.color = ''; e.currentTarget.style.background = ''; }}>
      <Icon size={15} />{label}
    </button>
  );
}

// ============================================================================
// ACTIVITY ITEM
// ============================================================================

function ActivityItem({ event, darkMode }: { event: RecentEvent; darkMode: boolean }) {
  const iconMap: Record<string, any> = { object_created: Plus, object_updated: RefreshCw, link_created: Link2, pattern_detected: Lightbulb, action_proposed: Target, signal_processed: Zap };
  const colorMap: Record<string, string> = { object_created: COLORS.success, object_updated: COLORS.info, link_created: COLORS.accent, pattern_detected: COLORS.warning, action_proposed: COLORS.danger, signal_processed: COLORS.nerveCenter };
  const Icon = iconMap[event.type] || Activity;
  const color = colorMap[event.type] || '#607D8B';
  const ago = useMemo(() => { const d = Date.now() - new Date(event.timestamp).getTime(); if (d < 60000) return 'just now'; if (d < 3600000) return `${Math.floor(d / 60000)}m ago`; if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`; return `${Math.floor(d / 86400000)}d ago`; }, [event.timestamp]);
  return (
    <div className={`${s.activityItem} ${dm(darkMode)}`}>
      <div className={s.activityIcon} style={{ background: `${color}0f` }}><Icon size={13} style={{ color }} /></div>
      <div className={s.activityBody}>
        <div className={`${s.activityTitle} ${dm(darkMode)}`}>{event.title || event.object_name || (event.type ? event.type.replace(/_/g, ' ') : 'Event')}</div>
        {event.object_type && <div className={`${s.activityType} ${dm(darkMode)}`}>{event.object_type}</div>}
      </div>
      <span className={`${s.activityTime} ${dm(darkMode)}`}>{ago}</span>
    </div>
  );
}

// ============================================================================
// SECTION HEADER
// ============================================================================

function SectionHead({ title, icon: Icon, action, darkMode }: {
  title: string; icon?: any; action?: { label: string; onClick: () => void }; darkMode: boolean;
}) {
  return (
    <div className={s.sectionHead}>
      <div className={s.sectionTitle}>{Icon && <Icon size={14} className={`${s.sectionTitleIcon} ${dm(darkMode)}`} />}<h2 className={`${s.sectionTitleText} ${dm(darkMode)}`}>{title}</h2></div>
      {action && <button onClick={action.onClick} className={s.sectionAction}>{action.label}<ChevronRight size={13} /></button>}
    </div>
  );
}

// ============================================================================
// MAIN: WORKSPACE HOME
// ============================================================================

export default function WorkspaceHome() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const { health, types, events, loading } = useHomeData(user?.id);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const firstName = user?.firstName || 'Víctor';
  const pending = (health?.pending_actions || 0) + (health?.pending_ontology_proposals || 0);

  return (
    <div>
      {/* ═══════════════════ HERO ═══════════════════ */}
      <section className={`${s.hero} ${dm(darkMode)}`}>
        <div className={s.heroMap}><HeroMap darkMode={darkMode} /></div>
        <div className={`${s.heroFade} ${dm(darkMode)}`} />
        <div className={s.heroContent}>
          <h1 className={s.heroTitle}>{greeting}, {firstName}</h1>
          <p className={s.heroSub}>
            {loading ? 'Loading your workspace…' : (
              pending > 0
                ? `You have ${pending} pending item${pending > 1 ? 's' : ''} across your ontology`
                : 'Your operational workspace is up to date'
            )}
          </p>
          <SearchTrigger darkMode={darkMode} />
        </div>
      </section>

    <div className={s.root}>
      {/* ═══════════════════ VITALS ═══════════════════ */}
      {!loading && health && (
        <section className={s.vitalsGrid}>
          <VitalMetric label="Entities" value={health.total_objects} icon={Box} color={COLORS.nerveCenter} darkMode={darkMode} delayClass={s.delay1} />
          <VitalMetric label="Links" value={health.total_links} icon={Link2} color={COLORS.accent} darkMode={darkMode} delayClass={s.delay2} />
          <VitalMetric label="Patterns" value={health.total_patterns} icon={Lightbulb} color={COLORS.warning} darkMode={darkMode} delayClass={s.delay3} />
          <VitalMetric label="Pending" value={pending} icon={Bell} color={pending > 0 ? COLORS.danger : COLORS.success} darkMode={darkMode} delayClass={s.delay4} />
          <VitalMetric label="Types" value={types.length} icon={Layers} color={COLORS.canvas} darkMode={darkMode} delayClass={s.delay5} />
        </section>
      )}

      {loading && (
        <section className={s.vitalsGrid}>
          {[0,1,2,3,4].map(i => <div key={i} className={`${s.shimmer} ${dm(darkMode)}`} style={{ height: 66 }} />)}
        </section>
      )}

      {/* ═══════════════════ MODULES ═══════════════════ */}
      <section style={{ marginBottom: 36 }}>
        <SectionHead title="Workspace" icon={Layers} darkMode={darkMode} />
        <div className={s.modulesGrid}>
          <ModuleCard icon={Network} title="Graphs" color={COLORS.nerveCenter} description="Knowledge graph explorer. Visualize entities, relationships, and patterns." onClick={() => ws.openGraph()} stats={health ? `${health.total_objects} entities · ${health.total_links} links` : undefined} darkMode={darkMode} delayClass={s.delay1} />
          <ModuleCard icon={Network} title="Workflow Builder" color={COLORS.canvas} description="Visual workflow builder. Design, connect, and automate your business processes." onClick={() => ws.openWorkflows()} darkMode={darkMode} delayClass={s.delay2} />
          <ModuleCard customIcon={<DigitalTwinIcon size={22} />} title="Twin" color={COLORS.twin} description="Build and simulate digital twin models on an interactive canvas." onClick={() => ws.openTwin()} darkMode={darkMode} delayClass={s.delay3} />
          <ModuleCard icon={FolderOpen} title="Files" color={COLORS.files} description="File & folder organizer. Manage documents, imports, and exports in one place." onClick={() => ws.openFiles()} darkMode={darkMode} delayClass={s.delay4} />
          <ModuleCard icon={Cuboid} title="Model Manager" color={COLORS.model} description="Ontology model builder. Create, version, and manage your data schemas." onClick={() => ws.openModel()} darkMode={darkMode} delayClass={s.delay5} />
          <ModuleCard icon={Brain} title="AI Studio" color={COLORS.aiStudio} description="Your AI astronauts. Configure assistants, review suggestions, train agents." onClick={() => ws.openTab({ id: 'ai-studio', type: 'ai-studio', label: 'AI Studio' })} darkMode={darkMode} delayClass={s.delay6} />
          <ModuleCard icon={Plug} title="Data Connection" color={COLORS.integrations} description="Connected services. Manage data sources, webhooks, and sync pipelines." onClick={() => ws.openIntegrations()} darkMode={darkMode} delayClass={s.delay7} />
        </div>
      </section>

      {/* ═══════════════════ ONTOLOGY ═══════════════════ */}
      {types.length > 0 && (
        <section className={s.ontologySection}>
          <SectionHead title="Ontology" icon={Cpu} action={{ label: 'View all', onClick: () => ws.openExplorer() }} darkMode={darkMode} />
          <div className={`${s.ontologyBox} ${dm(darkMode)}`}><OntologyBar types={types} darkMode={darkMode} /></div>
        </section>
      )}

      {/* ═══════════════════ BOTTOM ═══════════════════ */}
      <div className={`${s.bottomGrid} ${events.length > 0 ? s.twoCol : s.oneCol}`}>
        <section>
          <SectionHead title="Quick Actions" icon={Zap} darkMode={darkMode} />
          <div className={`${s.bottomBox} ${dm(darkMode)}`}>
            <QuickAction icon={Search} label="Open Explorer" onClick={() => ws.openExplorer()} color={COLORS.accent} darkMode={darkMode} />
            <QuickAction icon={Network} label="Open Graph" onClick={() => ws.openGraph()} color={COLORS.nerveCenter} darkMode={darkMode} />
            <QuickAction icon={Target} label="Twin" onClick={() => ws.openTwin()} color={COLORS.twin} darkMode={darkMode} />
            <QuickAction icon={FolderOpen} label="Open Files" onClick={() => ws.openFiles()} color={COLORS.files} darkMode={darkMode} />
            <QuickAction icon={Cuboid} label="Model Manager" onClick={() => ws.openModel()} color={COLORS.model} darkMode={darkMode} />
            <QuickAction icon={Plus} label="Create Entity" onClick={() => ws.openGraph()} color={COLORS.success} darkMode={darkMode} />
          </div>
        </section>

        {events.length > 0 && (
          <section>
            <SectionHead title="Recent Activity" icon={Activity} action={{ label: 'View all', onClick: () => ws.openGraph() }} darkMode={darkMode} />
            <div className={`${s.activityBox} ${dm(darkMode)}`}>
              {events.map((ev, i) => <ActivityItem key={ev.id || i} event={ev} darkMode={darkMode} />)}
            </div>
          </section>
        )}
      </div>
    </div>
    </div>
  );
}
