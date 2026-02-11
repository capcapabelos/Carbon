// components/dashboard/map/graph/three/templates/index.ts
// Barrel export for template system

export { getAllTemplates, getTemplate, getTemplatesByCategory } from './TemplateRegistry';
export type { TemplateDescriptor, TemplateEntity, TemplateConnection, TemplateProps } from './TemplateRegistry';

export { selectTemplate, selectBestTemplate, buildOntologyProfile } from './AISelector';
export type { SelectorResult, OntologyProfile } from './AISelector';

export { default as TemplateRenderer, registerTemplate, getRegisteredTemplateIds } from './TemplateRenderer';