// lib/canvas/adapters/nodeToCanvas.ts
// Adaptador principal: INodeTypeDescription → N8nNodeData (formato canvas)

import type { ReactNode } from 'react';
import type { CanvasConnectionPort } from '../types/connection.types';

// ============================================================================
// INLINE TYPES (evita problemas de resolución con ../types)
// ============================================================================

type NodeConnectionType = 'main' | 'ai_agent' | 'ai_chain' | 'ai_document' | 'ai_embedding' | 'ai_languageModel' | 'ai_memory' | 'ai_outputParser' | 'ai_retriever' | 'ai_textSplitter' | 'ai_tool' | 'ai_vectorStore';

type Icon = string;
type ThemeIconColor = string;

interface INodeTypeBaseDescription {
  name: string;
  displayName: string;
  group?: string[];
  description?: string;
  icon?: Icon;
  iconColor?: ThemeIconColor;
  version: number | number[];
  documentationUrl?: string;
  codex?: { categories?: string[]; alias?: string[] };
}

interface INodeTypeDescription extends INodeTypeBaseDescription {
  inputs: Array<string | { type: string; displayName?: string }>;
  outputs: Array<string | { type: string; displayName?: string }>;
  properties?: Array<{ name: string; type: string; default?: unknown }>;
  credentials?: Array<{ name: string; required?: boolean; displayName?: string }>;
  defaults?: { color?: string; name?: string };
}

interface INode {
  name: string;
  type: string;
  parameters: Record<string, unknown>;
  disabled?: boolean;
  position?: [number, number];
}

// ============================================================================
// INLINE ADAPTERS (reemplaza iconAdapter + portsAdapter)
// ============================================================================

interface AdaptedPorts {
  inputs: CanvasConnectionPort[];
  outputs: CanvasConnectionPort[];
}

function adaptPorts(description: INodeTypeDescription): AdaptedPorts {
  const parsePort = (arr: Array<string | { type: string; displayName?: string }>, fallback: CanvasConnectionPort[]): CanvasConnectionPort[] => {
    if (!arr || typeof arr === 'string') return fallback;
    return arr.map((item, index) => {
      const type = (typeof item === 'string' ? item : item.type) as NodeConnectionType;
      const label = typeof item === 'object' ? item.displayName : undefined;
      return { type, index, label };
    });
  };

  const defaultPort: CanvasConnectionPort[] = [{ type: 'main' as NodeConnectionType, index: 0 }];

  return {
    inputs: parsePort(description.inputs as any, defaultPort),
    outputs: parsePort(description.outputs as any, defaultPort),
  };
}

function adaptIcon(
  icon: string | undefined,
  _name: string,
  _iconColor?: string,
  _opts?: { size?: number; theme?: string }
): ReactNode {
  // Retorna null — el renderer se encarga del icono via nodeName
  return null;
}

function getIconColor(color?: string): string {
  return color || '#607D8B';
}

// ============================================================================
// TYPES - Compatible con N8nNodeData
// ============================================================================

export type ExecutionStatus =
  | 'canceled' | 'crashed' | 'error' | 'new'
  | 'running' | 'success' | 'unknown' | 'waiting';

export interface NodeRenderOptions {
  type: string;
  options?: { trigger?: boolean; configurable?: boolean; configuration?: boolean };
}

export interface CanvasNodeData {
  label: string;
  nodeName: string;
  icon?: ReactNode;
  description?: string;
  parameters?: Record<string, unknown>;
  disabled?: boolean;
  inputs?: CanvasConnectionPort[];
  outputs?: CanvasConnectionPort[];
  execution?: { status?: ExecutionStatus; running?: boolean };
  pinnedData?: { count: number; visible: boolean };
  issues?: { items: string[]; visible: boolean };
  render?: NodeRenderOptions;
  isConnecting?: boolean;
  isReadOnly?: boolean;
  onAddNode?: (handleId: string, nodeId: string) => void;
  typeVersion?: number;
  iconColor?: string;
  credentials?: Array<{ name: string; required: boolean; displayName?: string }>;
  documentationUrl?: string;
  categories?: string[];
  searchAlias?: string[];
  isAI?: boolean;
}

export interface DragNodeData {
  nodes: Array<{
    type: string; name: string; displayName: string; description?: string;
    icon?: string; trigger?: boolean; inputs?: CanvasConnectionPort[];
    outputs?: CanvasConnectionPort[]; category?: string;
  }>;
  connections: unknown[];
}

export interface NodeToCanvasOptions {
  onAddNode?: (handleId: string, nodeId: string) => void;
  isConnecting?: boolean;
  isReadOnly?: boolean;
  initialParameters?: Record<string, unknown>;
  theme?: 'light' | 'dark';
  iconSize?: number;
}

// ============================================================================
// HELPERS
// ============================================================================

function isTriggerNode(description: INodeTypeDescription | INodeTypeBaseDescription): boolean {
  return description.group?.includes('trigger') ?? false;
}

function isConfigurationNode(description: INodeTypeDescription): boolean {
  if (typeof description.inputs === 'string' || typeof description.outputs === 'string') return false;
  const hasNoMainInputs = !description.inputs.some(
    (i: any) => (typeof i === 'string' ? i : i.type) === 'main'
  );
  const hasNoMainOutputs = !description.outputs.some(
    (o: any) => (typeof o === 'string' ? o : o.type) === 'main'
  );
  return hasNoMainInputs && hasNoMainOutputs;
}

function isConfigurableNode(description: INodeTypeDescription): boolean {
  return (description.properties?.length ?? 0) > 0;
}

function hasAIPorts(ports: AdaptedPorts): boolean {
  return [...ports.inputs, ...ports.outputs].some(p => p.type !== 'main');
}

function extractCategories(description: INodeTypeDescription): string[] {
  const cats: string[] = [];
  if (description.codex?.categories) cats.push(...description.codex.categories);
  if (description.group) cats.push(...description.group);
  return [...new Set(cats)];
}

function extractSearchAlias(description: INodeTypeDescription): string[] {
  return description.codex?.alias ?? [];
}

function getCurrentVersion(description: INodeTypeDescription): number {
  return Array.isArray(description.version) ? Math.max(...description.version) : description.version;
}

// ============================================================================
// MAIN ADAPTER FUNCTIONS
// ============================================================================

export function adaptNodeToCanvas(
  description: INodeTypeDescription,
  options: NodeToCanvasOptions = {}
): CanvasNodeData {
  const {
    onAddNode, isConnecting = false, isReadOnly = false,
    initialParameters = {}, theme = 'light', iconSize = 16,
  } = options;

  const ports = adaptPorts(description);
  const icon = adaptIcon(description.icon, description.name, description.iconColor, { size: iconSize, theme });
  const isTrigger = isTriggerNode(description);
  const isConfig = isConfigurationNode(description);
  const isAI = hasAIPorts(ports);

  const render: NodeRenderOptions = {
    type: 'default',
    options: { trigger: isTrigger, configuration: isConfig, configurable: isConfigurableNode(description) },
  };

  const credentials = description.credentials?.map((cred: any) => ({
    name: cred.name, required: cred.required ?? false, displayName: cred.displayName,
  }));

  return {
    label: description.displayName, nodeName: description.name, icon,
    description: description.description, parameters: initialParameters, disabled: false,
    inputs: ports.inputs, outputs: ports.outputs,
    execution: { status: 'new', running: false },
    pinnedData: { count: 0, visible: false },
    issues: { items: [], visible: false },
    render, isConnecting, isReadOnly, onAddNode,
    typeVersion: getCurrentVersion(description),
    iconColor: getIconColor(description.iconColor),
    credentials, documentationUrl: description.documentationUrl,
    categories: extractCategories(description),
    searchAlias: extractSearchAlias(description), isAI,
  };
}

export function adaptNodeToDragData(
  description: INodeTypeDescription, category?: string
): DragNodeData {
  const ports = adaptPorts(description);
  return {
    nodes: [{
      type: description.name, name: description.name,
      displayName: description.displayName, description: description.description,
      icon: typeof description.icon === 'string' ? description.icon : undefined,
      trigger: isTriggerNode(description),
      inputs: ports.inputs, outputs: ports.outputs,
      category: category || extractCategories(description)[0],
    }],
    connections: [],
  };
}

export function adaptNodeInstanceToCanvas(
  node: INode, description: INodeTypeDescription, options: NodeToCanvasOptions = {}
): CanvasNodeData {
  const baseData = adaptNodeToCanvas(description, { ...options, initialParameters: node.parameters });
  return { ...baseData, label: node.name, disabled: node.disabled ?? false };
}

export function createMinimalNodeData(
  nodeName: string, displayName: string, options: Partial<CanvasNodeData> = {}
): CanvasNodeData {
  return {
    label: displayName, nodeName, description: '', parameters: {}, disabled: false,
    inputs: [{ type: 'main' as NodeConnectionType, index: 0 }],
    outputs: [{ type: 'main' as NodeConnectionType, index: 0 }],
    execution: { status: 'new', running: false },
    pinnedData: { count: 0, visible: false },
    issues: { items: [], visible: false },
    render: { type: 'default', options: {} },
    isConnecting: false, isReadOnly: false,
    ...options,
  };
}

export function adaptNodesToCanvas(
  descriptions: INodeTypeDescription[], options: NodeToCanvasOptions = {}
): CanvasNodeData[] {
  return descriptions.map(desc => adaptNodeToCanvas(desc, options));
}

export function adaptNodesToDragData(
  descriptions: INodeTypeDescription[], categoryFn?: (desc: INodeTypeDescription) => string
): DragNodeData[] {
  return descriptions.map(desc => adaptNodeToDragData(desc, categoryFn?.(desc)));
}
