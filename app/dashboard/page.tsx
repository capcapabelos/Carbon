// ═══════════════════════════════════════════════════════════════════
// app/dashboard/page.tsx — v3.0 (Foundry Hero + CSS Modules)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  Network, Zap, Brain, Plug, Search, ArrowRight,
  Activity, Clock, Plus, ChevronRight, Layers,
  Target, Cpu, Box, Sparkles, Bell, Link2, Globe,
  RefreshCw, Command, Lightbulb, FolderOpen, Cuboid,
} from 'lucide-react';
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

/** Picks 'dark' or 'light' class variant */
const dm = (dark: boolean) => dark ? s.dark : s.light;

/** Scattered accent circles — matches Foundry's decorative nodes */
const ACCENT_DOTS = [
  { top: '12%', left: '18%', size: 10, opacity: 0.25, delay: 0 },
  { top: '22%', left: '78%', size: 14, opacity: 0.15, delay: 1.2 },
  { top: '55%', left: '85%', size: 8,  opacity: 0.2,  delay: 2.5 },
  { top: '68%', left: '12%', size: 12, opacity: 0.12, delay: 0.8 },
  { top: '35%', left: '92%', size: 6,  opacity: 0.3,  delay: 3.0 },
  { top: '8%',  left: '55%', size: 8,  opacity: 0.18, delay: 1.8 },
  { top: '75%', left: '65%', size: 10, opacity: 0.1,  delay: 4.0 },
  { top: '18%', left: '38%', size: 7,  opacity: 0.22, delay: 0.5 },
  { top: '45%', left: '8%',  size: 11, opacity: 0.14, delay: 2.0 },
  { top: '60%', left: '42%', size: 6,  opacity: 0.2,  delay: 3.5 },
];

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

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) { openExplorer(query.trim()); setQuery(''); }
  };

  return (
    <form onSubmit={submit} className={s.searchWrap}>
      <div className={`${s.searchBar} ${dm(darkMode)}`}>
        <Search size={18} className={`${s.searchIcon} ${dm(darkMode)}`} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search entities, types, properties, or ask a question…"
          spellCheck={false}
          className={`${s.searchInput} ${dm(darkMode)}`}
        />
        <div className={`${s.searchKbd} ${dm(darkMode)}`}>
          <Command size={11} /> K
        </div>
      </div>
    </form>
  );
}

// ============================================================================
// MODULE CARD
// ============================================================================

function ModuleCard({ icon: Icon, title, description, color, onClick, stats, darkMode, delayClass }: {
  icon: any; title: string; description: string; color: string;
  onClick: () => void; stats?: string; darkMode: boolean; delayClass?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`${s.moduleCard} ${dm(darkMode)} ${s.fadeIn} ${delayClass || ''}`}
      style={{ ['--mc-color' as any]: color }}
    >
      <div
        className={s.moduleCardGlow}
        style={{ background: `radial-gradient(circle, ${color}18, transparent)` }}
      />
      <div className={s.moduleCardHeader}>
        <div
          className={s.moduleCardIcon}
          style={{
            background: `linear-gradient(135deg, ${color}22, ${color}0d)`,
            border: `1px solid ${color}28`,
          }}
        >
          <Icon size={22} style={{ color }} />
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
      <div className={s.vitalIcon} style={{ background: `${color}12` }}>
        <Icon size={18} style={{ color }} />
      </div>
      <div style={{ flex: 1 }}>
        <div className={`${s.vitalValue} ${dm(darkMode)}`}>
          {typeof value === 'number' ? value.toLocaleString() : value}
        </div>
        <div className={`${s.vitalLabel} ${dm(darkMode)}`}>{label}</div>
      </div>
    </div>
  );
}

// ============================================================================
// ONTOLOGY TYPE BAR
// ============================================================================

function OntologyBar({ types, darkMode }: { types: OntologyType[]; darkMode: boolean }) {
  const { openExplorer } = useWorkspace();
  const total = types.reduce((sum, t) => sum + t.instance_count, 0);
  if (total === 0) return null;
  const sorted = [...types].sort((a, b) => b.instance_count - a.instance_count);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className={`${s.ontologyBarTrack} ${dm(darkMode)}`}>
        {sorted.map(t => (
          <div
            key={t.id}
            className={s.ontologyBarSegment}
            style={{
              width: `${(t.instance_count / total) * 100}%`,
              background: t.color || TYPE_COLORS[t.id] || '#607D8B',
            }}
          />
        ))}
      </div>
      <div className={s.ontologyTags}>
        {sorted.slice(0, 8).map(t => {
          const color = t.color || TYPE_COLORS[t.id] || '#607D8B';
          return (
            <button
              key={t.id}
              onClick={() => openExplorer(t.display_name)}
              className={`${s.ontologyTag} ${dm(darkMode)}`}
            >
              <span className={s.ontologyDot} style={{ background: color }} />
              {t.display_name}
              <span className={s.ontologyTagCount}>{t.instance_count}</span>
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
    <button
      onClick={onClick}
      className={`${s.quickAction} ${dm(darkMode)}`}
      onMouseEnter={e => { e.currentTarget.style.color = color; e.currentTarget.style.background = `${color}0c`; }}
      onMouseLeave={e => { e.currentTarget.style.color = ''; e.currentTarget.style.background = ''; }}
    >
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
    <div className={`${s.activityItem} ${dm(darkMode)}`}>
      <div className={s.activityIcon} style={{ background: `${color}0f` }}>
        <Icon size={13} style={{ color }} />
      </div>
      <div className={s.activityBody}>
        <div className={`${s.activityTitle} ${dm(darkMode)}`}>
          {event.title || event.object_name || (event.type ? event.type.replace(/_/g, ' ') : 'Event')}
        </div>
        {event.object_type && (
          <div className={`${s.activityType} ${dm(darkMode)}`}>{event.object_type}</div>
        )}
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
      <div className={s.sectionTitle}>
        {Icon && <Icon size={14} className={`${s.sectionTitleIcon} ${dm(darkMode)}`} />}
        <h2 className={`${s.sectionTitleText} ${dm(darkMode)}`}>{title}</h2>
      </div>
      {action && (
        <button onClick={action.onClick} className={s.sectionAction}>
          {action.label}<ChevronRight size={13} />
        </button>
      )}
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

  const firstName = user?.firstName || 'there';
  const pending = (health?.pending_actions || 0) + (health?.pending_ontology_proposals || 0);

  return (
    <div>
      {/* ═══════════════════ HERO — Foundry Grid (outside .root for full bleed) ═══════════════════ */}
      <section className={`${s.hero} ${dm(darkMode)}`}>
        <div className={s.heroGrid} />
        <div className={s.heroNodes} />
        <div className={s.heroAccentDots}>
          {ACCENT_DOTS.map((dot, i) => (
            <div key={i} className={s.heroAccentDot} style={{
              top: dot.top, left: dot.left, width: dot.size, height: dot.size,
              background: darkMode
                ? `rgba(100, 160, 240, ${dot.opacity})`
                : `rgba(80, 120, 200, ${dot.opacity})`,
              animationDelay: `${dot.delay}s`,
            }} />
          ))}
        </div>
        <div className={s.heroGlow} />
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
          <OmniSearch darkMode={darkMode} />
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
          {[0,1,2,3,4].map(i => (
            <div key={i} className={`${s.shimmer} ${dm(darkMode)}`} style={{ height: 66 }} />
          ))}
        </section>
      )}

      {/* ═══════════════════ MODULES ═══════════════════ */}
      <section style={{ marginBottom: 36 }}>
        <SectionHead title="Workspace" icon={Layers} darkMode={darkMode} />
        <div className={s.modulesGrid}>
          <ModuleCard icon={Network} title="Nerve Center" color={COLORS.nerveCenter}
            description="Knowledge graph explorer. Visualize entities, relationships, and patterns."
            onClick={() => ws.openGraph()}
            stats={health ? `${health.total_objects} entities · ${health.total_links} links` : undefined}
            darkMode={darkMode} delayClass={s.delay1} />
          <ModuleCard icon={Globe} title="Globe" color="#26A69A"
            description="Geographic visualization. See your locatable entities on an interactive 3D globe."
            onClick={() => ws.openGlobe()}
            darkMode={darkMode} delayClass={s.delay2} />
          <ModuleCard icon={Network} title="Canvas" color="#BF5AF2"
            description="Visual workflow builder. Design, connect, and automate your business processes."
            onClick={() => ws.openWorkflows()}
            darkMode={darkMode} delayClass={s.delay3} />
          <ModuleCard icon={FolderOpen} title="Files" color={COLORS.files}
            description="File & folder organizer. Manage documents, imports, and exports in one place."
            onClick={() => ws.openFiles()}
            darkMode={darkMode} delayClass={s.delay4} />
          <ModuleCard icon={Cuboid} title="Model Manager" color={COLORS.model}
            description="Ontology model builder. Create, version, and manage your data schemas."
            onClick={() => ws.openModel()}
            darkMode={darkMode} delayClass={s.delay5} />
          <ModuleCard icon={Brain} title="AI Studio" color={COLORS.aiStudio}
            description="Your AI astronauts. Configure assistants, review suggestions, train agents."
            onClick={() => ws.openTab({ id: 'ai-studio', type: 'ai-studio', label: 'AI Studio' })}
            darkMode={darkMode} delayClass={s.delay6} />
          <ModuleCard icon={Plug} title="Data Connection" color={COLORS.integrations}
            description="Connected services. Manage data sources, webhooks, and sync pipelines."
            onClick={() => ws.openIntegrations()}
            darkMode={darkMode} delayClass={s.delay7} />
        </div>
      </section>

      {/* ═══════════════════ ONTOLOGY ═══════════════════ */}
      {types.length > 0 && (
        <section className={s.ontologySection}>
          <SectionHead title="Ontology" icon={Cpu}
            action={{ label: 'View all', onClick: () => ws.openExplorer() }}
            darkMode={darkMode} />
          <div className={`${s.ontologyBox} ${dm(darkMode)}`}>
            <OntologyBar types={types} darkMode={darkMode} />
          </div>
        </section>
      )}

      {/* ═══════════════════ BOTTOM: ACTIONS + ACTIVITY ═══════════════════ */}
      <div className={`${s.bottomGrid} ${events.length > 0 ? s.twoCol : s.oneCol}`}>
        <section>
          <SectionHead title="Quick Actions" icon={Zap} darkMode={darkMode} />
          <div className={`${s.bottomBox} ${dm(darkMode)}`}>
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
            <div className={`${s.activityBox} ${dm(darkMode)}`}>
              {events.map((ev, i) => (
                <ActivityItem key={ev.id || i} event={ev} darkMode={darkMode} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
    </div>
  );
}