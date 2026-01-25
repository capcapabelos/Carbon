// components/dashboard/canvas/NodePropertiesPanel/index.ts
// Exports del sistema de Node Properties Panel v2

// Main Panel (ahora es el default)
export { NodePropertiesPanelV2 } from './NodePropertiesPanel';
export { NodePropertiesPanelV2 as NodePropertiesPanel } from './NodePropertiesPanel';
export type { NodePropertiesPanelV2Props } from './NodePropertiesPanel';

// Sub-components
export { NodePanelHeader } from './components/NodePanelHeader';
export { TriggerPanel } from './components/TriggerPanel';
export { InputPanel, OutputPanel } from './components/InputPanel';
export { NodeSettings } from './components/NodeSettings';

// Default export
export { NodePropertiesPanelV2 as default } from './NodePropertiesPanel';