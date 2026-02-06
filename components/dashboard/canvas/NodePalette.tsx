// components/dashboard/canvas/NodePalette.tsx
// 🔥 v6.1: TypeScript fixes - Type guards for node properties
// - Analiza resource + operation para generar acciones individuales
// - Analiza event options de triggers para generar eventos individuales
// - Agrupa acciones por resource (Customer Actions, Order Actions, etc.)
// - Al arrastrar/click, pre-configura el nodo con los parámetros

'use client';

import { 
  Search, 
  Zap, 
  ChevronRight, 
  ChevronLeft,
  ChevronDown,
  GripVertical, 
  Bot, 
  Workflow,
  Loader2,
  Inbox,
  RefreshCw,
  Play,
  Clock,
  Webhook,
  MousePointer,
  Settings,
} from 'lucide-react';
import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useUser } from "@clerk/nextjs";
import { createClient } from '@supabase/supabase-js';
import { NodeRegistry, type PaletteNode } from '@/lib/ai/tools/n8n';
import { DRAG_EVENT_DATA_KEY } from './constants';
import WorkflowPaletteItem, { 
  type WorkflowData, 
  getWorkflowDragData 
} from './WorkflowPaletteItem';
import styles from './NodePalette.module.css';

// 🔥 Importar desde módulo compartido (también usado por N8nNodeRenderer, CredentialSelector)
import { 
  SERVICE_ICON_MAP,
  SERVICE_KEYWORDS,
  extractServiceFromNodeName as extractServiceFromName,
  getServiceIconUrl,
  normalizeServiceName,
} from '@/lib/nodes/service-utils';

// ============================================================================
// TYPES
// ============================================================================

interface NodeData {
  name: string;
  displayName: string;
  description: string;
  icon?: React.ReactNode;
  category?: string;
  trigger?: boolean;
  isAI?: boolean;
  inputs?: any[];
  outputs?: any[];
  presetParams?: Record<string, any>;
}

interface NodePaletteProps {
  onAddNode: (nodeData: NodeData) => void;
  onAddWorkflow?: (workflowData: any) => void;
  darkMode: boolean;
}

type PaletteView = 
  | { type: 'main' }
  | { type: 'app-detail'; app: AppGroup };

interface ExtractedAction {
  id: string;
  displayName: string;
  description: string;
  resource?: string;
  operation?: string;
  event?: string;
  presetParams: Record<string, any>;
}

interface ActionGroup {
  resource: string;
  displayName: string;
  actions: ExtractedAction[];
}

interface AppGroup {
  name: string;
  displayName: string;
  icon: string | null;
  actionNodes: PaletteNode[];
  triggerNodes: PaletteNode[];
  extractedActions: ActionGroup[];
  extractedTriggers: ExtractedAction[];
  totalActions: number;
  totalTriggers: number;
}

// 🔥 Type para las opciones de propiedades de nodo
interface NodePropertyOption {
  name?: string;
  value: string;
  description?: string;
  action?: string;
}

const CONFIGURABLE_STATUSES = ['needs_configuration', 'incomplete', 'draft'];

const CORE_TRIGGER_NAMES = [
  'manualTrigger', 'n8n-nodes-base.manualTrigger',
  'scheduleTrigger', 'n8n-nodes-base.scheduleTrigger',
  'cronTrigger', 'n8n-nodes-base.cron',
  'webhook', 'n8n-nodes-base.webhook',
  'webhookTrigger', 'n8n-nodes-base.webhookTrigger',
  'executeWorkflowTrigger', 'n8n-nodes-base.executeWorkflowTrigger',
  'errorTrigger', 'n8n-nodes-base.errorTrigger',
  'startTrigger', 'formTrigger', 'n8n-nodes-base.formTrigger',
  'chatTrigger', 'n8n-nodes-base.chatTrigger',
];

// 🔥 Nodos de utilidades/transformación de datos
const HELPER_NODE_NAMES = [
  // Data Transformation
  'set', 'n8n-nodes-base.set',
  'code', 'n8n-nodes-base.code',
  'function', 'n8n-nodes-base.function',
  'functionItem', 'n8n-nodes-base.functionItem',
  
  // Flow Control
  'if', 'n8n-nodes-base.if',
  'switch', 'n8n-nodes-base.switch',
  'merge', 'n8n-nodes-base.merge',
  'splitInBatches', 'n8n-nodes-base.splitInBatches',
  'loop', 'n8n-nodes-base.splitInBatches',
  'wait', 'n8n-nodes-base.wait',
  'noOp', 'n8n-nodes-base.noOp',
  'executeWorkflow', 'n8n-nodes-base.executeWorkflow',
  'respondToWebhook', 'n8n-nodes-base.respondToWebhook',
  
  // Data Operations
  'filter', 'n8n-nodes-base.filter',
  'sort', 'n8n-nodes-base.sort',
  'limit', 'n8n-nodes-base.limit',
  'aggregate', 'n8n-nodes-base.aggregate',
  'removeDuplicates', 'n8n-nodes-base.removeDuplicates',
  'itemLists', 'n8n-nodes-base.itemLists',
  'summarize', 'n8n-nodes-base.summarize',
  'compareDatasets', 'n8n-nodes-base.compareDatasets',
  
  // Format Conversion
  'html', 'n8n-nodes-base.html',
  'markdown', 'n8n-nodes-base.markdown',
  'xml', 'n8n-nodes-base.xml',
  'convertToFile', 'n8n-nodes-base.convertToFile',
  'extractFromFile', 'n8n-nodes-base.extractFromFile',
  'spreadsheetFile', 'n8n-nodes-base.spreadsheetFile',
  'readPdf', 'n8n-nodes-base.readPdf',
  
  // Text/String
  'crypto', 'n8n-nodes-base.crypto',
  'dateTime', 'n8n-nodes-base.dateTime',
  
  // HTTP
  'httpRequest', 'n8n-nodes-base.httpRequest',
  
  // Debug
  'stickyNote', 'n8n-nodes-base.stickyNote',
  'debug', 'n8n-nodes-base.debug',
];

// ============================================================================
// 🔥 TYPE GUARDS
// ============================================================================

/**
 * Type guard para verificar si un objeto es una opción de propiedad válida con 'value'
 */
function isNodePropertyOption(item: unknown): item is NodePropertyOption {
  return (
    typeof item === 'object' &&
    item !== null &&
    'value' in item &&
    typeof (item as NodePropertyOption).value === 'string'
  );
}

/**
 * Extrae de forma segura el valor de una opción
 */
function getOptionValue(option: unknown): string | undefined {
  if (isNodePropertyOption(option)) {
    return option.value;
  }
  return undefined;
}

/**
 * Extrae de forma segura el nombre de una opción
 */
function getOptionName(option: unknown): string | undefined {
  if (isNodePropertyOption(option)) {
    return option.name;
  }
  return undefined;
}

/**
 * Extrae de forma segura la descripción de una opción
 */
function getOptionDescription(option: unknown): string | undefined {
  if (isNodePropertyOption(option)) {
    return option.description;
  }
  return undefined;
}

/**
 * Extrae de forma segura la acción de una opción
 */
function getOptionAction(option: unknown): string | undefined {
  if (isNodePropertyOption(option)) {
    return option.action;
  }
  return undefined;
}

// ============================================================================
// HELPERS
// ============================================================================

function getAppKeyFromNode(node: PaletteNode): string {
  const service = extractServiceFromName(node.name);
  if (service) return service;
  
  const baseName = node.name
    .replace(/Trigger$/, '')
    .replace(/Action$/, '')
    .replace(/Node$/, '')
    .toLowerCase();
  
  return baseName;
}

function isCoreTrigger(node: PaletteNode): boolean {
  return CORE_TRIGGER_NAMES.some(name => 
    node.name.toLowerCase().includes(name.toLowerCase()) ||
    name.toLowerCase().includes(node.name.toLowerCase())
  );
}

function isHelperNode(node: PaletteNode): boolean {
  return HELPER_NODE_NAMES.some(name => 
    node.name.toLowerCase() === name.toLowerCase() ||
    node.name.toLowerCase().includes(name.toLowerCase())
  );
}

function capitalizeFirst(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatEventName(event: string): string {
  const parts = event.split('.');
  if (parts.length === 2) {
    return `On ${parts[0]} ${parts[1]}`;
  }
  return `On ${event.replace(/[._-]/g, ' ')}`;
}

function formatActionName(resource: string, operation: string): string {
  const opMap: Record<string, string> = {
    'create': 'Create',
    'delete': 'Delete',
    'get': 'Get',
    'getAll': 'Get many',
    'update': 'Update',
    'upsert': 'Upsert',
    'search': 'Search',
    'send': 'Send',
    'upload': 'Upload',
    'download': 'Download',
    'move': 'Move',
    'copy': 'Copy',
    'list': 'List',
    'append': 'Append',
    'clear': 'Clear',
    'lookup': 'Lookup',
  };

  const verb = opMap[operation] || capitalizeFirst(operation);
  const article = operation === 'getAll' ? '' : (['a', 'e', 'i', 'o', 'u'].includes(resource[0].toLowerCase()) ? 'an ' : 'a ');
  const noun = operation === 'getAll' ? `${resource}s` : resource;
  
  return `${verb} ${article}${noun}`;
}

// ============================================================================
// 🔥 EXTRACT ACTIONS FROM NODE PROPERTIES (FIXED)
// ============================================================================

// Nombres de propiedades que típicamente contienen eventos de trigger
const TRIGGER_EVENT_PROP_NAMES = [
  'event', 'events', 'trigger', 'triggerOn', 'firesOn', 
  'listenFor', 'action', 'webhookEvents', 'triggerEvent'
];

// Nombres de propiedades que típicamente contienen el modo/tipo de trigger
const TRIGGER_MODE_PROP_NAMES = [
  'triggerMode', 'mode', 'type', 'listenFor'
];

// Nombres de propiedades que típicamente contienen operaciones
const OPERATION_PROP_NAMES = [
  'operation', 'action', 'method'
];

function extractActionsFromNode(node: PaletteNode): ActionGroup[] {
  const fullNode = NodeRegistry.getByName(node.name);
  if (!fullNode?.properties) return [];

  const properties = fullNode.properties;
  const actionGroups: ActionGroup[] = [];
  
  // Buscar propiedad de resource
  const resourceProp = properties.find((p: any) => p.name === 'resource' && p.type === 'options');
  
  if (!resourceProp?.options) {
    // Sin resource - buscar operation directa
    const operationProp = properties.find((p: any) => 
      OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options'
    );
    
    if (operationProp?.options) {
      const actions: ExtractedAction[] = [];
      
      for (const op of operationProp.options) {
        const opValue = getOptionValue(op);
        if (!opValue) continue;
        
        actions.push({
          id: `${node.name}__${opValue}`,
          displayName: getOptionAction(op) || getOptionName(op) || capitalizeFirst(opValue),
          description: getOptionDescription(op) || '',
          operation: opValue,
          presetParams: { [operationProp.name]: opValue },
        });
      }
      
      if (actions.length > 0) {
        actionGroups.push({
          resource: 'general',
          displayName: 'Actions',
          actions,
        });
      }
    }
    return actionGroups;
  }

  // Con resource - buscar operations por cada resource
  for (const resourceOption of resourceProp.options) {
    const resourceValue = getOptionValue(resourceOption);
    if (!resourceValue) continue;
    
    const resourceName = getOptionName(resourceOption) || capitalizeFirst(resourceValue);

    // Buscar operation que corresponda a este resource
    const operationProp = properties.find((p: any) => 
      OPERATION_PROP_NAMES.includes(p.name) && 
      p.type === 'options' &&
      p.displayOptions?.show?.resource?.includes(resourceValue)
    );

    if (!operationProp?.options) continue;

    const actions: ExtractedAction[] = [];
    
    for (const op of operationProp.options) {
      const opValue = getOptionValue(op);
      if (!opValue) continue;
      
      actions.push({
        id: `${node.name}__${resourceValue}__${opValue}`,
        displayName: getOptionAction(op) || formatActionName(resourceValue, opValue),
        description: getOptionDescription(op) || '',
        resource: resourceValue,
        operation: opValue,
        presetParams: {
          resource: resourceValue,
          [operationProp.name]: opValue,
        },
      });
    }

    if (actions.length > 0) {
      actionGroups.push({
        resource: resourceValue,
        displayName: `${resourceName} Actions`,
        actions,
      });
    }
  }

  return actionGroups;
}

function extractTriggersFromNode(node: PaletteNode): ExtractedAction[] {
  const fullNode = NodeRegistry.getByName(node.name);
  if (!fullNode?.properties) {
    return [{
      id: `${node.name}__trigger`,
      displayName: node.displayName,
      description: node.description,
      presetParams: {},
    }];
  }

  const properties = fullNode.properties;
  const extractedTriggers: ExtractedAction[] = [];
  
  // 🔥 Estrategia 1: Buscar propiedad de modo (triggerMode, mode, etc.)
  const modeProp = properties.find((p: any) => 
    TRIGGER_MODE_PROP_NAMES.includes(p.name) && p.type === 'options'
  );
  
  // 🔥 Estrategia 2: Buscar propiedad de evento (event, firesOn, etc.) - type: options
  const eventProp = properties.find((p: any) => 
    TRIGGER_EVENT_PROP_NAMES.includes(p.name) && p.type === 'options'
  );

  // 🔥 Estrategia 3: Buscar propiedad multiOptions (e.g. Box events)
  const multiEventProp = properties.find((p: any) =>
    TRIGGER_EVENT_PROP_NAMES.includes(p.name) && p.type === 'multiOptions'
  );

  // 🔥 Estrategia 4: Buscar fixedCollection con eventos anidados (e.g. HubSpot eventsUi)
  // En HubSpot, la estructura es: eventsUi (fixedCollection) → eventValues → name (options)
  // El campo anidado puede llamarse 'name', 'event', etc., así que buscamos cualquier
  // campo type:'options' con opciones dentro del fixedCollection
  const fixedCollectionProp = properties.find((p: any) =>
    p.type === 'fixedCollection' &&
    p.options?.length > 0 &&
    p.options.some((opt: any) =>
      opt.values?.some((v: any) =>
        v.type === 'options' && v.options?.length > 0
      )
    )
  );

  // Caso 1: Hay modeProp con sub-eventos (ej: PostgresTrigger)
  if (modeProp?.options) {
    for (const modeOption of modeProp.options) {
      const modeValue = getOptionValue(modeOption);
      if (!modeValue) continue;
      
      const modeName = getOptionName(modeOption) || capitalizeFirst(modeValue);
      const modeDescription = getOptionDescription(modeOption) || '';
      
      // Buscar eventos específicos para este modo
      const modeEventProp = properties.find((p: any) =>
        TRIGGER_EVENT_PROP_NAMES.includes(p.name) &&
        p.type === 'options' &&
        p.displayOptions?.show?.[modeProp.name]?.includes(modeValue)
      );
      
      if (modeEventProp?.options) {
        for (const ev of modeEventProp.options) {
          const evValue = getOptionValue(ev);
          if (!evValue) continue;
          
          extractedTriggers.push({
            id: `${node.name}__${modeValue}__${evValue}`,
            displayName: `${modeName}: ${getOptionName(ev) || capitalizeFirst(evValue)}`,
            description: getOptionDescription(ev) || modeDescription,
            event: evValue,
            presetParams: {
              [modeProp.name]: modeValue,
              [modeEventProp.name]: evValue,
            },
          });
        }
      } else {
        extractedTriggers.push({
          id: `${node.name}__${modeValue}`,
          displayName: modeName,
          description: modeDescription,
          event: modeValue,
          presetParams: { [modeProp.name]: modeValue },
        });
      }
    }
  }
  // Caso 2: Solo eventProp (type: options) sin modeProp
  else if (eventProp?.options) {
    for (const ev of eventProp.options) {
      const evValue = getOptionValue(ev);
      if (!evValue) continue;
      
      extractedTriggers.push({
        id: `${node.name}__${evValue}`,
        displayName: formatEventName(getOptionName(ev) || evValue),
        description: getOptionDescription(ev) || '',
        event: evValue,
        presetParams: { [eventProp.name]: evValue },
      });
    }
  }
  // 🔥 Caso 3: multiOptions (e.g. Box Trigger - events: multiOptions)
  else if (multiEventProp?.options) {
    for (const ev of multiEventProp.options) {
      const evValue = getOptionValue(ev);
      if (!evValue) continue;

      extractedTriggers.push({
        id: `${node.name}__${evValue}`,
        displayName: getOptionName(ev) || formatEventName(evValue),
        description: getOptionDescription(ev) || '',
        event: evValue,
        // Para multiOptions, el preset es un array con un solo valor seleccionado
        presetParams: { [multiEventProp.name]: [evValue] },
      });
    }
  }
  // 🔥 Caso 4: fixedCollection con eventos anidados (e.g. HubSpot eventsUi)
  else if (fixedCollectionProp) {
     for (const collectionOption of (fixedCollectionProp.options ?? [])) {
      const collectionOpt = collectionOption as any;
      if (!collectionOpt.values) continue;

      // Buscar el campo de opciones dentro de los values (puede llamarse 'name', 'event', etc.)
      const nestedEventField = collectionOpt.values.find((v: any) =>
        v.type === 'options' && v.options?.length > 0
      );

      if (!nestedEventField?.options) continue;

      for (const ev of nestedEventField.options) {
        const evValue = getOptionValue(ev);
        if (!evValue) continue;

        extractedTriggers.push({
          id: `${node.name}__${evValue}`,
          displayName: getOptionName(ev) || formatEventName(evValue),
          description: getOptionDescription(ev) || '',
          event: evValue,
          // Para fixedCollection, preset usa la estructura anidada
          presetParams: {
            [fixedCollectionProp.name]: {
              [collectionOpt.name || 'eventValues']: [
                { [nestedEventField.name]: evValue },
              ],
            },
          },
        });
      }
    }
  }
  
  // Si no encontramos nada, devolver trigger genérico
  if (extractedTriggers.length === 0) {
    return [{
      id: `${node.name}__trigger`,
      displayName: node.displayName,
      description: node.description,
      presetParams: {},
    }];
  }

  return extractedTriggers;
}

// ============================================================================
// NODE DATA CONVERSION
// ============================================================================

function paletteNodeToNodeData(node: PaletteNode, presetParams?: Record<string, any>): NodeData {
  const fullDescription = NodeRegistry.getByName(node.name);
  const canvasData = fullDescription 
    ? NodeRegistry.getCanvasNode(node.name)
    : null;

  return {
    name: node.name,
    displayName: node.displayName,
    description: node.description,
    icon: node.icon,
    category: (node as any).group || undefined,// 🔥 FIX: usar 'group' en lugar de 'category'
    trigger: node.isTrigger,
    isAI: node.isAI,
    inputs: canvasData?.inputs || [],
    outputs: canvasData?.outputs || [],
    presetParams,
  };
}

function getNodeDragData(nodeData: NodeData) {
  return {
    type: 'node',
    nodes: [{
      type: nodeData.name,
      name: nodeData.displayName,
      displayName: nodeData.displayName,
      description: nodeData.description,
      icon: nodeData.icon ? String(nodeData.icon) : undefined,
      trigger: nodeData.trigger,
      isAI: nodeData.isAI,
      inputs: nodeData.inputs,
      outputs: nodeData.outputs,
      category: nodeData.category,
      parameters: nodeData.presetParams || {},
    }],
    connections: [],
  };
}

// ============================================================================
// SERVICE ICON COMPONENT
// ============================================================================

interface ServiceIconProps {
  nodeName: string;
  fallbackIcon?: React.ReactNode;
  size?: number;
  className?: string;
}

function ServiceIcon({ nodeName, fallbackIcon, size = 24, className }: ServiceIconProps) {
  const [imgError, setImgError] = useState(false);
  const iconUrl = useMemo(() => getServiceIconUrl(nodeName), [nodeName]);

  if (iconUrl && !imgError) {
    return (
      <img 
        src={iconUrl}
        alt={nodeName}
        width={size}
        height={size}
        className={className}
        onError={() => setImgError(true)}
        style={{ objectFit: 'contain' }}
      />
    );
  }

  if (fallbackIcon) return <>{fallbackIcon}</>;

  const initial = nodeName.charAt(0).toUpperCase();
  return (
    <span className={styles.initialIcon} style={{ width: size, height: size, fontSize: size * 0.5 }}>
      {initial}
    </span>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function NodePalette({ onAddNode, onAddWorkflow, darkMode }: NodePaletteProps) {
  const { user } = useUser();
  
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'nodes' | 'workflows'>('nodes');
  const [currentView, setCurrentView] = useState<PaletteView>({ type: 'main' });
  const [draggingItem, setDraggingItem] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set(['actions', 'triggers']));
  
  const [workflows, setWorkflows] = useState<WorkflowData[]>([]);
  const [workflowsLoading, setWorkflowsLoading] = useState(false);
  const [workflowsError, setWorkflowsError] = useState<string | null>(null);
  
  const dragGhostRef = useRef<HTMLDivElement>(null);
  
  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);
  
  // ========== Node Data Processing ==========
  const paletteGroups = useMemo(() => NodeRegistry.getGroupedForPalette(), []);
  const stats = useMemo(() => NodeRegistry.getStats(), []);
  
  const allNodes = useMemo(() => paletteGroups.flatMap(g => g.nodes), [paletteGroups]);

  const { coreTriggers, helperNodes, appGroups } = useMemo(() => {
    const triggers: PaletteNode[] = [];
    const helpers: PaletteNode[] = [];
    const appMap = new Map<string, AppGroup>();

    allNodes.forEach(node => {
      // 1. Core Triggers
      if (node.isTrigger && isCoreTrigger(node)) {
        triggers.push(node);
        return;
      }
      
      // 2. Helper/Utility Nodes (Set, Code, IF, etc.)
      if (!node.isTrigger && isHelperNode(node)) {
        helpers.push(node);
        return;
      }

      // 3. App-specific nodes
      const appKey = getAppKeyFromNode(node);
      
      if (!appMap.has(appKey)) {
        appMap.set(appKey, {
          name: appKey,
          displayName: node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, ''),
          icon: getServiceIconUrl(node.name),
          actionNodes: [],
          triggerNodes: [],
          extractedActions: [],
          extractedTriggers: [],
          totalActions: 0,
          totalTriggers: 0,
        });
      }

      const group = appMap.get(appKey)!;
      
      const cleanName = node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, '');
      if (cleanName.length > 2 && cleanName.length < group.displayName.length) {
        group.displayName = cleanName;
      }

      if (node.isTrigger) {
        group.triggerNodes.push(node);
        const extractedTriggers = extractTriggersFromNode(node);
        group.extractedTriggers.push(...extractedTriggers);
        group.totalTriggers = group.extractedTriggers.length;
      } else {
        group.actionNodes.push(node);
        const extractedActions = extractActionsFromNode(node);
        group.extractedActions.push(...extractedActions);
        group.totalActions = group.extractedActions.reduce((sum, g) => sum + g.actions.length, 0);
      }
    });

    const sortedApps = Array.from(appMap.values())
      .filter(app => app.totalActions > 0 || app.totalTriggers > 0)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { coreTriggers: triggers, helperNodes: helpers, appGroups: sortedApps };
  }, [allNodes]);

  // Filters
  const filteredCoreTriggers = useMemo(() => {
    if (!searchTerm.trim()) return coreTriggers;
    const query = searchTerm.toLowerCase().trim();
    return coreTriggers.filter(node =>
      node.displayName.toLowerCase().includes(query) ||
      node.description.toLowerCase().includes(query)
    );
  }, [coreTriggers, searchTerm]);

  const filteredHelperNodes = useMemo(() => {
    if (!searchTerm.trim()) return helperNodes;
    const query = searchTerm.toLowerCase().trim();
    return helperNodes.filter(node =>
      node.displayName.toLowerCase().includes(query) ||
      node.description.toLowerCase().includes(query)
    );
  }, [helperNodes, searchTerm]);

  const filteredAppGroups = useMemo(() => {
    if (!searchTerm.trim()) return appGroups;
    const query = searchTerm.toLowerCase().trim();
    return appGroups.filter(app =>
      app.displayName.toLowerCase().includes(query) ||
      app.name.toLowerCase().includes(query)
    );
  }, [appGroups, searchTerm]);

  const filteredAppContent = useMemo(() => {
    if (currentView.type !== 'app-detail') return { actions: [], triggers: [] };
    
    const { app } = currentView;
    
    if (!searchTerm.trim()) {
      return { actions: app.extractedActions, triggers: app.extractedTriggers };
    }

    const query = searchTerm.toLowerCase().trim();
    
    const filteredActions = app.extractedActions
      .map(group => ({
        ...group,
        actions: group.actions.filter(a => 
          a.displayName.toLowerCase().includes(query) ||
          a.description.toLowerCase().includes(query)
        ),
      }))
      .filter(group => group.actions.length > 0);

    const filteredTriggers = app.extractedTriggers.filter(t =>
      t.displayName.toLowerCase().includes(query) ||
      t.description.toLowerCase().includes(query)
    );

    return { actions: filteredActions, triggers: filteredTriggers };
  }, [currentView, searchTerm]);

  const filteredWorkflows = useMemo(() => {
    if (!searchTerm.trim()) return workflows;
    const query = searchTerm.toLowerCase().trim();
    return workflows.filter(wf => {
      const title = wf.title || wf.name || '';
      const description = wf.description || wf.reasoning || '';
      return title.toLowerCase().includes(query) || description.toLowerCase().includes(query);
    });
  }, [workflows, searchTerm]);

  // ========== Fetch Workflows ==========
  const fetchWorkflows = useCallback(async () => {
    if (!user) return;
    
    try {
      setWorkflowsLoading(true);
      setWorkflowsError(null);
      
      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .in('status', CONFIGURABLE_STATUSES)
        .order('strategic_priority', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) throw error;
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("Error fetching workflows", err);
      setWorkflowsError("Error loading workflows");
    } finally {
      setWorkflowsLoading(false);
    }
  }, [user, supabase]);

  useEffect(() => {
    if (activeTab === 'workflows' && workflows.length === 0 && !workflowsLoading) {
      fetchWorkflows();
    }
  }, [activeTab, workflows.length, workflowsLoading, fetchWorkflows]);

  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`palette-workflows-${user.id}`)
      .on('postgres_changes', 
        { event: '*', schema: 'public', table: 'proposed_workflows', filter: `user_id=eq.${user.id}` }, 
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newWf = payload.new as WorkflowData;
            if (CONFIGURABLE_STATUSES.includes(newWf.status || '')) {
              setWorkflows(prev => [newWf, ...prev]);
            }
          } else if (payload.eventType === 'UPDATE') {
            const updatedWf = payload.new as WorkflowData;
            if (!CONFIGURABLE_STATUSES.includes(updatedWf.status || '')) {
              setWorkflows(prev => prev.filter(w => w.id !== updatedWf.id));
            } else {
              setWorkflows(prev => prev.map(w => w.id === updatedWf.id ? updatedWf : w));
            }
          } else if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) setWorkflows(prev => prev.filter(w => w.id !== deletedId));
          }
        }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user, supabase]);

  // ========== Handlers ==========

  const toggleSection = useCallback((section: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  }, []);

  const handleActionDragStart = useCallback((
    event: React.DragEvent, 
    action: ExtractedAction,
    sourceNode: PaletteNode
  ) => {
    console.log('🎯 Action drag start:', action.displayName, action.presetParams);
    
    const nodeData = paletteNodeToNodeData(sourceNode, action.presetParams);
    nodeData.displayName = action.displayName;
    const dragData = getNodeDragData(nodeData);
    
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      if (ghostLabel) ghostLabel.textContent = action.displayName;
      dragGhostRef.current.style.display = 'flex';
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => {
        if (dragGhostRef.current) dragGhostRef.current.style.display = 'none';
      });
    }
    
    setDraggingItem(action.id);
  }, []);

  const handleNodeDragStart = useCallback((event: React.DragEvent, node: PaletteNode) => {
    const nodeData = paletteNodeToNodeData(node);
    const dragData = getNodeDragData(nodeData);
    
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      if (ghostLabel) ghostLabel.textContent = node.displayName;
      dragGhostRef.current.style.display = 'flex';
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => {
        if (dragGhostRef.current) dragGhostRef.current.style.display = 'none';
      });
    }
    
    setDraggingItem(node.name);
  }, []);

  const handleWorkflowDragStart = useCallback((event: React.DragEvent, workflow: WorkflowData) => {
    const dragData = getWorkflowDragData(workflow);
    
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      if (ghostLabel) ghostLabel.textContent = workflow.title || workflow.name || 'Workflow';
      dragGhostRef.current.style.display = 'flex';
      dragGhostRef.current.classList.add(styles.workflowGhost);
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => {
        if (dragGhostRef.current) {
          dragGhostRef.current.style.display = 'none';
          dragGhostRef.current.classList.remove(styles.workflowGhost);
        }
      });
    }
    
    setDraggingItem(workflow.id);
  }, []);

  const handleDragEnd = useCallback(() => setDraggingItem(null), []);

  const handleActionClick = useCallback((action: ExtractedAction, sourceNode: PaletteNode) => {
    const nodeData = paletteNodeToNodeData(sourceNode, action.presetParams);
    nodeData.displayName = action.displayName;
    onAddNode(nodeData);
  }, [onAddNode]);

  const handleNodeClick = useCallback((node: PaletteNode) => {
    const nodeData = paletteNodeToNodeData(node);
    onAddNode(nodeData);
  }, [onAddNode]);

  const handleAppClick = useCallback((app: AppGroup) => {
    setSearchTerm('');
    setCurrentView({ type: 'app-detail', app });
  }, []);

  const handleBackClick = useCallback(() => {
    setSearchTerm('');
    setCurrentView({ type: 'main' });
  }, []);

  const handleWorkflowClick = useCallback((workflow: WorkflowData) => {
    if (onAddWorkflow) {
      const dragData = getWorkflowDragData(workflow);
      onAddWorkflow(dragData);
    }
  }, [onAddWorkflow]);

  // ========== Render Helpers ==========

  const renderTriggerIcon = (node: PaletteNode) => {
    const name = node.name.toLowerCase();
    if (name.includes('webhook')) return <Webhook size={18} />;
    if (name.includes('schedule') || name.includes('cron')) return <Clock size={18} />;
    if (name.includes('manual')) return <MousePointer size={18} />;
    return <Play size={18} />;
  };

  // ========== Render ==========
  
  return (
    <div className={`${styles.palette} ${darkMode ? styles.dark : ''}`}>
      
      {/* Header */}
      {currentView.type === 'main' ? (
        <div className={styles.header}>
          <h3 className={styles.title}>{activeTab === 'nodes' ? 'Nodes' : 'Workflows'}</h3>
          <span className={styles.badge}>{activeTab === 'nodes' ? stats.total : workflows.length}</span>
        </div>
      ) : (
        <div className={styles.detailHeader}>
          <button className={styles.backButton} onClick={handleBackClick}>
            <ChevronLeft size={18} />
          </button>
          <ServiceIcon nodeName={currentView.app.name} size={24} />
          <h3 className={styles.detailTitle}>{currentView.app.displayName}</h3>
        </div>
      )}

      {/* Tabs */}
      {currentView.type === 'main' && (
        <div className={styles.tabsContainer}>
          <button
            className={`${styles.tab} ${activeTab === 'nodes' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('nodes')}
          >
            <Zap size={14} />
            <span>Nodes</span>
          </button>
          <button
            className={`${styles.tab} ${activeTab === 'workflows' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('workflows')}
          >
            <Workflow size={14} />
            <span>Workflows</span>
            {workflows.length > 0 && <span className={styles.tabBadge}>{workflows.length}</span>}
          </button>
        </div>
      )}

      {/* Search */}
      <div className={styles.searchWrapper}>
        <Search size={16} className={styles.searchIcon} />
        <input
          type="text"
          placeholder={
            currentView.type === 'app-detail'
              ? `Search ${currentView.app.displayName} Actions...`
              : activeTab === 'nodes' ? "Search nodes..." : "Search workflows..."
          }
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className={styles.searchInput}
        />
      </div>

      {/* Content */}
      {activeTab === 'nodes' ? (
        currentView.type === 'main' ? (
          /* MAIN VIEW */
          <div className={styles.nodeList}>
            {/* Core Triggers */}
            {filteredCoreTriggers.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <Zap size={14} className={styles.sectionIcon} />
                  <span>Core Triggers</span>
                  <span className={styles.sectionCount}>{filteredCoreTriggers.length}</span>
                </div>
                <div className={styles.sectionContent}>
                  {filteredCoreTriggers.map((node) => (
                    <div
                      key={node.name}
                      draggable
                      onDragStart={(e) => handleNodeDragStart(e, node)}
                      onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)}
                      className={`${styles.nodeItem} ${draggingItem === node.name ? styles.dragging : ''}`}
                    >
                      <div className={styles.dragHandle}><GripVertical size={12} /></div>
                      <div className={styles.nodeItemIcon}>{renderTriggerIcon(node)}</div>
                      <div className={styles.nodeItemContent}>
                        <div className={styles.nodeItemName}>{node.displayName}</div>
                        <div className={styles.nodeItemDescription}>{node.description}</div>
                      </div>
                      <span className={styles.triggerBadge}><Zap size={10} /></span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Apps List */}
            <div className={styles.section}>
              <div className={styles.sectionHeader}>
                <Settings size={14} className={styles.sectionIcon} />
                <span>Action in an app</span>
                <span className={styles.sectionCount}>{filteredAppGroups.length}</span>
              </div>
              <div className={styles.appList}>
                {filteredAppGroups.map((app) => (
                  <div key={app.name} className={styles.appItem} onClick={() => handleAppClick(app)}>
                    <div className={styles.appItemIcon}>
                      <ServiceIcon nodeName={app.name} size={22} />
                    </div>
                    <div className={styles.appItemName}>{app.displayName}</div>
                    <ChevronRight size={16} className={styles.appItemArrow} />
                  </div>
                ))}
              </div>
            </div>

            {/* 🔥 Helper/Utility Nodes */}
            {filteredHelperNodes.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <Settings size={14} className={styles.sectionIcon} />
                  <span>Data &amp; Flow</span>
                  <span className={styles.sectionCount}>{filteredHelperNodes.length}</span>
                </div>
                <div className={styles.sectionContent}>
                  {filteredHelperNodes.map((node) => (
                    <div
                      key={node.name}
                      draggable
                      onDragStart={(e) => handleNodeDragStart(e, node)}
                      onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)}
                      className={`${styles.nodeItem} ${draggingItem === node.name ? styles.dragging : ''}`}
                    >
                      <div className={styles.dragHandle}><GripVertical size={12} /></div>
                      <div className={styles.nodeItemIcon}>
                        <ServiceIcon nodeName={node.name} size={18} fallbackIcon={<Settings size={18} />} />
                      </div>
                      <div className={styles.nodeItemContent}>
                        <div className={styles.nodeItemName}>{node.displayName}</div>
                        <div className={styles.nodeItemDescription}>{node.description}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {filteredCoreTriggers.length === 0 && filteredAppGroups.length === 0 && filteredHelperNodes.length === 0 && (
              <div className={styles.emptyState}>
                <Zap size={32} />
                <p>No nodes found</p>
                <span className={styles.emptyHint}>Try a different search term</span>
              </div>
            )}
          </div>
        ) : (
          /* APP DETAIL VIEW */
          <div className={styles.nodeList}>
            {/* Actions Section */}
            {filteredAppContent.actions.length > 0 && (
              <div className={styles.collapsibleSection}>
                <button className={styles.collapsibleHeader} onClick={() => toggleSection('actions')}>
                  <ChevronDown 
                    size={16} 
                    className={`${styles.collapseIcon} ${expandedSections.has('actions') ? styles.expanded : ''}`}
                  />
                  <span>Actions ({currentView.app.totalActions})</span>
                  <Zap size={12} className={styles.headerBadgeIcon} />
                </button>
                
                {expandedSections.has('actions') && (
                  <div className={styles.collapsibleContent}>
                    {filteredAppContent.actions.map((group) => (
                      <div key={group.resource} className={styles.actionGroup}>
                        <div className={styles.actionGroupHeader}>
                          {group.displayName.toUpperCase()}
                        </div>
                        {group.actions.map((action) => (
                          <div
                            key={action.id}
                            draggable
                            onDragStart={(e) => handleActionDragStart(e, action, currentView.app.actionNodes[0])}
                            onDragEnd={handleDragEnd}
                            onClick={() => handleActionClick(action, currentView.app.actionNodes[0])}
                            className={`${styles.actionItem} ${draggingItem === action.id ? styles.dragging : ''}`}
                          >
                            <div className={styles.actionItemIcon}>
                              <ServiceIcon nodeName={currentView.app.name} size={16} />
                            </div>
                            <span className={styles.actionItemName}>{action.displayName}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Triggers Section */}
            {filteredAppContent.triggers.length > 0 && (
              <div className={styles.collapsibleSection}>
                <button className={styles.collapsibleHeader} onClick={() => toggleSection('triggers')}>
                  <ChevronDown 
                    size={16} 
                    className={`${styles.collapseIcon} ${expandedSections.has('triggers') ? styles.expanded : ''}`}
                  />
                  <span>Triggers ({filteredAppContent.triggers.length})</span>
                  <Zap size={12} className={styles.headerBadgeIcon} />
                </button>
                
                {expandedSections.has('triggers') && (
                  <div className={styles.collapsibleContent}>
                    {filteredAppContent.triggers.map((trigger) => (
                      <div
                        key={trigger.id}
                        draggable
                        onDragStart={(e) => handleActionDragStart(e, trigger, currentView.app.triggerNodes[0])}
                        onDragEnd={handleDragEnd}
                        onClick={() => handleActionClick(trigger, currentView.app.triggerNodes[0])}
                        className={`${styles.actionItem} ${styles.triggerItem} ${draggingItem === trigger.id ? styles.dragging : ''}`}
                      >
                        <div className={styles.actionItemIcon}>
                          <ServiceIcon nodeName={currentView.app.name} size={16} />
                        </div>
                        <span className={styles.actionItemName}>{trigger.displayName}</span>
                        <Zap size={10} className={styles.triggerIndicator} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {filteredAppContent.actions.length === 0 && filteredAppContent.triggers.length === 0 && (
              <div className={styles.emptyState}>
                <Search size={32} />
                <p>No actions found</p>
                <span className={styles.emptyHint}>Try a different search term</span>
              </div>
            )}
          </div>
        )
      ) : (
        /* WORKFLOWS TAB */
        <div className={styles.workflowList}>
          <div className={styles.workflowActions}>
            <button className={styles.refreshBtn} onClick={fetchWorkflows} disabled={workflowsLoading}>
              <RefreshCw size={14} className={workflowsLoading ? styles.spinning : ''} />
              <span>Refresh</span>
            </button>
          </div>

          {workflowsLoading && workflows.length === 0 && (
            <div className={styles.loadingState}>
              <Loader2 size={24} className={styles.spinner} />
              <span>Loading workflows...</span>
            </div>
          )}

          {workflowsError && (
            <div className={styles.errorState}>
              <span>⚠️ {workflowsError}</span>
              <button onClick={fetchWorkflows}>Retry</button>
            </div>
          )}

          {!workflowsLoading && !workflowsError && filteredWorkflows.length > 0 && (
            <div className={styles.workflowItems}>
              {filteredWorkflows.map((workflow) => (
                <WorkflowPaletteItem
                  key={workflow.id}
                  workflow={workflow}
                  isDragging={draggingItem === workflow.id}
                  onDragStart={handleWorkflowDragStart}
                  onDragEnd={handleDragEnd}
                  onClick={handleWorkflowClick}
                />
              ))}
            </div>
          )}

          {!workflowsLoading && !workflowsError && filteredWorkflows.length === 0 && (
            <div className={styles.emptyState}>
              <Inbox size={32} />
              <p>{workflows.length > 0 ? 'No workflows match your search' : 'No workflows to configure'}</p>
              <span className={styles.emptyHint}>
                {workflows.length > 0 ? 'Try a different search term' : 'AI-generated workflows will appear here.'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Drag Ghost */}
      <div ref={dragGhostRef} className={styles.dragGhost} style={{ display: 'none' }}>
        <div className="ghost-icon"><Zap size={20} /></div>
        <span className="ghost-label">Node</span>
      </div>
    </div>
  );
}