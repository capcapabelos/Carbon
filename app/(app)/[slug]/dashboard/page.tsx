'use client';

import React, { useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  useWorkspace,
  RECENT_COLORS,
  RecentItemIcon,
  type RecentItem,
} from '@/components/workspace/WorkspaceShell';
import { Search } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import s from './page.module.css';

const dm = (dark: boolean) => (dark ? s.dark : s.light);

// ─── helpers ─────────────────────────────────────────────────────
function useGreeting() {
  return useMemo(() => {
    const h = new Date().getHours();
    if (h < 6)  return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);
}

function agoShort(ts: number) {
  const d = Date.now() - ts;
  if (d < 60_000)     return 'just now';
  if (d < 3_600_000)  return `${Math.floor(d / 60_000)}m`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h`;
  return `${Math.floor(d / 86_400_000)}d`;
}

function groupRecents(items: RecentItem[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;
  const today: RecentItem[] = [];
  const yesterday: RecentItem[] = [];
  const week: RecentItem[] = [];
  const earlier: RecentItem[] = [];
  for (const it of items) {
    if (it.timestamp >= startOfToday)          today.push(it);
    else if (it.timestamp >= startOfYesterday) yesterday.push(it);
    else if (it.timestamp >= startOfWeek)      week.push(it);
    else                                       earlier.push(it);
  }
  return [
    { label: 'Today',             items: today },
    { label: 'Yesterday',         items: yesterday },
    { label: 'Earlier this week', items: week },
    { label: 'Earlier',           items: earlier },
  ].filter(g => g.items.length > 0);
}

// ─── Search trigger ──────────────────────────────────────────────
function SearchTrigger({ darkMode }: { darkMode: boolean }) {
  const ws = useWorkspace();
  const open = () => ws.openGlobalSearch();
  return (
    <div className={s.searchWrap}>
      <div
        className={`${s.searchBar} ${dm(darkMode)}`}
        onClick={open}
        role="button"
        tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
        style={{ cursor: 'pointer' }}
      >
        <Search size={17} className={`${s.searchIcon} ${dm(darkMode)}`} />
        <span className={`${s.searchInput} ${dm(darkMode)}`} style={{ opacity: 0.5, flex: 1, textAlign: 'left' }}>
          Search apps, objects, files, or ask a question…
        </span>
      </div>
    </div>
  );
}

// ─── Learning path ───────────────────────────────────────────────
type LearningStep = {
  id: string;
  title: string;
  description: string;
  icon: string;
  color: string;
  appId?: string;
};

const LEARNING_STEPS: LearningStep[] = [
  { id: 'overview', title: 'Get started',           description: 'Learn the platform in under 5 minutes',     icon: 'rocket',   color: '#8B5CF6' },
  { id: 'connect',  title: 'Connect a data source', description: 'Sync data from an external system',         icon: 'database', color: '#2D8659', appId: 'data-connection' },
  { id: 'model',    title: 'Build the model',       description: 'Design your data model: types, instances, links and actions', icon: 'cube',     color: '#E07B39', appId: 'model-manager' },
];

function LearningSection({ darkMode }: { darkMode: boolean }) {
  const ws = useWorkspace();
  const onOpen = (step: LearningStep) => {
    if (!step.appId) return;
    const app = ws.appDefinitions.find(a => a.id === step.appId);
    if (app) ws.openApp(app);
  };

  return (
    <div className={`${s.sidePanel} ${s.learningPanel} ${dm(darkMode)}`}>
      <div className={s.learningGrid}>
        {LEARNING_STEPS.map(step => (
          <button
            key={step.id}
            type="button"
            className={`${s.learningCard} ${dm(darkMode)}`}
            onClick={() => onOpen(step)}
            aria-label={step.title}
          >
            <div className={s.learningIcon} style={{ background: `${step.color}14` }}>
              {renderIconByName(step.icon, 18, step.color)}
            </div>
            <h4 className={`${s.learningTitle} ${dm(darkMode)}`}>{step.title}</h4>
            <p className={`${s.learningDesc} ${dm(darkMode)}`}>{step.description}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Recent ──────────────────────────────────────────────────────
const HOME_RECENTS_LIMIT = 10;

function RecentSection({ darkMode }: { darkMode: boolean }) {
  const ws = useWorkspace();
  const groups = useMemo(
    () => groupRecents(ws.recents.slice(0, HOME_RECENTS_LIMIT)),
    [ws.recents]
  );

  return (
    <section>
      <div className={s.sectionHeader}>
        <h2 className={`${s.sectionLabel} ${dm(darkMode)}`}>Recent</h2>
      </div>
      <div className={`${s.sidePanel} ${s.recentsPanel} ${dm(darkMode)}`}>
      {groups.length === 0 ? (
        <div className={s.empty}>
          <div className={`${s.emptyIconOutlined} ${dm(darkMode)}`}>
            {renderIconByName('history', 84, '#8b8b96')}
          </div>
          <div className={`${s.emptyTitle} ${dm(darkMode)}`}>No recent views yet</div>
        </div>
      ) : (
        <div>
          {groups.map(g => (
            <div key={g.label} className={s.recentsGroup}>
              <h4 className={`${s.recentsGroupHeader} ${dm(darkMode)}`}>{g.label}</h4>
              {g.items.map(item => {
                const color = item.color || RECENT_COLORS[item.iconType] || '#607D8B';
                return (
                  <button
                    key={item.key}
                    className={`${s.recentRow} ${dm(darkMode)}`}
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
                    <div className={s.recentIconWrap} style={{ background: `${color}14` }}>
                      <RecentItemIcon iconType={item.iconType} iconName={item.iconName} color={color} size={14} />
                    </div>
                    <div className={s.recentBody}>
                      <div className={`${s.recentLabel} ${dm(darkMode)}`}>{item.label}</div>
                      <div className={`${s.recentPath} ${dm(darkMode)}`}>{item.path}</div>
                    </div>
                    <div className={`${s.recentAgo} ${dm(darkMode)}`}>{agoShort(item.timestamp)}</div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      </div>
    </section>
  );
}

// ─── Applications (favorited apps, click → openApp) ──────────────
function ApplicationsSidebar({ darkMode }: { darkMode: boolean }) {
  const ws = useWorkspace();
  const favorites = ws.appDefinitions.filter(app => ws.favorites.includes(app.id));

  return (
    <section>
      <div className={s.sectionHeader}>
        <h2 className={`${s.sectionLabel} ${dm(darkMode)}`}>Applications</h2>
        <button className={s.sectionLink} onClick={() => ws.openApplicationsModal()}>View all</button>
      </div>
      <div className={`${s.sidePanel} ${s.appsPanel} ${dm(darkMode)}`}>
        {favorites.length === 0 ? (
          <div className={s.sideEmpty}>
            <div className={`${s.emptyIconOutlined} ${dm(darkMode)}`}>
              {renderIconByName('grid', 64, '#8b8b96')}
            </div>
            <div className={`${s.sideEmptyHint} ${dm(darkMode)}`}>
              Pin applications from the launcher to see them here.
            </div>
          </div>
        ) : (
          <div className={s.favGrid}>
            {favorites.map(app => (
              <button
                key={app.id}
                type="button"
                className={`${s.favTile} ${dm(darkMode)}`}
                onClick={() => ws.openApp(app)}
                aria-label={`Open ${app.name}`}
                title={app.name}
              >
                <div className={s.favTileIcon} style={{ background: `${app.color}14` }}>{app.icon}</div>
                <span className={`${s.favTileName} ${dm(darkMode)}`}>{app.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ─── Get in touch (two CTAs) ─────────────────────────────────────
function GetInTouchSidebar({ darkMode }: { darkMode: boolean }) {
  return (
    <section>
      <div className={s.sectionHeader}>
        <h2 className={`${s.sectionLabel} ${dm(darkMode)}`}>Get in touch</h2>
      </div>
      <div className={`${s.sidePanel} ${s.supportPanel} ${dm(darkMode)}`}>
        <button type="button" className={`${s.supportBtn} ${s.supportBtnPrimary} ${dm(darkMode)}`}>
          {renderIconByName('chat', 14, 'currentColor')}
          Start a conversation
        </button>
        <button type="button" className={`${s.supportBtn} ${dm(darkMode)}`}>
          {renderIconByName('envelope', 14, 'currentColor')}
          Submit a ticket
        </button>
      </div>
    </section>
  );
}

// ─── Page ────────────────────────────────────────────────────────
export default function WorkspaceHome() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const greeting = useGreeting();

  const displayName = isLoaded
    ? (user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress.split('@')[0] || null)
    : null;

  return (
    <div>
      <section className={`${s.hero} ${dm(darkMode)}`}>
        <div className={s.heroContent}>
          <h1 className={s.heroTitle}>
            {greeting}
            {displayName && (
              <span className={s.heroTitleAccent}>, {displayName}</span>
            )}
          </h1>
          <p className={s.heroSub}>Your operational workspace is up to date</p>

          <SearchTrigger darkMode={darkMode} />
        </div>
      </section>

      <div className={s.homeShell}>
        <div className={s.sectionWrap}>
          <LearningSection darkMode={darkMode} />
        </div>
        <div className={s.twoCol}>
          <RecentSection darkMode={darkMode} />
          <aside className={s.rightStack}>
            <ApplicationsSidebar darkMode={darkMode} />
            <GetInTouchSidebar darkMode={darkMode} />
          </aside>
        </div>
      </div>
    </div>
  );
}