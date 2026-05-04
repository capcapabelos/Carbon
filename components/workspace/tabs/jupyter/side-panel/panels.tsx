// components/workspace/tabs/jupyter/side-panel/panels.tsx
//
// Registry of side-panel views. The notebook left-rail iterates this
// list to render its buttons; SidePanel iterates the same list to
// resolve which body component to mount when one is active. The `id`
// is the contract — UI labels and icons can change without rippling.

import type React from 'react';
import { Box, Database, LayoutGrid } from 'lucide-react';

import DashboardsPanel from './DashboardsPanel';
import DatasetsPanel from './DatasetsPanel';
import ObjectTypesPanel from './ObjectTypesPanel';

export type RailPanelId = 'datasets' | 'object-types' | 'dashboards';

export interface RailPanelBodyProps {
  notebookId: string;
}

export interface RailPanel {
  id: RailPanelId;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  Body: React.ComponentType<RailPanelBodyProps>;
}

export const RAIL_PANELS: readonly RailPanel[] = [
  { id: 'datasets',     label: 'Datasets',     icon: Database,   Body: DatasetsPanel },
  { id: 'object-types', label: 'Object types', icon: Box,        Body: ObjectTypesPanel },
  { id: 'dashboards',   label: 'Dashboards',   icon: LayoutGrid, Body: DashboardsPanel },
] as const;

export function getRailPanel(id: RailPanelId | null): RailPanel | null {
  if (!id) return null;
  return RAIL_PANELS.find((p) => p.id === id) ?? null;
}
