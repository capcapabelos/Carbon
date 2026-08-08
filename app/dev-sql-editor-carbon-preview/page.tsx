'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al terminar.
// Monta CarbonSqlEditor (components/workspace/tabs/editor-carbon/) suelto,
// sin Clerk ni WorkspaceShell detrás, para poder mirarlo en aislamiento.
// Es un componente nuevo e independiente del SQL Editor real — no comparte
// CSS module ni markup con SqlEditorTab.tsx.
import { useDarkMode } from '@/context/DarkModeContext';
import CarbonSqlEditor from '@/components/workspace/tabs/editor-carbon/CarbonSqlEditor';

export default function DevSqlEditorCarbonPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--cds-background)' }}>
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

      <div style={{ flex: 1, minHeight: 0 }}>
        <CarbonSqlEditor />
      </div>
    </div>
  );
}
