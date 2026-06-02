// lib/nodes/insuite/icons.ts
// Centralized BpIcon config for in-suite nodes — used by NodePalette, N8nNodeRenderer, NodePanelHeader

import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

/** BpIcon name + color for each in-suite node (matches WorkspaceShell exactly) */
export const IN_SUITE_BP_ICONS: Record<string, { icon: string; color: string }> = {
  'node-insuite.ontologyManager':  { icon: 'cube',          color: '#E07B39' }, // C.model
  'node-insuite.objectOperations': { icon: 'cube',          color: '#E07B39' }, // C.model
  'node-insuite.linkOperations':   { icon: 'link',          color: '#007AFF' }, // C.home (blue)
  'node-insuite.twinQuery':        { icon: 'graph',         color: '#2d72d2' }, // C.twin (blue)
  'node-insuite.datasetPipeline':  { icon: 'th',            color: '#2D8659' }, // C.integrations (green)
  'node-insuite.trainingPipeline': { icon: 'layers',        color: '#8B5CF6' }, // C.studio (purple)
  'node-insuite.projectFiles':     { icon: 'folder-open',   color: '#4FC3F7' }, // C.files (blue)
  'node-insuite.alertReport':      { icon: 'notifications', color: '#f59e0b' }, // C.notifications (amber)
};

/** Check if a node name is an in-suite node */
export function isInSuiteNode(name: string): boolean {
  return name in IN_SUITE_BP_ICONS;
}

/** Render the BpIcon SVG for an in-suite node. Returns null if not in-suite. */
export function renderInSuiteIcon(nodeName: string, size: number = 20): React.ReactElement | null {
  const cfg = IN_SUITE_BP_ICONS[nodeName];
  if (!cfg) return null;
  return renderIconByName(cfg.icon, size, cfg.color, cfg.icon === 'cube') ?? null;
}
