// app/(app)/[slug]/dashboard/page.tsx
//
// Home view rendered by WorkspaceShell when currentView.type === 'home'
// (see components/workspace/WorkspaceShell.tsx line ~1454 — this file is
// `children`, mounted inside the shell's already-positioned content pane;
// WorkspaceShell itself owns PlatformSidebar, so this page renders content
// only, no chrome of its own).
//
// Built on Carbon primitives (ClickableTile, Tile, Button, Tag, SkeletonText)
// with real workspace data: `ws.recents` (the same recents state the rest of
// the shell tracks) and live counts from the sources/pipelines/datasets APIs.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, useOrganization, useClerk } from '@clerk/nextjs';
import { ClickableTile, Tile, Button, Tag, SkeletonText } from '@carbon/react';
import {
  Add,
  ArrowRight,
  Connect,
  Flow,
  DataTable,
  UserMultiple,
  Db2Database,
  CheckmarkFilled,
  CircleDash,
} from '@carbon/icons-react';
import { useWorkspace, RECENT_COLORS, RecentItemIcon } from '@/components/workspace/WorkspaceShell';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import s from './page.module.css';

type LoadState<T> = { value: T | null; loading: boolean };

const RECENTS_LIMIT = 6;

function timeAgo(ts: number): string {
  const d = Date.now() - ts;
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / 86_400_000)}d ago`;
}

function greetingFor(hour: number): string {
  if (hour < 5) return 'Welcome back';
  if (hour < 12) return 'Welcome back';
  if (hour < 18) return 'Welcome back';
  return 'Good evening';
}

export default function WorkspaceHome() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const { user } = useUser();
  const { organization: activeOrg } = useOrganization();
  const clerk = useClerk();
  const ws = useWorkspace();

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [sources, setSources] = useState<LoadState<number>>({ value: null, loading: true });
  const [pipelines, setPipelines] = useState<LoadState<number>>({ value: null, loading: true });
  const [datasets, setDatasets] = useState<LoadState<number>>({ value: null, loading: true });

  useEffect(() => {
    let cancelled = false;

    fetch('/api/credentials')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        setSources({ value: Array.isArray(json?.data) ? json.data.length : 0, loading: false });
      })
      .catch(() => !cancelled && setSources({ value: null, loading: false }));

    fetch('/api/canvas-workflows?limit=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        setPipelines({ value: typeof json?.total === 'number' ? json.total : 0, loading: false });
      })
      .catch(() => !cancelled && setPipelines({ value: null, loading: false }));

    fetch('/api/datasets?pageSize=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        setDatasets({ value: typeof json?.totalCount === 'number' ? json.totalCount : 0, loading: false });
      })
      .catch(() => !cancelled && setDatasets({ value: null, loading: false }));

    return () => {
      cancelled = true;
    };
  }, [slug]);

  const goto = useCallback((subpath: string) => router.push(buildWorkspacePath(slug, subpath)), [router, slug]);
  const inviteTeam = useCallback(() => clerk.openOrganizationProfile(), [clerk]);

  const firstName = user?.firstName || user?.fullName || 'there';
  const orgLabel = activeOrg?.name || 'your workspace';
  const greeting = mounted ? greetingFor(new Date().getHours()) : 'Welcome back';
  const memberCount = activeOrg?.membersCount ?? null;

  const checklist = useMemo(
    () => [
      { id: 'source', label: 'Connect a data source', done: (sources.value ?? 0) > 0, onClick: () => goto('/integraciones') },
      { id: 'pipeline', label: 'Build your first pipeline', done: (pipelines.value ?? 0) > 0, onClick: () => goto('/canvas') },
      { id: 'dataset', label: 'Materialize a dataset', done: (datasets.value ?? 0) > 0, onClick: () => goto('/canvas') },
      { id: 'team', label: 'Invite your team', done: (memberCount ?? 0) > 1, onClick: inviteTeam },
    ],
    [sources.value, pipelines.value, datasets.value, memberCount, goto, inviteTeam],
  );
  const doneCount = checklist.filter((c) => c.done).length;

  const quickActions = [
    {
      id: 'connect',
      icon: Connect,
      color: '#0f62fe',
      title: 'Connect a data source',
      desc: 'Bring in data from a database, warehouse, or SaaS app.',
      meta: '~2 min',
      onClick: () => goto('/integraciones'),
    },
    {
      id: 'pipeline',
      icon: Flow,
      color: '#8a3ffc',
      title: 'Build a pipeline',
      desc: 'Design a batch or streaming flow on the canvas.',
      meta: '~3 min',
      onClick: () => goto('/canvas'),
    },
    {
      id: 'workflows',
      icon: DataTable,
      color: '#e8a838',
      title: 'Browse your workflows',
      desc: 'Pick up an existing pipeline where you left off.',
      meta: `${pipelines.value ?? '—'} total`,
      onClick: () => goto('/canvas/list'),
    },
    {
      id: 'invite',
      icon: UserMultiple,
      color: '#24a148',
      title: 'Invite your team',
      desc: 'Bring teammates into this workspace to collaborate.',
      meta: memberCount != null ? `${memberCount} member${memberCount === 1 ? '' : 's'}` : '',
      onClick: inviteTeam,
    },
  ];

  const statTiles = [
    { id: 'sources', label: 'Connected sources', state: sources, icon: Connect, onClick: () => goto('/integraciones') },
    { id: 'pipelines', label: 'Pipelines', state: pipelines, icon: Flow, onClick: () => goto('/canvas/list') },
    { id: 'datasets', label: 'Datasets', state: datasets, icon: Db2Database, onClick: () => goto('/canvas') },
  ];

  const recentList = ws.recents.slice(0, RECENTS_LIMIT);

  return (
    <div className={s.main}>
      {/* ── Hero ─────────────────────────────────────────────── */}
      <section className={s.hero}>
        <div className={s.heroText}>
          <p className={s.heroEyebrow}>{orgLabel}</p>
          <h1 className={s.heroTitle}>{greeting}, {firstName}.</h1>
          <p className={s.heroSubtitle}>
            Here&apos;s what&apos;s happening across your data infrastructure.
          </p>
        </div>
        <div className={s.heroActions}>
          <Button kind="primary" renderIcon={Add} onClick={() => goto('/canvas')}>
            New pipeline
          </Button>
          <Button kind="secondary" renderIcon={Connect} onClick={() => goto('/integraciones')}>
            Connect a source
          </Button>
        </div>
      </section>

      {/* ── Quick actions ───────────────────────────────────── */}
      <section className={s.section}>
        <h2 className={s.sectionTitle}>Quick actions</h2>
        <div className={s.actionGrid}>
          {quickActions.map((a) => (
            <ClickableTile key={a.id} className={s.actionCard} onClick={a.onClick}>
              <span className={s.actionIcon} style={{ background: `${a.color}1f`, color: a.color }}>
                <a.icon size={20} />
              </span>
              <span className={s.actionTitle}>{a.title}</span>
              <p className={s.actionDesc}>{a.desc}</p>
              {a.meta && <span className={s.actionMeta}>{a.meta}</span>}
            </ClickableTile>
          ))}
        </div>
      </section>

      {/* ── Jump back in ────────────────────────────────────── */}
      <section className={s.section}>
        <div className={s.sectionHeaderRow}>
          <h2 className={s.sectionTitle}>Jump back in</h2>
          {recentList.length > 0 && <span className={s.sectionHint}>Recently visited</span>}
        </div>

        {recentList.length === 0 ? (
          <Tile className={s.emptyTile}>
            <p className={s.emptyTitle}>No recent activity yet</p>
            <p className={s.emptyDesc}>Pages you visit across the workspace will show up here for quick access.</p>
          </Tile>
        ) : (
          <div className={s.recentRow}>
            {recentList.map((item) => {
              const color = item.color || RECENT_COLORS[item.iconType] || '#607D8B';
              return (
                <ClickableTile
                  key={item.key}
                  className={s.recentCard}
                  onClick={() => ws.navigateTo({
                    type: item.nav.viewType,
                    label: item.nav.viewLabel,
                    objectId: item.nav.objectId,
                    objectName: item.nav.objectName,
                    typeName: item.nav.typeName,
                    typeColor: item.nav.typeColor,
                    query: item.nav.query,
                    deepState: item.nav.deepState,
                  })}
                >
                  <span className={s.recentIcon}>
                    <RecentItemIcon iconType={item.iconType} iconName={item.iconName} color={color} size={16} />
                  </span>
                  <span className={s.recentLabel}>{item.label}</span>
                  {item.path && <span className={s.recentPath}>{item.path}</span>}
                  <span className={s.recentTime}>{timeAgo(item.timestamp)}</span>
                </ClickableTile>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Estate stats + getting started ──────────────────── */}
      <section className={s.bottomGrid}>
        <div className={s.estateCol}>
          <h2 className={s.sectionTitle}>Your data estate</h2>
          <div className={s.statGrid}>
            {statTiles.map((st) => (
              <ClickableTile key={st.id} className={s.statCard} onClick={st.onClick}>
                <div className={s.statTop}>
                  <st.icon size={16} className={s.statIcon} />
                  <ArrowRight size={14} className={s.statArrow} />
                </div>
                {st.state.loading ? (
                  <SkeletonText width="40%" heading />
                ) : (
                  <span className={s.statValue}>{st.state.value ?? '—'}</span>
                )}
                <span className={s.statLabel}>{st.label}</span>
              </ClickableTile>
            ))}
          </div>
        </div>

        <div className={s.checklistCol}>
          <div className={s.sectionHeaderRow}>
            <h2 className={s.sectionTitle}>Getting started</h2>
            <Tag type={doneCount === checklist.length ? 'green' : 'gray'} size="sm">
              {doneCount}/{checklist.length}
            </Tag>
          </div>
          <Tile className={s.checklistTile}>
            {checklist.map((c) => (
              <button
                key={c.id}
                type="button"
                className={s.checklistRow}
                onClick={c.onClick}
                disabled={c.done}
              >
                {c.done ? (
                  <CheckmarkFilled size={18} className={s.checklistIconDone} />
                ) : (
                  <CircleDash size={18} className={s.checklistIconPending} />
                )}
                <span className={c.done ? s.checklistLabelDone : s.checklistLabel}>{c.label}</span>
                {!c.done && <ArrowRight size={14} className={s.checklistArrow} />}
              </button>
            ))}
          </Tile>
        </div>
      </section>
    </div>
  );
}
