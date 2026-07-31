'use client';

// components/workspace/tabs/bi/BITab.tsx
// ═══════════════════════════════════════════════════════════════════
// BUSINESS INTELLIGENCE — the section container
// ═══════════════════════════════════════════════════════════════════
// Hierarchy note (this is the point of the file): BI is NOT an
// application. It sits at the same level as Files, Data Warehouse and
// SQL Editor — a fixed section of the workspace shell, reached from a
// pinned tool-rail button rather than the Applications modal.
//
// What it DOES hold is the catalog of Carbon's BI applications: this
// container resolves each one from the shell's `appDefinitions` (the
// single source of truth for app name / description / color) and hands
// the presentational surfaces a ready list. Nothing about an app is
// restated here, so renaming an app in the shell renames it here too.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import LineageIcon from '@/components/workspace/shared/LineageIcon';
import BIHome from './BIHome';

/** A BI artifact listed on the home catalog. */
export interface BIReport {
  id: string;
  name: string;
  description: string | null;
  /** What kind of BI artifact this is — report, dashboard, metric sheet… */
  kind: string;
  /** Human label of the backing Warehouse table / query, when known. */
  source: string | null;
  updatedAt: string;
}

/** One BI application, ready to render as a card. */
export interface BIAppCard {
  id: string;
  name: string;
  description: string;
  color: string;
  /** Card-sized (24px) icon node — the shell's own icons are rail-sized (18px). */
  icon: React.ReactNode;
  open: () => void;
}

/** The BI applications, in the order they appear on the home. Ids are the
 *  shell's `appDefinitions` ids — that's what makes this a lookup, not a
 *  second copy of the app registry. */
const BI_APP_IDS = [
  'node-graph',       // Lineage
  'twin',             // Graph Designer
  'dashboards',       // Dashboard
  'pages',            // Notepad
  'map',              // Map
  'model-manager',    // Ontology Manager
  'object-explorer',  // Object Explorer
] as const;

type BIView = 'home';

const NAV_KEY = 'bi_tab_nav';

interface NavState { view: BIView }

function saveNav(s: NavState) { try { sessionStorage.setItem(NAV_KEY, JSON.stringify(s)); } catch {} }
function restoreNav(): NavState | null {
  try { const r = sessionStorage.getItem(NAV_KEY); if (!r) return null; const p = JSON.parse(r); return p?.view ? p : null; } catch { return null; }
}

interface Props { deepState?: Record<string, any> }

export default function BITab({ deepState }: Props) {
  const [view, setView] = useState<BIView>('home');
  // The BI catalog has no endpoint yet — the section ships with its shell and
  // an honest empty state rather than a fetch to a route that doesn't exist.
  // When `/api/bi/reports` lands, this is the only place that changes: fill
  // `reports` from it and flip `loading` while it's in flight.
  const [reports] = useState<BIReport[]>([]);
  const [loading] = useState(false);
  const [error] = useState<string | null>(null);

  const {
    appDefinitions,
    openGraph, openTwin, openDashboards, openPages,
    openMap, openModel, openObjectExplorer,
  } = useWorkspace();

  // Card-sized icons. Lineage and Ontology Manager have bespoke glyphs
  // (the silver+gold lineage mark, the 3-tone isometric cube) that are the
  // single source of truth wherever those artifacts appear — so they're
  // rendered the same way here, just larger.
  const appIcons: Record<string, React.ReactNode> = useMemo(() => ({
    'node-graph':      <LineageIcon size={24} />,
    'twin':            renderIconByName('graph', 24, '#2d72d2'),
    'dashboards':      renderIconByName('timeline-area-chart', 24, '#7c3aed'),
    'pages':           renderIconByName('page-layout', 24, '#2d72d2'),
    'map':             renderIconByName('path-search', 24, '#15803d'),
    'model-manager':   renderIconByName('cube', 24, '#E07B39', true),
    'object-explorer': renderIconByName('data-search', 24, '#6366f1'),
  }), []);

  const appOpeners: Record<string, () => void> = useMemo(() => ({
    'node-graph':      openGraph,
    'twin':            openTwin,
    'dashboards':      openDashboards,
    'pages':           openPages,
    'map':             openMap,
    'model-manager':   openModel,
    'object-explorer': openObjectExplorer,
  }), [openGraph, openTwin, openDashboards, openPages, openMap, openModel, openObjectExplorer]);

  // Resolve each BI app against the shell registry. An id that no longer
  // exists there (app retired/renamed) drops out rather than rendering a
  // half-empty card — the registry stays the authority.
  const apps = useMemo<BIAppCard[]>(() => (
    BI_APP_IDS.flatMap((id) => {
      const def = appDefinitions.find((a) => a.id === id);
      const open = appOpeners[id];
      if (!def || !open) return [];
      return [{
        id,
        name: def.name,
        description: def.description,
        color: def.color,
        icon: appIcons[id] ?? null,
        open,
      }];
    })
  ), [appDefinitions, appIcons, appOpeners]);

  useEffect(() => {
    const n = restoreNav();
    if (n?.view) setView(n.view);
  }, []);

  // Cross-tab deep-link — e.g. a future "See in BI" action lands on a view
  // directly instead of the home catalog.
  useEffect(() => {
    const wanted = deepState?.view;
    if (wanted === 'home') setView('home');
  }, [deepState?.view]);

  useEffect(() => { saveNav({ view }); }, [view]);

  const openReport = useCallback((_report: BIReport) => {
    // Report detail view lands with the BI catalog; until then the home is
    // the only view, so opening a row is a no-op by construction (the list
    // is always empty).
    setView('home');
  }, []);

  const retry = useCallback(() => { /* no catalog endpoint to retry yet */ }, []);

  return (
    <BIHome
      apps={apps}
      reports={reports}
      loading={loading}
      error={error}
      onRetry={retry}
      onOpenReport={openReport}
    />
  );
}
