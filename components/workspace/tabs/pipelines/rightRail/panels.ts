// components/workspace/tabs/pipelines/rightRail/panels.ts
// Registry of right-rail panels. Each entry pairs a rail button with
// the subcomponent that renders when the panel is active. Adding a
// new tool is one entry here + one panel file under ./ — RightRail
// and PipelineRightSidebar both consume this list without changes.

import type { ComponentType } from 'react';
import { PipelineSearchPanel } from './PipelineSearchPanel';
import { PipelineFileTreePanel } from './PipelineFileTreePanel';
import { PipelineOutputsPanel } from './PipelineOutputsPanel';
import { PipelineChangesPanel } from './PipelineChangesPanel';
import { PipelineDeployPanel } from './PipelineDeployPanel';

export interface RailPanelProps {
  /** Called when the user clicks the panel's close affordance. The
   *  canvas sets `activeRailPanel` back to null, which also flips
   *  the rail button to its inactive state. */
  onClose: () => void;
}

export interface RailPanelDef {
  id: string;
  /** Tooltip + aria-label for the rail button. */
  label: string;
  /** Icon name resolved by `renderIconByName` (Blueprint set). */
  iconName: string;
  Component: ComponentType<RailPanelProps>;
}

export const RIGHT_RAIL_PANELS: RailPanelDef[] = [
  {
    id: 'search',
    label: 'Search pipeline',
    iconName: 'search',
    Component: PipelineSearchPanel,
  },
  {
    id: 'files',
    label: 'Pipeline file tree',
    iconName: 'folder-open',
    Component: PipelineFileTreePanel,
  },
  {
    id: 'outputs',
    label: 'Pipeline outputs',
    iconName: 'output',
    Component: PipelineOutputsPanel,
  },
  {
    id: 'changes',
    label: 'View changes',
    iconName: 'comparison',
    Component: PipelineChangesPanel,
  },
  {
    id: 'deploy',
    label: 'Deploy pipeline',
    iconName: 'build',
    Component: PipelineDeployPanel,
  },
];
