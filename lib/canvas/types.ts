// lib/canvas/types.ts
// Tipos compartidos para el sistema de Canvas Workflows
// ⚠️ SOLO TIPOS - Las funciones de serialización están en serialization.ts

import type { Node, Edge } from 'reactflow';

// ============================================================================
// NODE & CONNECTION TYPES
// ============================================================================

/**
 * Nodo serializado para persistencia
 * Compatible con ReactFlow pero con campos adicionales
 */
export interface SerializedNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: {
    label: string;
    nodeName: string;
    icon?: string;
    description?: string;
    parameters?: Record<string, unknown>;
    inputs?: Array<{ type: string; index: number; label?: string }>;
    outputs?: Array<{ type: string; index: number; label?: string }>;
    render?: {
      type: string;
      options?: Record<string, unknown>;
    };
    [key: string]: unknown;
  };
  width?: number;
  height?: number;
}

/**
 * Formato de conexiones estilo n8n
 * { [sourceNodeId]: { [outputType]: [[{ node, type, index }]] } }
 */
export interface N8nConnections {
  [sourceNodeId: string]: {
    [outputType: string]: Array<Array<{
      node: string;
      type: string;
      index: number;
    }>>;
  };
}

// ============================================================================
// WORKFLOW TYPES
// ============================================================================

/**
 * Workflow como se almacena en la base de datos (snake_case)
 */
export interface CanvasWorkflowDB {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  nodes: SerializedNode[];
  connections: N8nConnections;
  settings: Record<string, unknown>;
  pin_data: Record<string, unknown> | null;
  version_id: string;
  is_active: boolean;
  is_archived: boolean;
  meta: Record<string, unknown>;
  tags: string[];
  created_at: string;
  updated_at: string;
  // ── Folder binding (v11) ──
  folder_id: string | null;
  folder_path: string | null;
  // ── Project file link (v12) ──
  file_id: string | null;
}

/**
 * Workflow para uso en el frontend (camelCase)
 */
export interface CanvasWorkflow {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  nodes: SerializedNode[];
  connections: N8nConnections;
  settings: Record<string, unknown>;
  pinData: Record<string, unknown> | null;
  versionId: string;
  isActive: boolean;
  isArchived: boolean;
  meta: Record<string, unknown>;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  // ── Folder binding (v11) ──
  folderId: string | null;
  folderPath: string | null;
  // ── Project file link (v12) ──
  fileId: string | null;
}

/**
 * Viewport del canvas
 */
export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

// ============================================================================
// API REQUEST/RESPONSE TYPES
// ============================================================================

/**
 * Payload para crear un workflow
 */
export interface CreateWorkflowRequest {
  name?: string;
  description?: string;
  nodes: SerializedNode[];
  connections: N8nConnections;
  settings?: Record<string, unknown>;
  pinData?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  tags?: string[];
  // ── Folder binding (v11) ──
  folderId?: string;
  folderPath?: string;
  // ── Project file link (v12) ──
  projectId?: string;
}

/**
 * Payload para actualizar un workflow
 */
export interface UpdateWorkflowRequest {
  name?: string;
  description?: string;
  nodes?: SerializedNode[];
  connections?: N8nConnections;
  settings?: Record<string, unknown>;
  pinData?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  tags?: string[];
  isActive?: boolean;
  isArchived?: boolean;
  expectedVersionId?: string;
  // ── Folder binding (v11) ──
  folderId?: string;
  folderPath?: string;
}

/**
 * Filtros para listar workflows
 */
export interface WorkflowListFilters {
  search?: string;
  isArchived?: boolean;
  isActive?: boolean;
  tags?: string[];
  limit?: number;
  offset?: number;
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  sortOrder?: 'asc' | 'desc';
  // ── Folder filter (v11) ──
  folderId?: string;
}

// ============================================================================
// DB CONVERSION UTILITIES
// ============================================================================

/**
 * Convierte un workflow de DB (snake_case) a frontend (camelCase)
 */
export function dbToFrontend(db: CanvasWorkflowDB): CanvasWorkflow {
  return {
    id: db.id,
    userId: db.user_id,
    name: db.name,
    description: db.description,
    nodes: db.nodes || [],
    connections: db.connections || {},
    settings: db.settings || {},
    pinData: db.pin_data,
    versionId: db.version_id,
    isActive: db.is_active,
    isArchived: db.is_archived,
    meta: db.meta || {},
    tags: db.tags || [],
    createdAt: db.created_at,
    updatedAt: db.updated_at,
    // ── Folder binding (v11) ──
    folderId: db.folder_id || null,
    folderPath: db.folder_path || null,
    // ── Project file link (v12) ──
    fileId: db.file_id || null,
  };
}

/**
 * Genera un nuevo version ID
 */
export function generateVersionId(): string {
  return crypto.randomUUID();
}

/**
 * Verifica si hay conflicto de versión
 */
export function hasVersionConflict(
  expectedVersionId: string | undefined,
  currentVersionId: string
): boolean {
  if (!expectedVersionId) return false;
  return expectedVersionId !== currentVersionId;
}
