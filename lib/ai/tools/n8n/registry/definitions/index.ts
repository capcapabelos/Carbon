// lib/n8n/registry/definitions/index.ts
// Exportaciones centralizadas de todas las definiciones de nodos

export { triggerNodes } from './triggers';
export { actionNodes } from './actions';
export { transformNodes } from './transform';
export { aiNodes } from './ai';

// Re-exportar nodos individuales para importación directa si es necesario
export * from './triggers';
export * from './actions';
export * from './transform';
export * from './ai';