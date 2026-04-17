// ═══════════════════════════════════════════════════════════════════
// app/dashboard/page.tsx — Minimal hero (greeting + search)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { Search, Command } from 'lucide-react';
import s from './page.module.css';

const dm = (dark: boolean) => dark ? s.dark : s.light;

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

export default function WorkspaceHome() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 6) return 'Working late';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const displayName = isLoaded
    ? (user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress.split('@')[0] || null)
    : null;

  return (
    <div>
      <section className={`${s.hero} ${dm(darkMode)}`}>
        <div className={s.heroContent}>
          <h1 className={s.heroTitle}>
            {greeting}{displayName ? `, ${displayName}` : ''}
          </h1>
          <p className={s.heroSub}>Your operational workspace is up to date</p>
          <SearchTrigger darkMode={darkMode} />
        </div>
      </section>
    </div>
  );
}
