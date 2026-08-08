'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al terminar.
// Monta PlatformSidebar (components/platform-shell/) suelto, sin Clerk ni
// WorkspaceShell detrás, para poder mirarlo en aislamiento. Componente nuevo
// e independiente del sidebar real — no comparte CSS module ni markup con
// WorkspaceShell.
import { useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from '@/components/platform-shell/PlatformSidebar';

export default function DevPlatformSidebarPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();
  const [activeId, setActiveId] = useState('home');
  const [sidebarExpanded, setSidebarExpanded] = useState(true);

  return (
    <div style={{ height: '100vh', background: 'var(--cds-background)' }}>
      <button
        onClick={toggleDarkMode}
        style={{
          position: 'fixed', bottom: 16, right: 16, zIndex: 999, height: 32, padding: '0 16px',
          border: 0, background: 'var(--cds-button-primary)', color: 'var(--cds-text-on-color)',
          fontFamily: 'inherit', fontSize: 14, cursor: 'pointer',
        }}
      >
        {dark ? 'g100 → white' : 'white → g100'}
      </button>

      <PlatformSidebar activeId={activeId} onNavigate={setActiveId} onExpandedChange={setSidebarExpanded} />

      <main
        style={{
          marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
          height: '100%',
          padding: 32,
          color: 'var(--cds-text-primary)',
          fontFamily: 'var(--font-ibm-plex-sans)',
          transition: 'margin-inline-start 110ms cubic-bezier(0.2, 0, 0.38, 0.9)',
        }}
      >
        <p style={{ fontSize: 12, color: 'var(--cds-text-secondary)', marginBottom: 4 }}>Active nav id</p>
        <p style={{ fontSize: 24, fontWeight: 600, fontFamily: 'var(--font-ibm-plex-mono)' }}>{activeId}</p>
      </main>
    </div>
  );
}
