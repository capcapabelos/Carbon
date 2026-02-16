// ═══════════════════════════════════════════════════════════════════
// app/dashboard/page.tsx — v2.1 (Workspace Home Tab)
// ═══════════════════════════════════════════════════════════════════
// CHANGE: Added Files + Model Manager cards, uses new ws.openFiles()
//         and ws.openModel() from WorkspaceShell v2.0
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  Network, Zap, Brain, Plug, Search, ArrowRight,
  Activity, Clock, Plus, ChevronRight, Layers,
  Target, Cpu, Box, Sparkles, Bell, Link2, Globe,
  RefreshCw, Command, Lightbulb, X, Eye,
  FolderOpen, Cuboid,
} from 'lucide-react';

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

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

const COLORS: Record<string, string> = {
  nerveCenter: '#06B6D4', workflows: '#30D158', aiStudio: '#FF2D92',
  integrations: '#FF9500', canvas: '#BF5AF2', accent: '#6366f1',
  success: '#22c55e', warning: '#f59e0b', danger: '#ef4444', info: '#3b82f6',
  files: '#4FC3F7', model: '#FF6B6B',
};

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#7E57C2', asset: '#29B6F6', project: '#9CCC65',
};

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
// OMNI SEARCH
// ============================================================================

function OmniSearch({ darkMode }: { darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) { openExplorer(query.trim()); setQuery(''); }
  };

  return (
    <form onSubmit={submit} style={{ width: '100%', maxWidth: 680, margin: '0 auto' }}>
      <div style={{
        position: 'relative', display: 'flex', alignItems: 'center',
        background: focused
          ? darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'
          : darkMode ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.025)',
        border: `1px solid ${focused
          ? darkMode ? 'rgba(99,102,241,0.4)' : 'rgba(99,102,241,0.35)'
          : darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
        borderRadius: 14, padding: '0 18px', height: 52,
        transition: `all 0.25s ${EASE}`,
        boxShadow: focused
          ? `0 0 0 3px ${darkMode ? 'rgba(99,102,241,0.12)' : 'rgba(99,102,241,0.08)'}`
          : 'none',
      }}>
        <Search size={18} style={{
          color: focused ? COLORS.accent : (darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)'),
          transition: `color 0.2s ${EASE}`, flexShrink: 0,
        }} />
        <input value={query} onChange={e => setQuery(e.target.value)}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          placeholder="Search entities, types, properties, or ask a question…"
          spellCheck={false}
          style={{
            flex: 1, background: 'transparent', border: 'none', outline: 'none',
            fontSize: 14.5, fontWeight: 400, letterSpacing: '-0.01em',
            color: darkMode ? '#f0f0f0' : '#1d1d1f', padding: '0 14px', fontFamily: 'inherit',
          }} />
        <div style={{
          display: 'flex', alignItems: 'center', gap: 4, padding: '3px 7px', borderRadius: 7,
          background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)',
          fontSize: 11.5, fontWeight: 500, fontFamily: 'monospace', flexShrink: 0,
          color: darkMode ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)',
        }}>
          <Command size={11} /> K
        </div>
      </div>
    </form>
  );
}

// ============================================================================
// MODULE CARD
// ============================================================================

function ModuleCard({ icon: Icon, title, description, color, onClick, stats, darkMode, delay = 0 }: {
  icon: any; title: string; description: string; color: string;
  onClick: () => void; stats?: string; darkMode: boolean; delay?: number;
}) {
  const [h, setH] = useState(false);

  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      style={{
        position: 'relative', display: 'flex', flexDirection: 'column', gap: 14,
        padding: 22, borderRadius: 18, width: '100%', textAlign: 'left',
        border: `1px solid ${h ? `${color}35` : (darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)')}`,
        background: h
          ? darkMode ? `linear-gradient(135deg, ${color}10, ${color}05)` : `linear-gradient(135deg, ${color}06, ${color}03)`
          : darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.55)',
        cursor: 'pointer', transition: `all 0.3s ${EASE}`,
        transform: h ? 'translateY(-3px)' : 'translateY(0)',
        boxShadow: h ? `0 10px 32px ${color}12, 0 0 0 1px ${color}18` : '0 1px 2px rgba(0,0,0,0.03)',
        animation: `wsFadeSlideUp 0.45s ${EASE} ${delay}s both`, overflow: 'hidden',
        fontFamily: 'inherit',
      }}>
      <div style={{
        position: 'absolute', top: -36, right: -36, width: 100, height: 100,
        borderRadius: '50%', background: `radial-gradient(circle, ${color}18, transparent)`,
        opacity: h ? 1 : 0, transition: `opacity 0.35s ${EASE}`, pointerEvents: 'none',
      }} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{
          width: 44, height: 44, borderRadius: 13,
          background: `linear-gradient(135deg, ${color}22, ${color}0d)`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: `1px solid ${color}28`,
        }}>
          <Icon size={22} style={{ color }} />
        </div>
        <ArrowRight size={16} style={{
          color: h ? color : (darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'),
          transform: h ? 'translateX(3px)' : 'translateX(0)',
          transition: `all 0.25s ${EASE}`,
        }} />
      </div>
      <div>
        <h3 style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.02em',
          color: darkMode ? '#f0f0f0' : '#1d1d1f', margin: 0 }}>{title}</h3>
        <p style={{ fontSize: 12.5, fontWeight: 400, margin: '5px 0 0', lineHeight: 1.4,
          color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.4)' }}>{description}</p>
      </div>
      {stats && <span style={{ fontSize: 11.5, fontWeight: 500, color, opacity: 0.8 }}>{stats}</span>}
    </button>
  );
}

// ============================================================================
// VITAL METRIC
// ============================================================================

function VitalMetric({ label, value, icon: Icon, color, darkMode, delay = 0 }: {
  label: string; value: number | string; icon: any; color: string; darkMode: boolean; delay?: number;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12, padding: '14px 18px', borderRadius: 14,
      background: darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.45)',
      border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
      animation: `wsFadeSlideUp 0.4s ${EASE} ${delay}s both`,
    }}>
      <div style={{
        width: 38, height: 38, borderRadius: 11, background: `${color}12`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>
        <Icon size={18} style={{ color }} />
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.03em',
          color: darkMode ? '#f5f5f7' : '#1d1d1f', lineHeight: 1 }}>
          {typeof value === 'number' ? value.toLocaleString() : value}
        </div>
        <div style={{ fontSize: 11, fontWeight: 500, marginTop: 2, textTransform: 'uppercase',
          letterSpacing: '0.05em', color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)' }}>
          {label}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// ONTOLOGY TYPE BAR
// ============================================================================

function OntologyBar({ types, darkMode }: { types: OntologyType[]; darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const total = types.reduce((s, t) => s + t.instance_count, 0);
  if (total === 0) return null;
  const sorted = [...types].sort((a, b) => b.instance_count - a.instance_count);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{
        display: 'flex', height: 7, borderRadius: 4, overflow: 'hidden',
        background: darkMode ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.025)',
      }}>
        {sorted.map(t => {
          const pct = (t.instance_count / total) * 100;
          return (
            <div key={t.id} style={{
              width: `${pct}%`, background: t.color || TYPE_COLORS[t.id] || '#607D8B',
              minWidth: pct > 0 ? 3 : 0, transition: `width 0.5s ${EASE}`,
            }} />
          );
        })}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {sorted.slice(0, 8).map(t => {
          const color = t.color || TYPE_COLORS[t.id] || '#607D8B';
          return (
            <button key={t.id} onClick={() => openExplorer(t.display_name)}
              style={{
                display: 'flex', alignItems: 'center', gap: 5, padding: '4px 9px', borderRadius: 7,
                border: `1px solid ${darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)'}`,
                background: 'transparent', cursor: 'pointer', fontSize: 11.5, fontWeight: 500,
                color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)',
                transition: `all 0.15s ${EASE}`, fontFamily: 'inherit',
              }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 }} />
              {t.display_name}
              <span style={{ opacity: 0.45 }}>{t.instance_count}</span>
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
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 9, padding: '9px 14px', borderRadius: 10,
        border: `1px solid ${h ? `${color}35` : (darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)')}`,
        background: h ? `${color}0c` : 'transparent', cursor: 'pointer', fontSize: 12.5,
        fontWeight: 500, fontFamily: 'inherit', whiteSpace: 'nowrap',
        color: h ? color : (darkMode ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)'),
        transition: `all 0.15s ${EASE}`,
      }}>
      <Icon size={15} />{label}
    </button>
  );
}

// ============================================================================
// ACTIVITY ITEM
// ============================================================================

function ActivityItem({ event, darkMode }: { event: RecentEvent; darkMode: boolean }) {
  const iconMap: Record<string, any> = {
    object_created: Plus, object_updated: RefreshCw, link_created: Link2,
    pattern_detected: Lightbulb, action_proposed: Target, signal_processed: Zap,
  };
  const colorMap: Record<string, string> = {
    object_created: COLORS.success, object_updated: COLORS.info,
    link_created: COLORS.accent, pattern_detected: COLORS.warning,
    action_proposed: COLORS.danger, signal_processed: COLORS.nerveCenter,
  };
  const Icon = iconMap[event.type] || Activity;
  const color = colorMap[event.type] || '#607D8B';

  const ago = useMemo(() => {
    const d = Date.now() - new Date(event.timestamp).getTime();
    if (d < 60000) return 'just now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
    return `${Math.floor(d / 86400000)}d ago`;
  }, [event.timestamp]);

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 11, padding: '9px 0',
      borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.025)'}`,
    }}>
      <div style={{
        width: 30, height: 30, borderRadius: 8, background: `${color}0f`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>
        <Icon size={13} style={{ color }} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 12.5, fontWeight: 500, color: darkMode ? '#ddd' : '#1d1d1f',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {event.title || event.object_name || (event.type ? event.type.replace(/_/g, ' ') : 'Event')}
        </div>
        {event.object_type && (
          <div style={{ fontSize: 10.5, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)', marginTop: 1 }}>
            {event.object_type}
          </div>
        )}
      </div>
      <span style={{
        fontSize: 10.5, fontWeight: 500, flexShrink: 0,
        color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
      }}>{ago}</span>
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
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        {Icon && <Icon size={14} style={{ color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)' }} />}
        <h2 style={{
          fontSize: 13, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase',
          color: darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)', margin: 0,
        }}>{title}</h2>
      </div>
      {action && (
        <button onClick={action.onClick} style={{
          display: 'flex', alignItems: 'center', gap: 3, background: 'none', border: 'none',
          cursor: 'pointer', fontSize: 11.5, fontWeight: 500, color: COLORS.accent, fontFamily: 'inherit',
        }}>{action.label}<ChevronRight size={13} /></button>
      )}
    </div>
  );
}

// ============================================================================
// SHIMMER
// ============================================================================

function Shimmer({ height, darkMode }: { height: number; darkMode: boolean }) {
  return (
    <div style={{
      height, borderRadius: 14,
      backgroundImage: `linear-gradient(90deg, ${
        darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)'
      } 25%, ${
        darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'
      } 50%, ${
        darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)'
      } 75%)`,
      backgroundSize: '200% 100%',
      animation: 'wsShimmer 1.5s ease infinite',
    }} />
  );
}

// ============================================================================
// MAIN: WORKSPACE HOME
// ============================================================================

export default function WorkspaceHome() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const { health, types, events, loading, refetch } = useHomeData(user?.id);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const firstName = user?.firstName || 'there';
  const pending = (health?.pending_actions || 0) + (health?.pending_ontology_proposals || 0);

  return (
    <>
      <style>{`
        @keyframes wsFadeSlideUp {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes wsShimmer {
          0% { background-position: -200% 0; }
          100% { background-position: 200% 0; }
        }
      `}</style>

      <div style={{
        maxWidth: 1320, margin: '0 auto', padding: '0 24px 80px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
      }}>
        {/* ═══ HERO ═══ */}
        <section style={{
          textAlign: 'center', padding: '40px 0 36px',
          animation: `wsFadeSlideUp 0.5s ${EASE} both`,
        }}>
          <h1 style={{
            fontSize: 30, fontWeight: 700, letterSpacing: '-0.04em',
            color: darkMode ? '#f5f5f7' : '#1d1d1f', margin: 0,
          }}>
            {greeting}, {firstName}
          </h1>
          <p style={{
            fontSize: 14.5, fontWeight: 400, margin: '7px 0 28px',
            color: darkMode ? 'rgba(255,255,255,0.38)' : 'rgba(0,0,0,0.38)',
          }}>
            {loading ? 'Loading your workspace…' : (
              pending > 0
                ? `You have ${pending} pending item${pending > 1 ? 's' : ''} across your ontology`
                : 'Your operational workspace is up to date'
            )}
          </p>
          <OmniSearch darkMode={darkMode} />
        </section>

        {/* ═══ VITALS ═══ */}
        {!loading && health && (
          <section style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 10, marginBottom: 36,
          }}>
            <VitalMetric label="Entities" value={health.total_objects} icon={Box} color={COLORS.nerveCenter} darkMode={darkMode} delay={0.05} />
            <VitalMetric label="Links" value={health.total_links} icon={Link2} color={COLORS.accent} darkMode={darkMode} delay={0.1} />
            <VitalMetric label="Patterns" value={health.total_patterns} icon={Lightbulb} color={COLORS.warning} darkMode={darkMode} delay={0.15} />
            <VitalMetric label="Pending" value={pending} icon={Bell} color={pending > 0 ? COLORS.danger : COLORS.success} darkMode={darkMode} delay={0.2} />
            <VitalMetric label="Types" value={types.length} icon={Layers} color={COLORS.canvas} darkMode={darkMode} delay={0.25} />
          </section>
        )}

        {loading && (
          <section style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 10, marginBottom: 36,
          }}>
            {[0,1,2,3,4].map(i => <Shimmer key={i} height={66} darkMode={darkMode} />)}
          </section>
        )}

        {/* ═══ MODULES ═══ */}
        <section style={{ marginBottom: 36 }}>
          <SectionHead title="Workspace" icon={Layers} darkMode={darkMode} />
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14,
          }}>
            <ModuleCard
              icon={Network} title="Nerve Center" color={COLORS.nerveCenter}
              description="Knowledge graph explorer. Visualize entities, relationships, and patterns."
              onClick={() => ws.openGraph()}
              stats={health ? `${health.total_objects} entities · ${health.total_links} links` : undefined}
              darkMode={darkMode} delay={0.05}
            />
            <ModuleCard
              icon={Globe} title="Globe" color="#26A69A"
              description="Geographic visualization. See your locatable entities on an interactive 3D globe."
              onClick={() => ws.openGlobe()}
              darkMode={darkMode} delay={0.08}
            />
            <ModuleCard
              icon={Network} title="Canvas" color="#BF5AF2"
              description="Visual workflow builder. Design, connect, and automate your business processes."
              onClick={() => ws.openWorkflows()}
              darkMode={darkMode} delay={0.1}
            />
            <ModuleCard
              icon={FolderOpen} title="Files" color={COLORS.files}
              description="File & folder organizer. Manage documents, imports, and exports in one place."
              onClick={() => ws.openFiles()}
              darkMode={darkMode} delay={0.12}
            />
            <ModuleCard
              icon={Cuboid} title="Model Manager" color={COLORS.model}
              description="Ontology model builder. Create, version, and manage your data schemas."
              onClick={() => ws.openModel()}
              darkMode={darkMode} delay={0.14}
            />
            <ModuleCard
              icon={Brain} title="AI Studio" color={COLORS.aiStudio}
              description="Your AI astronauts. Configure assistants, review suggestions, train agents."
              onClick={() => ws.openTab({ id: 'ai-studio', type: 'ai-studio', label: 'AI Studio' })}
              darkMode={darkMode} delay={0.16}
            />
            <ModuleCard
              icon={Plug} title="Data Connection" color={COLORS.integrations}
              description="Connected services. Manage data sources, webhooks, and sync pipelines."
              onClick={() => ws.openIntegrations()}
              darkMode={darkMode} delay={0.18}
            />
          </div>
        </section>

        {/* ═══ ONTOLOGY DISTRIBUTION ═══ */}
        {types.length > 0 && (
          <section style={{ marginBottom: 36 }}>
            <SectionHead title="Ontology" icon={Cpu}
              action={{ label: 'View all', onClick: () => ws.openExplorer() }}
              darkMode={darkMode} />
            <div style={{
              padding: 20, borderRadius: 16,
              background: darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.45)',
              border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
            }}>
              <OntologyBar types={types} darkMode={darkMode} />
            </div>
          </section>
        )}

        {/* ═══ TWO-COLUMN: QUICK ACTIONS + ACTIVITY ═══ */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: events.length > 0 ? '1fr 1.3fr' : '1fr',
          gap: 20,
        }}>
          <section>
            <SectionHead title="Quick Actions" icon={Zap} darkMode={darkMode} />
            <div style={{
              display: 'flex', flexDirection: 'column', gap: 6,
              padding: 16, borderRadius: 16,
              background: darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.45)',
              border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
            }}>
              <QuickAction icon={Search} label="Open Explorer" onClick={() => ws.openExplorer()} color={COLORS.accent} darkMode={darkMode} />
              <QuickAction icon={Network} label="Open Graph" onClick={() => ws.openGraph()} color={COLORS.nerveCenter} darkMode={darkMode} />
              <QuickAction icon={FolderOpen} label="Open Files" onClick={() => ws.openFiles()} color={COLORS.files} darkMode={darkMode} />
              <QuickAction icon={Cuboid} label="Model Manager" onClick={() => ws.openModel()} color={COLORS.model} darkMode={darkMode} />
              <QuickAction icon={Plus} label="Create Entity" onClick={() => ws.openGraph()} color={COLORS.success} darkMode={darkMode} />
              <QuickAction icon={Sparkles} label="Ask AI" onClick={() => ws.togglePanel('ai')} color={COLORS.aiStudio} darkMode={darkMode} />
            </div>
          </section>

          {events.length > 0 && (
            <section>
              <SectionHead title="Recent Activity" icon={Activity}
                action={{ label: 'View all', onClick: () => ws.openGraph() }}
                darkMode={darkMode} />
              <div style={{
                padding: '8px 16px', borderRadius: 16,
                background: darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.45)',
                border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
              }}>
                {events.map((ev, i) => (
                  <ActivityItem key={ev.id || i} event={ev} darkMode={darkMode} />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}