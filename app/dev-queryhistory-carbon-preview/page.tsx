'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Monta la nueva vista Query History (Carbon) con datos de muestra.
import { useDarkMode } from '@/context/DarkModeContext';
import QueryHistoryView from '@/components/workspace-carbon/queryhistory/QueryHistoryView';

export default function DevQueryHistoryCarbonPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();

  return (
    <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--cds-background)', color: 'var(--cds-text-primary)', display: 'flex', flexDirection: 'column' }}>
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

      <QueryHistoryView />
    </div>
  );
}
