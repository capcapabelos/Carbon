// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/SchedulesSidebar.tsx
//
// Right-side panel for an artifact's schedules. Opened from the Schedules
// button in the top-right control stack (below Data Lineage). Same 380px
// width + enter/exit animation as LineageSidebar; mutually exclusive with it.
//
// Two views:
//   • 'list' — empty state ("No schedules found…" + Create new schedule)
//   • 'new'  — the Foundry-style schedule configuration form
//
// Scope today: the form UI + local-state interactions (radios, toggles,
// scope+warning, build-type, add-selected-node chips). Persisting a schedule
// (Save) and listing real schedules land in a follow-up — Save is a stub.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useUser, useOrganization } from '@clerk/nextjs';
import { toast } from 'sonner';
import styles from './graph.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { canBeTarget, canBeTrigger, canBeInput } from '@/lib/schedules/buildable';
import type { ScheduleResource, ScheduleRole } from '@/lib/schedules/types';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import TimeSchedulePicker, { type TimeScheduleConfig } from './TimeSchedulePicker';
import { describeBuild, describeWhen } from '@/lib/schedules/describe';

function defaultTimeConfig(): TimeScheduleConfig {
  let tz = 'UTC';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { /* keep UTC */ }
  return { every: 1, unit: 'Day', hour: 10, minute: 15, meridiem: 'PM', timezone: tz };
}

// ── Overview formatters ──
function fmtRelative(iso?: string): string {
  if (!iso) return 'recently';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'recently';
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Today at ${time}`;
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return `Yesterday at ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Latest-run status → badge style. null = no run yet (no badge).
function runStatusMeta(status?: string): { label: string; color: string; bg: string } | null {
  switch (status) {
    case 'queued':
    case 'running': return { label: 'Running', color: '#2563eb', bg: 'rgba(37,99,235,0.10)' };
    case 'succeeded': return { label: 'Succeeded', color: '#16a34a', bg: 'rgba(22,163,74,0.10)' };
    case 'failed': return { label: 'Failed', color: '#dc2626', bg: 'rgba(220,38,38,0.10)' };
    case 'skipped': return { label: 'Skipped', color: '#8b949e', bg: 'rgba(139,148,158,0.12)' };
    case 'cancelled': return { label: 'Cancelled', color: '#8b949e', bg: 'rgba(139,148,158,0.12)' };
    default: return null;
  }
}


type BuildScope = 'user' | 'project';
const SCOPE_OPTIONS: { value: BuildScope; short: string; label: string; recommended: boolean; desc: string }[] = [
  {
    value: 'user', short: 'User', label: 'User scoped', recommended: false,
    desc: 'When triggered, the schedule will build all resources that the associated user is permitted to build. The associated user is the user who last edited the schedule.',
  },
  {
    value: 'project', short: 'Project', label: 'Project scoped', recommended: true,
    desc: 'The schedule will only build resources in the following projects. The schedule will not run if resources that cannot run with project restricted permissions are added.',
  },
];

function scopeIcon(value: BuildScope, color: string, size = 16) {
  return value === 'user'
    ? <svg width={size} height={size} viewBox="0 0 16 16" fill={color}><circle cx="8" cy="5" r="2.6" /><path d="M3 14c0-2.8 2.2-4.6 5-4.6s5 1.8 5 4.6z" /></svg>
    : renderIconByName('projects', size, color);
}

const BLUE = '#2d72d2';
const GREEN = '#1f8b4c';

interface Props {
  open: boolean;
  onClose: () => void;
  userId: string;
  /** Currently selected node/artifact on the canvas — schedules are per-node. */
  selectedNode?: ScheduleResource | null;
  /** Role lists (SSOT owned by GraphEditor; canvas + sidebar share them). */
  targetResources: ScheduleResource[];
  triggerResources: ScheduleResource[];
  excludedResources: ScheduleResource[];
  /** Connecting-build source boundary (only meaningful when buildType==='connecting'). */
  inputResources: ScheduleResource[];
  /** Derived "will attempt build" nodes (operative, count toward INCLUDED). */
  willBuildResources: ScheduleResource[];
  /** Mark the current selection as a target/trigger/excluded/input (mirrors the canvas popover). */
  onAddRole: (role: ScheduleRole, resource: ScheduleResource) => void;
  /** Remove a resource's role (clears its canvas color too). */
  onRemoveRole: (id: string) => void;
  /** Full ('selected') vs Connecting build — lifted so the canvas popover can
   *  offer the Input role only in a connecting build. */
  buildType: 'selected' | 'connecting';
  onBuildTypeChange: (t: 'selected' | 'connecting') => void;
  /** "Exclude some resources" — reveals the exclude list (auto-on when excluding). */
  excludeSome: boolean;
  onExcludeSomeChange: (v: boolean) => void;
  /** Re-open a saved schedule: rebuild the canvas role assignments from its refs. */
  onLoadRoles: (
    targets: Array<{ id: string; type: string; name: string }>,
    triggers: Array<{ id: string; type: string; name: string }>,
    excluded: Array<{ id: string; type: string; name: string }>,
    inputs: Array<{ id: string; type: string; name: string }>,
  ) => void;
  /** Reports whether the New schedule form is open, so the canvas enters/exits schedule mode. */
  onConfiguringChange: (configuring: boolean) => void;
  /** The graph/canvas file this schedule is configured on. Required to save —
   *  the schedule's card reopens this canvas, so it must be a saved artifact. */
  graphFileId?: string | null;
  /** Schedule resources (resolved build set + marked roles) NOT expanded on the
   *  canvas — drives the "N relevant resource(s) not on the graph" warning. */
  offGraphResources?: Array<{ id: string; type: string; name: string }>;
  /** "Add" on that warning: expand the missing artifacts onto the canvas. */
  onAddMissingToGraph?: () => void;
  /** Open straight into the New-schedule form once (the "Add schedule" deep-link). */
  autoStartNew?: boolean;
  /** Deep-link: open this saved schedule's read-only overview on mount. */
  autoOpenScheduleId?: string | null;
}

/** Lineage node id (`la-<artifactId>`) → canonical artifact id stored in a schedule. */
function toArtifactId(r: ScheduleResource): string {
  return (r.metadata?._sourceItemId as string) || r.id.replace(/^la-/, '');
}

// ── Small switch ──
function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      aria-pressed={on}
      style={{
        width: 34, height: 18, borderRadius: 9, border: 'none', padding: 0, flexShrink: 0,
        background: on ? BLUE : 'var(--ws-border, #cbd5e1)', position: 'relative', cursor: 'pointer',
        transition: 'background 0.15s',
      }}
    >
      <span style={{ position: 'absolute', top: 2, left: on ? 18 : 2, width: 14, height: 14, borderRadius: '50%', background: '#fff', transition: 'left 0.15s', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }} />
    </button>
  );
}

// ── Radio row ──
function Radio({ checked, label, onSelect }: { checked: boolean; label: string; onSelect: () => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '5px 0', cursor: 'pointer', fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>
      <span style={{ width: 16, height: 16, borderRadius: '50%', border: `1.5px solid ${checked ? BLUE : 'var(--ws-border, #cbd5e1)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        {checked && <span style={{ width: 8, height: 8, borderRadius: '50%', background: BLUE }} />}
      </span>
      <input type="radio" checked={checked} onChange={onSelect} style={{ display: 'none' }} />
      {label}
    </label>
  );
}

// ── Resource picker box (target / trigger / excluded) ──
// Text + label are SELECTION-driven. The button is ACTIVE only when the selection
// can actually take this box's role (`eligible`: canBeTarget for Target/Exclude,
// canBeTrigger for Trigger) — so an artifact that by its nature can't have the
// role (e.g. a table_export as a trigger) leaves the button disabled. Clicking
// an active button assigns the role (tinting the node on the canvas) and lists it.
function ResourceBox({ resources, selectedNode, eligible, onAdd, onRemove }: {
  resources: ScheduleResource[]; selectedNode?: ScheduleResource | null;
  eligible: boolean;
  onAdd: () => void; onRemove: (id: string) => void;
}) {
  const alreadyAdded = !!selectedNode && resources.some(r => r.id === selectedNode.id);
  const canAdd = !!selectedNode && eligible && !alreadyAdded;
  // Label depends only on whether something is selected (per product spec).
  const addLabel = selectedNode ? 'Add 1 selected node' : 'Add selected nodes (none selected)';
  return (
    <div style={{ background: 'var(--ws-bg-subtle, #f5f6f8)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 6, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {resources.length === 0 ? (
        <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.4 }}>
          {selectedNode
            ? 'Click the button below to add the selected resources to this list'
            : 'No resources selected. Start by selecting a resource on the graph.'}
        </span>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {resources.map(r => {
            const path = (r.metadata?.path as string) || (r.metadata?.location as string) || '';
            return (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 9, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 6, padding: '8px 10px' }}>
                <span style={{ flexShrink: 0, display: 'flex' }}><FileTypeIcon type={r.type} metadata={r.metadata} size={16} /></span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                  {path && <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path}</div>}
                </div>
                <button type="button" onClick={() => onRemove(r.id)} aria-label="Remove" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-tertiary, #8b949e)', padding: 0, display: 'flex', flexShrink: 0 }}>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button
        type="button"
        onClick={onAdd}
        disabled={!canAdd}
        style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(31,139,76,0.1)', color: GREEN, border: 'none', borderRadius: 4, padding: '5px 10px', fontSize: 12, fontWeight: 600, cursor: canAdd ? 'pointer' : 'not-allowed', opacity: canAdd ? 1 : 0.55 }}
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M8 3a1 1 0 011 1v3h3a1 1 0 110 2H9v3a1 1 0 11-2 0V9H4a1 1 0 110-2h3V4a1 1 0 011-1z" /></svg>
        {addLabel}
      </button>
    </div>
  );
}

export default function SchedulesSidebar({ open, onClose, userId, selectedNode, targetResources, triggerResources, excludedResources, inputResources, willBuildResources, onAddRole, onRemoveRole, onConfiguringChange, buildType, onBuildTypeChange, excludeSome, onExcludeSomeChange, onLoadRoles, graphFileId, offGraphResources, onAddMissingToGraph, autoStartNew, autoOpenScheduleId }: Props) {
  // Keep mounted through the exit so the collapse animates — mirrors LineageSidebar.
  const [render, setRender] = useState(open);
  const [shown, setShown] = useState(false);
  React.useEffect(() => {
    if (open) {
      setRender(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setShown(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setShown(false);
    const tm = setTimeout(() => setRender(false), 300);
    return () => clearTimeout(tm);
  }, [open]);

  // Reset to the list whenever the sidebar is closed.
  React.useEffect(() => { if (!open) setView('list'); }, [open]);

  const [view, setView] = useState<'list' | 'overview' | 'new'>('list');
  // The saved schedule shown in the read-only overview (post-save / list click).
  const [overviewSchedule, setOverviewSchedule] = useState<any | null>(null);
  const [ovAdvanced, setOvAdvanced] = useState(false);
  const [pauseModal, setPauseModal] = useState(false);
  const [pausing, setPausing] = useState(false);
  // ── Form state ──
  const [description, setDescription] = useState('');
  // buildType / excludeSome are lifted to GraphEditor (shared with the canvas).
  const [whenToBuild, setWhenToBuild] = useState<'update' | 'time' | 'manual'>('update');
  // "Wait until all these resources update" — shown when >1 trigger; on by default.
  const [waitForAll, setWaitForAll] = useState(true);
  // Pending "When to build" switch awaiting confirmation (it would drop marked
  // triggers). null = no modal.
  const [switchModal, setSwitchModal] = useState<'time' | 'manual' | null>(null);
  const [buildScope, setBuildScope] = useState<'user' | 'project'>('user');
  // Project-scope filter: the projects that own the build artifacts, resolved
  // from the backend (project_id isn't reliably on the node metadata).
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [projectByArtifact, setProjectByArtifact] = useState<Record<string, string>>({});
  const [projectFilter, setProjectFilter] = useState('');
  // Build-scope custom dropdown.
  const [scopeOpen, setScopeOpen] = useState(false);
  const [scopeRect, setScopeRect] = useState<DOMRect | null>(null);
  const scopeBtnRef = useRef<HTMLButtonElement>(null);
  const scopePanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scopeOpen) return;
    const h = (e: MouseEvent) => {
      if (scopeBtnRef.current?.contains(e.target as Node) || scopePanelRef.current?.contains(e.target as Node)) return;
      setScopeOpen(false);
    };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 30);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); };
  }, [scopeOpen]);

  // Every build artifact + whether it's excluded. Operative = target / trigger /
  // will-attempt-build (NOT excluded).
  const allBuildArtifacts = useMemo(() => [
    ...targetResources.map(r => ({ aid: toArtifactId(r), excluded: false })),
    ...triggerResources.map(r => ({ aid: toArtifactId(r), excluded: false })),
    ...willBuildResources.map(r => ({ aid: toArtifactId(r), excluded: false })),
    ...excludedResources.map(r => ({ aid: toArtifactId(r), excluded: true })),
  ], [targetResources, triggerResources, willBuildResources, excludedResources]);
  const artifactIdsKey = useMemo(
    () => Array.from(new Set(allBuildArtifacts.map(a => a.aid))).sort().join(','),
    [allBuildArtifacts],
  );
  // At least one operative (schedulable) artifact is marked → Project scope is selectable.
  const hasSchedulableMarked = targetResources.length > 0 || triggerResources.length > 0 || willBuildResources.length > 0;

  // Resolve build artifacts → their projects (backend).
  useEffect(() => {
    if (!(open && view === 'new' && buildScope === 'project')) return;
    const ids = artifactIdsKey ? artifactIdsKey.split(',') : [];
    if (ids.length === 0) { setProjects([]); setProjectByArtifact({}); return; }
    let cancelled = false;
    fetch('/api/schedules/resolve-projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })
      .then(r => (r.ok ? r.json() : { projects: [], byArtifact: {} }))
      .then(j => { if (!cancelled) { setProjects(j.projects || []); setProjectByArtifact(j.byArtifact || {}); } })
      .catch(() => { /* leave empty */ });
    return () => { cancelled = true; };
  }, [open, view, buildScope, artifactIdsKey]);

  // Per-project state: hasOperative? A project is INCLUDED if it owns ≥1 operative
  // artifact, EXCLUDED if ALL its build artifacts are excluded.
  const projectStates = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const a of allBuildArtifacts) {
      const pid = projectByArtifact[a.aid];
      if (!pid) continue;
      m.set(pid, (m.get(pid) || false) || !a.excluded);
    }
    return m;
  }, [allBuildArtifacts, projectByArtifact]);
  const matchFilter = (name: string) => { const q = projectFilter.trim().toLowerCase(); return !q || name.toLowerCase().includes(q); };
  const includedProjects = useMemo(() => projects.filter(p => projectStates.get(p.id) === true && matchFilter(p.name)), [projects, projectStates, projectFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  const excludedProjects = useMemo(() => projects.filter(p => projectStates.get(p.id) === false && matchFilter(p.name)), [projects, projectStates, projectFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasIncludedProject = useMemo(() => projects.some(p => projectStates.get(p.id) === true), [projects, projectStates]);
  const hasAnyResolvedProject = useMemo(() => projects.some(p => projectStates.has(p.id)), [projects, projectStates]);

  // Project scope needs ≥1 included project; if every build artifact is excluded
  // (projects resolved but none operative), force the scope back to User.
  useEffect(() => {
    if (buildScope === 'project' && allBuildArtifacts.length > 0 && hasAnyResolvedProject && !hasIncludedProject) {
      setBuildScope('user');
    }
  }, [buildScope, allBuildArtifacts.length, hasAnyResolvedProject, hasIncludedProject]);
  const [timeConfig, setTimeConfig] = useState<TimeScheduleConfig>(defaultTimeConfig);
  // Role lists (targetResources/triggerResources) are owned by GraphEditor and
  // arrive via props — the canvas role popover and these chips share one SSOT.

  const { user } = useUser();
  const { organization } = useOrganization();
  // Resolve the editor's display NAME (never the email). Prefer the Clerk
  // profile; fall back to the org membership's first/last name (same pattern
  // the rest of the app uses for member identities).
  const [orgMemberName, setOrgMemberName] = useState<string | null>(null);
  // userId → display name, so the overview can resolve "last updated by <creator>".
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!organization || !user?.id) return;
    let cancelled = false;
    (organization.getMemberships({ pageSize: 100 } as any) as Promise<any>)
      .then((res: any) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const m of (res?.data ?? [])) {
          const pud = m.publicUserData ?? {};
          const nm = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier;
          if (pud.userId && nm) map[pud.userId] = nm;
        }
        setMemberNames(map);
        const mine = user.id ? map[user.id] : '';
        if (mine) setOrgMemberName(mine);
      })
      .catch(() => { /* keep Clerk-profile name */ });
    return () => { cancelled = true; };
  }, [organization, user?.id]);
  const userName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
    || (user?.fullName ?? '').trim()
    || orgMemberName
    || user?.username
    || 'the schedule editor';

  // Tell the canvas to enter/exit schedule mode (role coloring). The overview is
  // also a coloured mode — the saved schedule's targets/triggers tint the canvas.
  React.useEffect(() => { onConfiguringChange(open && (view === 'new' || view === 'overview')); }, [open, view, onConfiguringChange]);

  const startNew = () => {
    setEditingId(null);
    setDescription(''); onBuildTypeChange('selected');
    setWhenToBuild('update'); setBuildScope('user'); setWaitForAll(true);
    setTimeConfig(defaultTimeConfig()); setSwitchModal(null); setScopeOpen(false);
    setView('new'); // role lists are cleared by GraphEditor when configuring resets
  };

  // Populate the editable form from a saved schedule (used by Edit-from-overview).
  const populateForm = (s: any) => {
    setEditingId(s.id);
    setDescription(s.description || (s.name && s.name !== 'Untitled schedule' ? s.name : ''));
    onBuildTypeChange(s.build_type === 'connecting' ? 'connecting' : 'selected');
    setWhenToBuild(['update', 'time', 'manual'].includes(s.trigger_type) ? s.trigger_type : 'update');
    setBuildScope(s.scope === 'project' ? 'project' : 'user');
    const cfg = s.config || {};
    setTimeConfig(cfg.time && typeof cfg.time === 'object' ? cfg.time : defaultTimeConfig());
    setWaitForAll(cfg.waitForAll ?? true);
    onExcludeSomeChange(!!cfg.excludeSome);
    setSwitchModal(null); setScopeOpen(false);
  };

  // Open a saved schedule into the READ-ONLY overview. Loads its roles so the
  // canvas colours the target/trigger nodes; the form is untouched until Edit.
  const openSchedule = (s: any) => {
    const cfg = s.config || {};
    onBuildTypeChange(s.build_type === 'connecting' ? 'connecting' : 'selected');
    onLoadRoles(s.targets || [], s.triggers || [], s.excluded || [], cfg.inputs || []);
    setOverviewSchedule(s);
    setView('overview');
  };

  // Overview → editable config form (canvas roles already loaded).
  const editFromOverview = () => {
    if (!overviewSchedule) return;
    populateForm(overviewSchedule);
    setView('new');
  };

  // Leaving "When specific resource(s) update" while triggers are marked drops
  // their trigger role — confirm first.
  const requestWhenToBuild = (next: 'update' | 'time' | 'manual') => {
    if (next === whenToBuild) return;
    if (whenToBuild === 'update' && next !== 'update' && triggerResources.length > 0) {
      setSwitchModal(next);
    } else {
      setWhenToBuild(next);
    }
  };
  const confirmSwitch = () => {
    if (!switchModal) return;
    triggerResources.forEach(r => onRemoveRole(r.id)); // triggers go back to white
    setWhenToBuild(switchModal);
    setSwitchModal(null);
  };

  // ── Saved schedules list (per selected resource) ──
  const [schedules, setSchedules] = useState<any[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [saving, setSaving] = useState(false);
  // Re-opened schedule's id — Save updates it (PATCH) instead of creating (POST).
  const [editingId, setEditingId] = useState<string | null>(null);

  // Depend on the primitive artifact id, not the selectedNode object (which
  // GraphEditor rebuilds every render) — otherwise the load effect would refetch
  // on every parent re-render (pan/zoom/etc.) while the list is open.
  const selectedResourceId = selectedNode ? toArtifactId(selectedNode) : null;
  const loadSchedules = useCallback(async () => {
    // A schedule list is ALWAYS scoped to the resource selected on THIS canvas —
    // never the whole workspace. With nothing selected the list is empty, so a
    // fresh canvas instance never shows schedules that belong to other canvases.
    if (!selectedResourceId) { setSchedules([]); return; }
    setLoadingSchedules(true);
    try {
      const res = await fetch(`/api/schedules?resourceId=${encodeURIComponent(selectedResourceId)}`);
      if (res.ok) { const j = await res.json(); setSchedules(j.schedules || []); }
    } catch { /* keep prior list */ } finally { setLoadingSchedules(false); }
  }, [selectedResourceId]);

  // Load the list whenever the sidebar shows it (open + 'list' view + selection change).
  useEffect(() => { if (open && view === 'list') loadSchedules(); }, [open, view, loadSchedules]);

  // While a run is in flight, poll the list so the status badge flips live (running → done).
  useEffect(() => {
    if (!(open && view === 'list')) return;
    if (!schedules.some(s => ['queued', 'running'].includes(s.latest_run?.status))) return;
    const t = setInterval(loadSchedules, 5000);
    return () => clearInterval(t);
  }, [open, view, schedules, loadSchedules]);

  // "Add schedule" deep-link: jump straight into the New-schedule form once.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (open && autoStartNew && view === 'list' && !autoStartedRef.current) {
      autoStartedRef.current = true;
      startNew();
    }
  }, [open, autoStartNew, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Schedule-card / recent deep-link: open the requested schedule's read-only
  // overview once. Fetches the workspace schedules and selects it by id.
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!open || !autoOpenScheduleId || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    (async () => {
      try {
        const res = await fetch('/api/schedules');
        const data = res.ok ? await res.json() : { schedules: [] };
        const found = (data.schedules || []).find((x: any) => x.id === autoOpenScheduleId);
        // openSchedule (not a bare setView) so the canvas colours the schedule's
        // target/trigger nodes — works for both a saved canvas and a reconstructed one.
        if (found) openSchedule(found);
      } catch { /* leave on list */ }
    })();
  }, [open, autoOpenScheduleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async () => {
    if (targetResources.length === 0 || saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/schedules', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          name: description.trim() || 'Untitled schedule',
          description: description.trim() || null,
          graphFileId: graphFileId || null,
          buildType, triggerType: whenToBuild, scope: buildScope,
          targets: targetResources.map(r => ({ id: toArtifactId(r), type: r.type, name: r.name })),
          triggers: triggerResources.map(r => ({ id: toArtifactId(r), type: r.type, name: r.name })),
          excluded: excludedResources.map(r => ({ id: toArtifactId(r), type: r.type, name: r.name })),
          config: {
            ...(whenToBuild === 'time' ? { time: timeConfig } : {}),
            ...(excludeSome ? { excludeSome: true } : {}),
            ...(buildType === 'connecting' && inputResources.length ? { inputs: inputResources.map(r => ({ id: toArtifactId(r), type: r.type, name: r.name })) } : {}),
            ...(whenToBuild === 'update' && triggerResources.length > 1 ? { waitForAll } : {}),
            ...(buildScope === 'project' ? { projectScope: {
              included: projects.filter(p => projectStates.get(p.id) === true).map(p => p.id),
              excluded: projects.filter(p => projectStates.get(p.id) === false).map(p => p.id),
            } } : {}),
          },
        }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        toast.error(body.error || 'Failed to save schedule');
        return;
      }
      toast.success(editingId ? 'Schedule updated' : 'Schedule created');
      setEditingId(null);
      loadSchedules();
      // Land on the read-only overview (roles stay → canvas keeps colouring).
      if (body.schedule) { setOverviewSchedule(body.schedule); setView('overview'); }
      else { onConfiguringChange(false); setView('list'); }
    } catch {
      toast.error('Failed to save schedule');
    } finally {
      setSaving(false);
    }
  };

  // Pause / resume the overview's schedule. The server mirrors the repeatable
  // (removed while paused) and the worker / manual-run refuse a paused schedule.
  const doPause = async (paused: boolean) => {
    if (!overviewSchedule || pausing) return;
    setPausing(true);
    try {
      const res = await fetch(`/api/schedules/${overviewSchedule.id}/pause`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paused }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { toast.error(body.error || 'Failed to update schedule'); return; }
      if (body.schedule) setOverviewSchedule(body.schedule);
      loadSchedules();
      toast.success(paused ? 'Schedule paused' : 'Schedule resumed');
    } catch {
      toast.error('Failed to update schedule');
    } finally {
      setPausing(false); setPauseModal(false);
    }
  };

  if (!render) return null;

  const ANIM_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
  const animStyle: React.CSSProperties = {
    width: shown ? 380 : 0,
    opacity: shown ? 1 : 0,
    transition: `width 0.3s ${ANIM_EASE}, opacity 0.24s ${ANIM_EASE}`,
    overflow: 'hidden',
  };

  const sectionTitle: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)', margin: 0 };
  const helper: React.CSSProperties = { fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.45, margin: 0 };
  const linkBtn: React.CSSProperties = { background: 'transparent', border: 'none', color: BLUE, fontSize: 12.5, fontWeight: 500, cursor: 'pointer', padding: 0 };
  const hr = <div style={{ height: 1, background: 'var(--ws-border, #e5e7eb)', margin: '2px 0' }} />;

  const QuestionMark = ({ filled = false }: { filled?: boolean }) => (
    filled ? (
      <svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7.5" fill="var(--ws-text, #1d1d1f)" /><path d="M6.4 6.2a1.7 1.7 0 113 1c-.6.5-1.4.8-1.4 1.7" stroke="#fff" strokeWidth="1.2" fill="none" strokeLinecap="round" /><circle cx="8" cy="11.4" r="0.7" fill="#fff" /></svg>
    ) : (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.3"><circle cx="8" cy="8" r="6.5" /><path d="M6.4 6.2a1.7 1.7 0 113 1c-.6.5-1.4.8-1.4 1.7" strokeLinecap="round" /><circle cx="8" cy="11.4" r="0.55" fill="var(--ws-text-tertiary, #8b949e)" stroke="none" /></svg>
    )
  );

  // Shared "relevant resources not on the graph" banner (overview + edit form).
  const offGraphWarning = (offGraphResources && offGraphResources.length > 0) ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', background: 'var(--ws-bg-warning, #fff7ed)', borderBottom: '1px solid rgba(217,119,6,0.2)', flexShrink: 0 }}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="#d97706" style={{ flexShrink: 0 }}><path d="M7.13 1.7L.6 13a1 1 0 00.87 1.5h13.06a1 1 0 00.87-1.5L8.87 1.7a1 1 0 00-1.74 0z" /><rect x="7.3" y="6" width="1.4" height="4" rx="0.5" fill="#fff" /><circle cx="8" cy="11.6" r="0.8" fill="#fff" /></svg>
      <span style={{ flex: 1, fontSize: 12.5, color: '#b45309' }}>{offGraphResources.length} relevant resource{offGraphResources.length === 1 ? '' : 's'} not on the graph.</span>
      {onAddMissingToGraph && <button onClick={onAddMissingToGraph} style={{ border: 'none', background: 'transparent', color: '#b45309', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', flexShrink: 0 }}>Add</button>}
    </div>
  ) : null;

  // ════════════════════ LIST (empty state) ════════════════════
  if (view === 'list') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            {renderIconByName('timeline-events', 16, BLUE)}
            <span>Schedules</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        {loadingSchedules ? (
          <div className={styles.lineageSidebarBody} style={{ justifyContent: 'center' }}>
            <div className={styles.lineageSidebarEmpty}><span>Loading schedules…</span></div>
          </div>
        ) : schedules.length === 0 ? (
          <div className={styles.lineageSidebarBody} style={{ justifyContent: 'center' }}>
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('calendar', 30, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>No schedules found for {selectedNode ? `“${selectedNode.name}”` : 'selected node'}</span>
              <button onClick={startNew} style={{ marginTop: 4, padding: '7px 14px', borderRadius: 6, border: 'none', background: BLUE, color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                Create new schedule
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.lineageSidebarBody} style={{ gap: 8 }}>
            <button onClick={startNew} style={{ alignSelf: 'stretch', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '7px 12px', borderRadius: 6, border: `1px solid ${BLUE}`, background: 'transparent', color: BLUE, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
              + Create new schedule
            </button>
            {schedules.map(s => {
              const targets = s.targets || [];
              return (
                <button
                  key={s.id}
                  onClick={() => openSchedule(s)}
                  title="Open schedule"
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', textAlign: 'left', width: '100%', opacity: s.paused ? 0.72 : 1 }}
                >
                  <span style={{ flexShrink: 0, display: 'flex', marginTop: 1 }}>{renderIconByName('timeline-events', 16, BLUE)}</span>
                  <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                      {s.paused && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: '#b45309', background: 'rgba(217,119,6,0.12)', borderRadius: 3, padding: '1px 6px', letterSpacing: 0.3 }}>PAUSED</span>}
                      {(() => { const m = runStatusMeta(s.latest_run?.status); return m ? (
                        <span style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, fontWeight: 700, color: m.color, background: m.bg, borderRadius: 3, padding: '1px 6px' }}>
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: m.color, flexShrink: 0 }} />{m.label}
                        </span>
                      ) : null; })()}
                    </div>
                    {/* Flow line: Build <target(s)> */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ws-text-secondary, #5c7080)', minWidth: 0 }}>
                      {targets[0] && <span style={{ flexShrink: 0, display: 'flex' }}><FileTypeIcon type={targets[0].type} metadata={targets[0].metadata} size={13} /></span>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{describeBuild(s)}</span>
                    </div>
                    {/* Flow line: When … */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', minWidth: 0 }}>
                      <span style={{ flexShrink: 0, display: 'flex' }}>{renderIconByName('calendar', 13, 'var(--ws-text-tertiary, #8b949e)')}</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{describeWhen(s)}</span>
                    </div>
                  </div>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5" style={{ flexShrink: 0, marginTop: 2 }}><path d="M6 4l4 4-4 4" /></svg>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ════════════════════ OVERVIEW (read-only) ════════════════════
  // Shown after Save and when a saved schedule is opened from the list. Pure
  // summary — editing happens only via the Edit button → the config form.
  if (view === 'overview' && overviewSchedule) {
    const s = overviewSchedule;
    const targets: any[] = s.targets || [];
    const triggers: any[] = s.triggers || [];
    const updatedBy = (s.created_by && memberNames[s.created_by]) || userName;

    const RoleRow = ({ r }: { r: any }) => {
      const path = (r.metadata?.path as string) || '';
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, background: 'var(--ws-bg-subtle, #f5f6f8)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 6, padding: '9px 11px' }}>
          <span style={{ flexShrink: 0, display: 'flex' }}><FileTypeIcon type={r.type} metadata={r.metadata} size={16} /></span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
            {path && <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path}</div>}
          </div>
        </div>
      );
    };
    const ovBtn: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, flex: 1, padding: '8px 10px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer' };

    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        {/* Back + Pause */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-subtle, #f5f6f8)', flexShrink: 0 }}>
          <button onClick={() => setView('list')} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'transparent', color: 'var(--ws-text-secondary, #5c7080)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer' }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            Back to schedules list
          </button>
          {s.paused ? (
            <button onClick={() => doPause(false)} disabled={pausing} style={{ display: 'flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', color: GREEN, fontSize: 12.5, fontWeight: 600, cursor: pausing ? 'default' : 'pointer' }}>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><path d="M4 3l9 5-9 5z" /></svg>
              Resume
            </button>
          ) : (
            <button onClick={() => setPauseModal(true)} style={{ display: 'flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', color: 'var(--ws-text-secondary, #5c7080)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" /></svg>
              Pause
            </button>
          )}
        </div>

        {/* Relevant resources not on the graph */}
        {offGraphWarning}

        {/* Scrollable body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Title + Edit */}
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
              {s.paused && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: '#b45309', background: 'rgba(217,119,6,0.12)', borderRadius: 3, padding: '2px 7px', letterSpacing: 0.3 }}>PAUSED</span>}
            </div>
            <button onClick={editFromOverview} style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', color: BLUE, fontSize: 13, fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}>
              {renderIconByName('edit', 13, BLUE)} Edit
            </button>
          </div>

          {/* Last updated */}
          <p style={{ ...helper, marginTop: -8 }}>Last updated {fmtRelative(s.updated_at || s.created_at)} by <span style={{ color: BLUE, fontWeight: 500 }}>{updatedBy}</span></p>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => toast.info('Learn more — coming soon')} style={ovBtn}><QuestionMark filled /> Learn more</button>
            <button onClick={() => toast.info('Metrics & History — coming soon')} style={ovBtn}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 13V3M2 13h12M5 10l3-3 2 2 3-4" /></svg> Metrics
            </button>
          </div>

          {hr}

          {/* Target resources */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h4 style={sectionTitle}>Target resources</h4>
            {targets.length === 0 ? <p style={helper}>No targets.</p> : targets.map(t => <RoleRow key={t.id} r={t} />)}
          </div>

          {hr}

          {/* When to build */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h4 style={sectionTitle}>When to build</h4>
            {s.trigger_type === 'update' ? (
              <>
                <p style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', margin: 0 }}>After <strong>{(s.config || {}).waitForAll === false ? 'any' : 'all'}</strong> of these resources update</p>
                {triggers.map(t => <RoleRow key={t.id} r={t} />)}
              </>
            ) : (
              <p style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)', margin: 0 }}>{describeWhen(s)}</p>
            )}
          </div>

          {hr}

          {/* Build scope */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><h4 style={sectionTitle}>Build scope</h4><QuestionMark /></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-subtle, #f5f6f8)', fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>
              <span style={{ display: 'flex', flexShrink: 0 }}>{scopeIcon(s.scope === 'project' ? 'project' : 'user', 'var(--ws-text-secondary, #5c7080)', 15)}</span>
              <span>{s.scope === 'project' ? 'Project scoped' : 'User scoped'}</span>
            </div>
          </div>

          {hr}

          {/* Advanced options */}
          <button onClick={() => setOvAdvanced(o => !o)} style={{ display: 'flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', ...sectionTitle }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ transform: ovAdvanced ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }}><path d="M6 4l4 4-4 4" /></svg>
            Advanced options
          </button>
          {ovAdvanced && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>Build type</span>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{s.build_type === 'connecting' ? 'Connecting build' : 'Full build'}</span>
              </div>
            </div>
          )}
        </div>

        {/* Pause confirmation */}
        {pauseModal && (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            onMouseDown={() => { if (!pausing) setPauseModal(false); }}
          >
            <div onMouseDown={e => e.stopPropagation()} style={{ width: 460, maxWidth: 'calc(100vw - 32px)', background: 'var(--ws-bg-elevated, #fff)', borderRadius: 6, boxShadow: '0 16px 48px rgba(15,23,42,0.28)', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px 8px' }}>
                <span style={{ flexShrink: 0, display: 'flex' }}><svg width="16" height="16" viewBox="0 0 16 16" fill="#d97706"><rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" /></svg></span>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)' }}>Pause</span>
              </div>
              <div style={{ padding: '4px 16px 16px', fontSize: 13, color: 'var(--ws-text-secondary, #5c7080)', lineHeight: 1.5 }}>
                Pausing a schedule will stop all future executions until it&apos;s resumed. Any in-progress runs will continue until completion.
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '0 16px 16px' }}>
                <button onClick={() => doPause(true)} disabled={pausing} style={{ padding: '7px 16px', borderRadius: 3, border: 'none', background: '#d97706', color: '#fff', fontSize: 13, fontWeight: 600, cursor: pausing ? 'default' : 'pointer' }}>{pausing ? 'Pausing…' : 'Pause'}</button>
                <button onClick={() => setPauseModal(false)} style={{ padding: '7px 14px', borderRadius: 3, border: '1px solid var(--ws-border, #cbd5e1)', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ════════════════════ NEW (configuration form) ════════════════════
  // Save unlocks ONLY with a target AND a trigger marked — always, for every
  // "When to build" option (At-a-specific-time / When-triggered-manually still
  // require a trigger; it's marked on the canvas regardless of the radio). A
  // connecting build additionally needs an INPUT boundary — it's what the build
  // runs between. The dark tooltip on the disabled button lists what's missing.
  const hasTarget = targetResources.length > 0;
  const hasTrigger = triggerResources.length > 0;
  const needsInput = buildType === 'connecting';
  const hasInput = inputResources.length > 0;
  // The schedule must live on a SAVED canvas (Save-new → a Project & Files
  // artifact). Its card reopens that canvas, so an unsaved scratch can't back it.
  const canvasSaved = !!graphFileId;
  const canSave = hasTarget && hasTrigger && (!needsInput || hasInput) && canvasSaved;
  const roleMissing: string[] = [];
  if (!hasTarget) roleMissing.push('a target');
  if (!hasTrigger) roleMissing.push('a trigger');
  if (needsInput && !hasInput) roleMissing.push('an input');
  const saveMissingMsg = roleMissing.length
    ? `Mark ${roleMissing.join(' and ')} to save`
    : !canvasSaved ? 'Save the canvas first' : '';
  return (
    <div className={styles.lineageSidebar} style={animStyle}>
      {/* Back bar */}
      <button
        onClick={() => setView('list')}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '9px 14px', border: 'none', borderBottom: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-subtle, #f5f6f8)', color: 'var(--ws-text-secondary, #5c7080)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', flexShrink: 0 }}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
        Back to schedules list
      </button>

      {/* Relevant resources not on the graph */}
      {offGraphWarning}

      {/* Title row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--ws-border, #e5e7eb)', flexShrink: 0 }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)' }}>{editingId ? 'Edit schedule' : 'New schedule'}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button onClick={() => setView('list')} style={{ ...linkBtn, color: 'var(--ws-text-secondary, #5c7080)', fontSize: 13 }}>Cancel</button>
          {(() => {
            // No `disabled` attr: a disabled button suppresses hover, so the
            // tooltip wouldn't fire. Guard the click instead and wrap in DarkTooltip.
            const saveBtn = (
              <button
                onClick={() => { if (!canSave || saving) return; handleSave(); }}
                style={{ ...linkBtn, fontSize: 13, fontWeight: 600, color: (canSave && !saving) ? BLUE : 'var(--ws-text-quaternary, #b0b7c3)', cursor: (canSave && !saving) ? 'pointer' : 'not-allowed' }}
              >{saving ? 'Saving…' : 'Save'}</button>
            );
            return canSave
              ? saveBtn
              : <DarkTooltip label={saveMissingMsg} placement="left">{saveBtn}</DarkTooltip>;
          })()}
        </div>
      </div>

      {/* Scrollable body */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Description */}
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Schedule description…"
          rows={1}
          style={{ width: '100%', resize: 'vertical', minHeight: 30, border: 'none', borderBottom: '1px solid var(--ws-border, #e5e7eb)', background: 'transparent', fontSize: 14, color: 'var(--ws-text, #1d1d1f)', fontFamily: 'inherit', padding: '2px 0', outline: 'none' }}
        />

        {/* Learn more */}
        <button style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer' }}>
          <QuestionMark filled />
          Learn more
        </button>

        {/* Build-type info banner */}
        <div style={{ display: 'flex', gap: 8, background: 'var(--ws-bg-active, #eef4fd)', border: '1px solid rgba(45,114,210,0.2)', borderRadius: 6, padding: '10px 12px', fontSize: 12.5, color: 'var(--ws-text, #1d1d1f)', lineHeight: 1.45 }}>
          <span style={{ flexShrink: 0, marginTop: 1 }}>
            <svg width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill={BLUE} /><rect x="7.2" y="7" width="1.6" height="5" rx="0.8" fill="#fff" /><circle cx="8" cy="4.4" r="1" fill="#fff" /></svg>
          </span>
          <span>
            <strong>{buildType === 'selected' ? 'Full build' : 'Connecting build'}</strong>
            {buildType === 'selected'
              ? ': attempts to build target datasets and all datasets upstream except excluded datasets. Datasets built may change if upstream dependencies change.'
              : ': attempts to build all datasets in-between input datasets (excluded) and target datasets (included).'}
          </span>
        </div>

        {hr}

        {/* Input resources — connecting build only */}
        {buildType === 'connecting' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h4 style={sectionTitle}>Input</h4>
                <button style={linkBtn} onClick={() => onBuildTypeChange('selected')}>Switch to Full Build</button>
              </div>
              <ResourceBox
                resources={inputResources}
                selectedNode={selectedNode}
                eligible={!!selectedNode && canBeInput(selectedNode)}
                onAdd={() => selectedNode && onAddRole('input', selectedNode)}
                onRemove={id => onRemoveRole(id)}
              />
            </div>
            {hr}
          </>
        )}

        {/* Target resources */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h4 style={sectionTitle}>Target resources</h4>
            {buildType === 'selected' && (
              <button style={linkBtn} onClick={() => onBuildTypeChange('connecting')}>Switch to Connecting Build</button>
            )}
          </div>
          <ResourceBox
            resources={targetResources}
            selectedNode={selectedNode}
            eligible={!!selectedNode && canBeTarget(selectedNode)}
            onAdd={() => selectedNode && onAddRole('target', selectedNode)}
            onRemove={id => onRemoveRole(id)}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <Toggle on={excludeSome} onChange={onExcludeSomeChange} />
            <span style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>Exclude some resources</span>
          </label>
          {excludeSome && (
            <ResourceBox
              resources={excludedResources}
              selectedNode={selectedNode}
              eligible={!!selectedNode && canBeTarget(selectedNode)}
              onAdd={() => selectedNode && onAddRole('excluded', selectedNode)}
              onRemove={id => onRemoveRole(id)}
            />
          )}
        </div>

        {hr}

        {/* When to build */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h4 style={{ ...sectionTitle, marginBottom: 4 }}>When to build</h4>
          <Radio checked={whenToBuild === 'update'} label="When specific resource(s) update" onSelect={() => requestWhenToBuild('update')} />
          <Radio checked={whenToBuild === 'time'} label="At a specific time" onSelect={() => requestWhenToBuild('time')} />
          <Radio checked={whenToBuild === 'manual'} label="When triggered manually" onSelect={() => requestWhenToBuild('manual')} />
          {whenToBuild === 'update' && (
            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <ResourceBox
                resources={triggerResources}
                selectedNode={selectedNode}
                eligible={!!selectedNode && canBeTrigger(selectedNode)}
                onAdd={() => selectedNode && onAddRole('trigger', selectedNode)}
                onRemove={id => onRemoveRole(id)}
              />
              {/* With multiple triggers, choose whether the build waits for ALL
                  of them to update (on by default) or fires on any one. */}
              {triggerResources.length > 1 && (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                    <Toggle on={waitForAll} onChange={setWaitForAll} />
                    <span style={{ fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>Wait until all these resources update</span>
                  </label>
                  {!waitForAll && (
                    <div style={{ display: 'flex', gap: 8, background: 'var(--ws-bg-warning, #fff7ed)', border: '1px solid rgba(217,119,6,0.25)', borderRadius: 6, padding: '10px 12px', fontSize: 12, color: '#b45309', lineHeight: 1.45 }}>
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="#d97706" style={{ flexShrink: 0, marginTop: 1 }}><path d="M7.13 1.7L.6 13a1 1 0 00.87 1.5h13.06a1 1 0 00.87-1.5L8.87 1.7a1 1 0 00-1.74 0z" /><rect x="7.3" y="6" width="1.4" height="4" rx="0.5" fill="#fff" /><circle cx="8" cy="11.6" r="0.8" fill="#fff" /></svg>
                      <span>This configuration may result in increased cost. Consider waiting until all the resources have updated before running the build.</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {whenToBuild === 'time' && (
            <div style={{ marginTop: 10 }}>
              <TimeSchedulePicker value={timeConfig} onChange={setTimeConfig} />
            </div>
          )}
        </div>

        {hr}

        {/* Build scope */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <h4 style={sectionTitle}>Build scope</h4>
            <QuestionMark />
          </div>
          <button
            ref={scopeBtnRef}
            onClick={() => { if (scopeOpen) { setScopeOpen(false); } else { setScopeRect(scopeBtnRef.current?.getBoundingClientRect() || null); setScopeOpen(true); } }}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 4, border: '1px solid var(--ws-border, #cbd5e1)', background: 'var(--ws-bg-subtle, #f5f6f8)', fontSize: 13, color: 'var(--ws-text, #1d1d1f)', cursor: 'pointer' }}
          >
            <span style={{ display: 'flex', flexShrink: 0 }}>{scopeIcon(buildScope, 'var(--ws-text-secondary, #5c7080)', 15)}</span>
            <span style={{ flex: 1, textAlign: 'left' }}>{buildScope === 'user' ? 'User' : 'Project'}</span>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5" style={{ transform: scopeOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s', flexShrink: 0 }}><path d="M4 6l4 4 4-4" /></svg>
          </button>
          {scopeOpen && scopeRect && (
            <div
              ref={scopePanelRef}
              style={{ position: 'fixed', left: scopeRect.left, top: scopeRect.bottom + 4, width: scopeRect.width, zIndex: 40, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 4, boxShadow: '0 8px 26px rgba(15,23,42,0.16)', overflow: 'hidden' }}
            >
              {SCOPE_OPTIONS.map((opt, i) => {
                // Project scope needs ≥1 schedulable artifact marked.
                const disabled = opt.value === 'project' && !hasSchedulableMarked;
                const btn = (
                  <button
                    onClick={() => { if (disabled) return; setBuildScope(opt.value); setScopeOpen(false); }}
                    style={{ display: 'flex', gap: 10, width: '100%', padding: '10px 12px', border: 'none', borderTop: i === 0 ? 'none' : '1px solid var(--ws-border, #f0f0f0)', background: buildScope === opt.value ? 'var(--ws-bg-active, #eef4fd)' : 'transparent', cursor: disabled ? 'not-allowed' : 'pointer', textAlign: 'left', opacity: disabled ? 0.5 : 1 }}
                  >
                    <span style={{ display: 'flex', flexShrink: 0, marginTop: 1 }}>{scopeIcon(opt.value, 'var(--ws-text-secondary, #5c7080)', 16)}</span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{opt.label}</span>
                        {opt.recommended && <span style={{ fontSize: 11, fontWeight: 600, color: BLUE, background: 'var(--ws-bg-active, #e1ebfb)', borderRadius: 3, padding: '1px 7px' }}>Recommended</span>}
                      </div>
                      <p style={{ margin: 0, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.45 }}>{opt.desc}</p>
                    </div>
                  </button>
                );
                return disabled
                  ? <DarkTooltip key={opt.value} label="No schedulable datasets selected" style={{ display: 'block', width: '100%', cursor: 'not-allowed' }}>{btn}</DarkTooltip>
                  : <React.Fragment key={opt.value}>{btn}</React.Fragment>;
              })}
            </div>
          )}
          <p style={helper}>
            {buildScope === 'user'
              ? 'When triggered, the schedule will build all resources that the associated user is permitted to build. The associated user is the user who last edited the schedule.'
              : 'The schedule will only build resources in the following projects. The schedule will not run if resources that cannot run with project restricted permissions are added.'}
          </p>
          {buildScope === 'user' && (
            <>
              <p style={helper}>
                After saving this schedule, builds will run on behalf of:{' '}
                <span style={{ color: BLUE, fontWeight: 500 }}>{userName}</span>
              </p>
              <div style={{ display: 'flex', gap: 8, background: 'var(--ws-bg-warning, #fff7ed)', border: '1px solid rgba(217,119,6,0.25)', borderRadius: 6, padding: '10px 12px', fontSize: 12, color: '#b45309', lineHeight: 1.45 }}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="#d97706" style={{ flexShrink: 0, marginTop: 1 }}><path d="M7.13 1.7L.6 13a1 1 0 00.87 1.5h13.06a1 1 0 00.87-1.5L8.87 1.7a1 1 0 00-1.74 0z" /><rect x="7.3" y="6" width="1.4" height="4" rx="0.5" fill="#fff" /><circle cx="8" cy="11.6" r="0.8" fill="#fff" /></svg>
                <span>Switching to a project scoped schedule is recommended as future changes to user permissions can cause builds to fail.</span>
              </div>
            </>
          )}
          {buildScope === 'project' && (
            <div style={{ border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 4, overflow: 'hidden' }}>
              {/* Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid var(--ws-border, #e5e7eb)' }}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
                <input value={projectFilter} onChange={e => setProjectFilter(e.target.value)} placeholder="Filter projects…"
                  style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, width: '100%', color: 'var(--ws-text, #1d1d1f)', fontFamily: 'inherit' }} />
              </div>
              {/* INCLUDED */}
              <div style={{ background: 'var(--ws-bg-subtle, #f1f3f5)', padding: '5px 10px', fontSize: 10.5, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.5 }}>INCLUDED</div>
              {includedProjects.length === 0 ? (
                <div style={{ padding: '12px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>No included projects</div>
              ) : includedProjects.map(p => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 10px', borderBottom: '1px solid var(--ws-border, #f0f0f0)' }}>
                  <span style={{ flexShrink: 0, display: 'flex' }}>{renderIconByName('projects', 15, 'var(--ws-text-secondary, #5c7080)')}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  {/* Locked: a project whose files are in the build can't be excluded. */}
                  <button type="button" disabled title="Contains build resources, so it can't be excluded"
                    style={{ border: 'none', background: 'transparent', cursor: 'not-allowed', color: 'var(--ws-text-quaternary, #c9d1d9)', padding: 2, display: 'flex', flexShrink: 0 }}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6.5" /><path d="M5 8h6" /></svg>
                  </button>
                </div>
              ))}
              {/* EXCLUDED — a project lands here only when ALL its build artifacts are excluded. */}
              <div style={{ background: 'var(--ws-bg-subtle, #f1f3f5)', padding: '5px 10px', fontSize: 10.5, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.5 }}>EXCLUDED</div>
              {excludedProjects.length === 0 ? (
                <div style={{ padding: '12px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>No excluded projects</div>
              ) : excludedProjects.map(p => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 10px', borderBottom: '1px solid var(--ws-border, #f0f0f0)' }}>
                  <span style={{ flexShrink: 0, display: 'flex', opacity: 0.6 }}>{renderIconByName('projects', 15, 'var(--ws-text-tertiary, #8b949e)')}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Switch-type confirmation — dropping marked triggers.
          Transparent overlay: captures the click-outside to cancel WITHOUT
          dimming the toolbar/legend/canvas behind it (the card's own shadow
          provides the focus). */}
      {switchModal && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onMouseDown={() => setSwitchModal(null)}
        >
          <div
            onMouseDown={e => e.stopPropagation()}
            style={{ width: 540, maxWidth: 'calc(100vw - 32px)', background: 'var(--ws-bg-elevated, #fff)', borderRadius: 4, boxShadow: '0 16px 48px rgba(15,23,42,0.28)', overflow: 'hidden' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px 8px' }}>
              <span style={{ flexShrink: 0, display: 'flex' }}>{renderIconByName('warning-sign', 18, '#E8A838')}</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--ws-text, #1d1d1f)', flex: 1 }}>Schedule warning</span>
              <button onClick={() => setSwitchModal(null)} aria-label="Close" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-tertiary, #8b949e)', padding: 2, display: 'flex' }}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
            </div>
            <div style={{ padding: '4px 16px 16px', fontSize: 13, color: 'var(--ws-text-secondary, #5c7080)', lineHeight: 1.45 }}>
              Switching schedule type will remove in-progress configuration.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '0 16px 16px' }}>
              <button onClick={() => setSwitchModal(null)} style={{ padding: '7px 14px', borderRadius: 3, border: '1px solid var(--ws-border, #cbd5e1)', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
              <button onClick={confirmSwitch} style={{ padding: '7px 16px', borderRadius: 3, border: 'none', background: BLUE, color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Switch</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
