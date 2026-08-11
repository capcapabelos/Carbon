'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Monta la nueva vista Files (Carbon) con datos de muestra.
import { useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import FilesTab, { SAMPLE_ENTRIES } from '@/components/workspace-carbon/files/FilesTab';
import FolderPickerModal from '@/components/workspace-carbon/files/FolderPickerModal';

export default function DevFilesCarbonPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();
  const [lastAction, setLastAction] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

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

      <div style={{
        position: 'fixed', bottom: 16, left: 16, zIndex: 999,
        fontFamily: 'var(--font-ibm-plex-sans)', fontSize: 12, color: 'var(--cds-text-secondary)',
      }}>
        {lastAction && <span>last action: <strong>{lastAction}</strong></span>}
      </div>

      <button
        onClick={() => setPickerOpen(true)}
        style={{
          position: 'fixed', top: 16, right: 200, zIndex: 999, height: 32, padding: '0 16px',
          border: '1px solid var(--cds-border-subtle-01)', background: 'var(--cds-layer-01)', color: 'var(--cds-text-primary)',
          fontFamily: 'inherit', fontSize: 13, cursor: 'pointer',
        }}
      >
        Open folder picker
      </button>

      <FilesTab
        entries={SAMPLE_ENTRIES}
        onOpenEntry={(e) => setLastAction(`open ${e.name}`)}
        onCreate={(kind) => setLastAction(`create ${kind}`)}
        onShare={() => setLastAction('share')}
      />

      <FolderPickerModal
        open={pickerOpen}
        itemCount={3}
        itemLabel="dashboard"
        onCancel={() => setPickerOpen(false)}
        onConfirm={(folder) => { setLastAction(`saved to ${folder.path}`); setPickerOpen(false); }}
      />
    </div>
  );
}
