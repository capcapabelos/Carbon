// lib/n8n/registry/index.ts
// Exportaciones del módulo registry

// Registry principal
export {
  NodeRegistry,
  NodeRegistryClass,
  type NodeCategory,
  type PaletteNode,
  type PaletteGroup,
  type SearchOptions,
} from './NodeRegistry';

// Re-exportar definiciones para acceso directo si es necesario
export * from './definitions';