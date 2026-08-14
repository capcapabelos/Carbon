'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Monta el Home de Workspaces (launcher Carbon) con datos de muestra
// y expone los estados feos que hay que mirar antes de dar el diseño por bueno.
import { useMemo, useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import WorkspaceHomeView from '@/components/workspace-carbon/home/WorkspaceHomeView';
import {
  WORKSPACE_APPS,
  type WorkspaceApp,
  type WorkspaceFact,
} from '@/components/workspace-carbon/home/appCatalog';

type Scenario =
  | 'default'
  | 'no-facts'
  | 'unknown-facts'
  | 'empty-catalog'
  | 'one'
  | 'twelve'
  | 'long-name'
  | 'coming-soon'
  | 'zero';

const SCENARIOS: Scenario[] = [
  'default',
  'no-facts',
  'unknown-facts',
  'empty-catalog',
  'one',
  'twelve',
  'long-name',
  'coming-soon',
  'zero',
];

const FACTS: WorkspaceFact[] = [
  { id: 'tables', label: 'Tables', value: 84 },
  { id: 'schemas', label: 'Schemas', value: 6 },
  { id: 'role', label: 'Your role', value: 'Editor' },
];

// Hechos "conocidos pero no cargados": la franja aparece con su altura final y
// no salta al resolver el fetch.
const FACTS_UNKNOWN: WorkspaceFact[] = FACTS.map((f) => ({ ...f, value: null }));

export default function DevWorkspaceHomePreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();
  const [lastAction, setLastAction] = useState('');
  const [scenario, setScenario] = useState<Scenario>('default');

  const apps = useMemo<readonly WorkspaceApp[]>(() => {
    const base: readonly WorkspaceApp[] = WORKSPACE_APPS;
    switch (scenario) {
      case 'zero':
        return [];
      case 'one':
        return [base[0]];
      // 12 apps: es donde se ve si la rejilla y las alturas de fila aguantan.
      case 'twelve':
        return Array.from({ length: 12 }, (_, i) => ({ ...base[i % 2], id: `app-${i}` }));
      // Nombre patológico en un solo token: el único caso donde
      // `overflow-wrap: anywhere` y el clamp de 2 líneas se ganan el sueldo.
      case 'long-name':
        return [{ ...base[0], name: 'OntologyStudioAndSemanticModelManagerXL' }, base[1]];
      case 'coming-soon':
        return [base[0], { ...base[1], status: 'coming-soon' as const }];
      default:
        return base;
    }
  }, [scenario]);

  const facts = scenario === 'no-facts' ? undefined : scenario === 'unknown-facts' ? FACTS_UNKNOWN : FACTS;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--cds-background)', color: 'var(--cds-text-primary)' }}>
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

      <div
        style={{
          position: 'fixed', top: 16, right: 16, zIndex: 999, display: 'flex', flexWrap: 'wrap',
          gap: 4, maxWidth: 440, justifyContent: 'flex-end',
        }}
      >
        {SCENARIOS.map((s) => (
          <button
            key={s}
            onClick={() => setScenario(s)}
            style={{
              height: 28, padding: '0 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
              border: '1px solid var(--cds-border-subtle-01)',
              background: scenario === s ? 'var(--cds-layer-accent-01)' : 'var(--cds-layer-01)',
              color: 'var(--cds-text-primary)',
            }}
          >
            {s}
          </button>
        ))}
      </div>

      <div
        style={{
          position: 'fixed', bottom: 16, left: 16, zIndex: 999,
          fontFamily: 'var(--font-ibm-plex-sans)', fontSize: 12, color: 'var(--cds-text-secondary)',
        }}
      >
        {lastAction && (
          <span>
            last action: <strong>{lastAction}</strong>
          </span>
        )}
      </div>

      <WorkspaceHomeView
        apps={apps}
        facts={facts}
        catalogIsEmpty={scenario === 'empty-catalog'}
        onLaunchApp={(id) => setLastAction(`launch ${id}`)}
        onOpenCatalog={() => setLastAction('open catalog')}
        onConnectSource={() => setLastAction('connect source')}
        organizationName="Acme Corp"
      />
    </div>
  );
}
