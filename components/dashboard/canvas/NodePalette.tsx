// components/dashboard/canvas/NodePalette.tsx
// v7.0: In-Suite organism nodes integrated into palette
// - 8 in-suite nodes shown in dedicated "Canvas Organism" section
// - Twin I/O, Flow Control, Storage, Output sub-groups
// - Draggable + clickable like all other nodes

'use client';

import {
  Search, Zap, ChevronRight, ChevronLeft, ChevronDown,
  Play, Clock, Webhook, MousePointer, Settings,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { renderInSuiteIcon } from '@/lib/nodes/insuite/icons';
import { useState, useMemo, useCallback, useEffect } from 'react';
import { NodeRegistry, type PaletteNode } from '@/lib/canvas';
import styles from './NodePalette.module.css';

import {
  extractServiceFromNodeName as extractServiceFromName,
  getServiceIconUrl,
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
  // Fase 9.1.1.3 — pinning de versión para action-type drops. Top-level
  // (no en presetParams) porque vive en data.actionTypeVersionId del nodo,
  // no en data.parameters.* (input runtime del executor).
  actionTypeVersionId?: string;
  // Fase 9.1.3.1 — version number para el VersionBadge en el nodo del
  // workflow builder. Cosmetic metadata; el id es el safety pinning.
  actionTypeVersionNumber?: number;
}

interface NodePaletteProps {
  onAddNode: (nodeData: NodeData) => void;
  /** Adds a manual trigger + an app action node connected to it */
  onAddTriggerWithApp?: (triggerNode: NodeData, appNode: NodeData) => void;
  onAddWorkflow?: (workflowData: any) => void; // kept for API compat
  darkMode: boolean;
  /** When true, canvas is empty — only show triggers */
  isEmpty?: boolean;
}

type CategoryId = 'triggers' | 'insuite' | 'apps' | 'core' | 'actiontypes';

interface ActionTypeItem {
  id: string;
  name: string;
  description: string;
  kind: string;
  operation: string;
  icon: string;
  color: string;
  target_object_type_id: string | null;
  config: Record<string, any>;
  metadata: Record<string, any>;
  target_object_type?: { id: string; name: string; icon: string; color: string } | null;
  // Fase 9.1.1.3 — version pinning. El API ya los devuelve via select('*').
  // Se usan al hacer drop para pinear el nodo a la versión vigente al
  // momento del drop, evitando mutación silenciosa cuando se edite el
  // action_type aguas arriba. `current_version_number` queda disponible
  // para badges UI ("v3 · pinned") en 9.1.3.
  current_version_id?: string | null;
  current_version_number?: number;
}

type PaletteView =
  | { type: 'main' }
  | { type: 'category'; category: CategoryId }
  | { type: 'app-detail'; app: AppGroup; fromAppTriggers?: boolean }
  | { type: 'insuite-detail'; app: AppGroup }
  | { type: 'app-triggers' };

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

interface NodePropertyOption {
  name?: string;
  value: string;
  description?: string;
  action?: string;
}

const CORE_TRIGGER_NAMES = [
  'manualTrigger', 'n8n-nodes-base.manualTrigger',
  'scheduleTrigger', 'n8n-nodes-base.scheduleTrigger',
  'webhook', 'n8n-nodes-base.webhook',
  'webhookTrigger', 'n8n-nodes-base.webhookTrigger',
  'executeWorkflowTrigger', 'n8n-nodes-base.executeWorkflowTrigger',
  'errorTrigger', 'n8n-nodes-base.errorTrigger',
  'startTrigger', 'formTrigger', 'n8n-nodes-base.formTrigger',
  'chatTrigger', 'n8n-nodes-base.chatTrigger',
];

const HELPER_NODE_NAMES = [
  'set', 'n8n-nodes-base.set', 'code', 'n8n-nodes-base.code',
  'function', 'n8n-nodes-base.function', 'functionItem', 'n8n-nodes-base.functionItem',
  'if', 'n8n-nodes-base.if', 'switch', 'n8n-nodes-base.switch',
  'merge', 'n8n-nodes-base.merge', 'splitInBatches', 'n8n-nodes-base.splitInBatches',
  'loop', 'wait', 'n8n-nodes-base.wait', 'noOp', 'n8n-nodes-base.noOp',
  'executeWorkflow', 'n8n-nodes-base.executeWorkflow',
  'respondToWebhook', 'n8n-nodes-base.respondToWebhook',
  'filter', 'n8n-nodes-base.filter', 'sort', 'n8n-nodes-base.sort',
  'limit', 'n8n-nodes-base.limit', 'aggregate', 'n8n-nodes-base.aggregate',
  'removeDuplicates', 'n8n-nodes-base.removeDuplicates',
  'itemLists', 'n8n-nodes-base.itemLists', 'summarize', 'n8n-nodes-base.summarize',
  'compareDatasets', 'n8n-nodes-base.compareDatasets',
  'html', 'n8n-nodes-base.html', 'markdown', 'n8n-nodes-base.markdown',
  'xml', 'n8n-nodes-base.xml', 'convertToFile', 'n8n-nodes-base.convertToFile',
  'extractFromFile', 'n8n-nodes-base.extractFromFile',
  'spreadsheetFile', 'n8n-nodes-base.spreadsheetFile', 'readPdf', 'n8n-nodes-base.readPdf',
  'crypto', 'n8n-nodes-base.crypto', 'dateTime', 'n8n-nodes-base.dateTime',
  'httpRequest', 'n8n-nodes-base.httpRequest',
  'stickyNote', 'n8n-nodes-base.stickyNote', 'debug', 'n8n-nodes-base.debug',
];

/** Render in-suite node icon (wrapper for JSX usage in palette) */
function InSuiteIcon({ nodeName, size = 16 }: { nodeName: string; size?: number }) {
  return renderInSuiteIcon(nodeName, size) ?? <span style={{ width: size, height: size }} />;
}

// ============================================================================
// TYPE GUARDS
// ============================================================================

function isNodePropertyOption(item: unknown): item is NodePropertyOption {
  return typeof item === 'object' && item !== null && 'value' in item &&
    typeof (item as NodePropertyOption).value === 'string';
}
function getOptionValue(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.value : undefined; }
function getOptionName(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.name : undefined; }
function getOptionDescription(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.description : undefined; }
function getOptionAction(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.action : undefined; }

// ============================================================================
// HELPERS
// ============================================================================

function getAppKeyFromNode(node: PaletteNode): string {
  const service = extractServiceFromName(node.name);
  if (service) return service;
  return node.name.replace(/Trigger$/, '').replace(/Action$/, '').replace(/Node$/, '').toLowerCase();
}

function isCoreTrigger(node: PaletteNode): boolean {
  return CORE_TRIGGER_NAMES.some(n => 
    node.name.toLowerCase().includes(n.toLowerCase()) || n.toLowerCase().includes(node.name.toLowerCase()));
}

function isHelperNode(node: PaletteNode): boolean {
  return HELPER_NODE_NAMES.some(n => 
    node.name.toLowerCase() === n.toLowerCase() || node.name.toLowerCase().includes(n.toLowerCase()));
}

function capitalizeFirst(str: string): string { return str.charAt(0).toUpperCase() + str.slice(1); }

function formatEventName(event: string): string {
  const parts = event.split('.');
  return parts.length === 2 ? `On ${parts[0]} ${parts[1]}` : `On ${event.replace(/[._-]/g, ' ')}`;
}

function formatActionName(resource: string, operation: string): string {
  const opMap: Record<string, string> = {
    create: 'Create', delete: 'Delete', get: 'Get', getAll: 'Get many',
    update: 'Update', upsert: 'Upsert', search: 'Search', send: 'Send',
    upload: 'Upload', download: 'Download', move: 'Move', copy: 'Copy',
    list: 'List', append: 'Append', clear: 'Clear', lookup: 'Lookup',
  };
  const verb = opMap[operation] || capitalizeFirst(operation);
  const article = operation === 'getAll' ? '' : (['a','e','i','o','u'].includes(resource[0].toLowerCase()) ? 'an ' : 'a ');
  const noun = operation === 'getAll' ? `${resource}s` : resource;
  return `${verb} ${article}${noun}`;
}

// ============================================================================
// EXTRACT ACTIONS FROM NODE PROPERTIES
// ============================================================================

const TRIGGER_EVENT_PROP_NAMES = ['event','events','trigger','triggerOn','firesOn','listenFor','action','webhookEvents','triggerEvent'];
const TRIGGER_MODE_PROP_NAMES = ['triggerMode','mode','type','listenFor'];
const OPERATION_PROP_NAMES = ['operation','action','method'];

function extractActionsFromNode(node: PaletteNode): ActionGroup[] {
  const fullNode = NodeRegistry.getByName(node.name);
  if (!fullNode?.properties) return [];
  const properties = fullNode.properties;
  const actionGroups: ActionGroup[] = [];
  
  const resourceProp = properties.find((p: any) => p.name === 'resource' && p.type === 'options');
  
  if (!resourceProp?.options) {
    const operationProp = properties.find((p: any) => OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options');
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
      if (actions.length > 0) actionGroups.push({ resource: 'general', displayName: 'Actions', actions });
    }
    return actionGroups;
  }

  for (const resourceOption of resourceProp.options) {
    const resourceValue = getOptionValue(resourceOption);
    if (!resourceValue) continue;
    const resourceName = getOptionName(resourceOption) || capitalizeFirst(resourceValue);
    // Look for resource-specific operation prop first, then fallback to generic
    const operationProp = properties.find((p: any) =>
      OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options' &&
      p.displayOptions?.show?.resource?.includes(resourceValue))
      || properties.find((p: any) =>
        OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options' &&
        !p.displayOptions?.show?.resource);
    if (!operationProp?.options) continue;
    const actions: ExtractedAction[] = [];
    for (const op of operationProp.options) {
      const opValue = getOptionValue(op);
      if (!opValue) continue;
      actions.push({
        id: `${node.name}__${resourceValue}__${opValue}`,
        displayName: getOptionAction(op) || formatActionName(resourceValue, opValue),
        description: getOptionDescription(op) || '',
        resource: resourceValue, operation: opValue,
        presetParams: { resource: resourceValue, [operationProp.name]: opValue },
      });
    }
    if (actions.length > 0)
      actionGroups.push({ resource: resourceValue, displayName: `${resourceName} Actions`, actions });
  }
  return actionGroups;
}

function extractTriggersFromNode(node: PaletteNode): ExtractedAction[] {
  const fullNode = NodeRegistry.getByName(node.name);
  if (!fullNode?.properties)
    return [{ id: `${node.name}__trigger`, displayName: node.displayName, description: node.description, presetParams: {} }];

  const properties = fullNode.properties;
  const extracted: ExtractedAction[] = [];
  
  const modeProp = properties.find((p: any) => TRIGGER_MODE_PROP_NAMES.includes(p.name) && p.type === 'options');
  const eventProp = properties.find((p: any) => TRIGGER_EVENT_PROP_NAMES.includes(p.name) && p.type === 'options');
  const multiEventProp = properties.find((p: any) => TRIGGER_EVENT_PROP_NAMES.includes(p.name) && p.type === 'multiOptions');
  const fixedCollectionProp = properties.find((p: any) =>
    p.type === 'fixedCollection' && p.options?.length > 0 &&
    p.options.some((opt: any) => opt.values?.some((v: any) => v.type === 'options' && v.options?.length > 0)));

  if (modeProp?.options) {
    for (const modeOption of modeProp.options) {
      const modeValue = getOptionValue(modeOption);
      if (!modeValue) continue;
      const modeName = getOptionName(modeOption) || capitalizeFirst(modeValue);
      const modeDescription = getOptionDescription(modeOption) || '';
      const modeEventProp = properties.find((p: any) =>
        TRIGGER_EVENT_PROP_NAMES.includes(p.name) && p.type === 'options' &&
        p.displayOptions?.show?.[modeProp.name]?.includes(modeValue));
      if (modeEventProp?.options) {
        for (const ev of modeEventProp.options) {
          const evValue = getOptionValue(ev);
          if (!evValue) continue;
          extracted.push({
            id: `${node.name}__${modeValue}__${evValue}`,
            displayName: `${modeName}: ${getOptionName(ev) || capitalizeFirst(evValue)}`,
            description: getOptionDescription(ev) || modeDescription,
            event: evValue,
            presetParams: { [modeProp.name]: modeValue, [modeEventProp.name]: evValue },
          });
        }
      } else {
        extracted.push({
          id: `${node.name}__${modeValue}`, displayName: modeName,
          description: modeDescription, event: modeValue,
          presetParams: { [modeProp.name]: modeValue },
        });
      }
    }
  } else if (eventProp?.options) {
    for (const ev of eventProp.options) {
      const evValue = getOptionValue(ev);
      if (!evValue) continue;
      extracted.push({
        id: `${node.name}__${evValue}`,
        displayName: formatEventName(getOptionName(ev) || evValue),
        description: getOptionDescription(ev) || '', event: evValue,
        presetParams: { [eventProp.name]: evValue },
      });
    }
  } else if (multiEventProp?.options) {
    for (const ev of multiEventProp.options) {
      const evValue = getOptionValue(ev);
      if (!evValue) continue;
      extracted.push({
        id: `${node.name}__${evValue}`,
        displayName: getOptionName(ev) || formatEventName(evValue),
        description: getOptionDescription(ev) || '', event: evValue,
        presetParams: { [multiEventProp.name]: [evValue] },
      });
    }
  } else if (fixedCollectionProp) {
    for (const collectionOption of (fixedCollectionProp.options ?? [])) {
      const collectionOpt = collectionOption as any;
      if (!collectionOpt.values) continue;
      const nestedEventField = collectionOpt.values.find((v: any) => v.type === 'options' && v.options?.length > 0);
      if (!nestedEventField?.options) continue;
      for (const ev of nestedEventField.options) {
        const evValue = getOptionValue(ev);
        if (!evValue) continue;
        extracted.push({
          id: `${node.name}__${evValue}`,
          displayName: getOptionName(ev) || formatEventName(evValue),
          description: getOptionDescription(ev) || '', event: evValue,
          presetParams: {
            [fixedCollectionProp.name]: {
              [collectionOpt.name || 'eventValues']: [{ [nestedEventField.name]: evValue }],
            },
          },
        });
      }
    }
  }

  return extracted.length > 0 ? extracted :
    [{ id: `${node.name}__trigger`, displayName: node.displayName, description: node.description, presetParams: {} }];
}

// ============================================================================
// NODE DATA CONVERSION
// ============================================================================

function paletteNodeToNodeData(node: PaletteNode, presetParams?: Record<string, any>): NodeData {
  const canvasData = NodeRegistry.getByName(node.name) ? NodeRegistry.getCanvasNode(node.name) : null;
  return {
    name: node.name, displayName: node.displayName, description: node.description,
    icon: node.icon, category: (node as any).group || undefined,
    trigger: node.isTrigger, isAI: node.isAI,
    inputs: canvasData?.inputs || [], outputs: canvasData?.outputs || [],
    presetParams,
  };
}

// ============================================================================
// SERVICE ICON
// ============================================================================

interface ServiceIconProps { nodeName: string; fallbackIcon?: React.ReactNode; size?: number; className?: string; }

function ServiceIcon({ nodeName, fallbackIcon, size = 24, className }: ServiceIconProps) {
  const [imgError, setImgError] = useState(false);
  const iconUrl = useMemo(() => getServiceIconUrl(nodeName), [nodeName]);
  if (iconUrl && !imgError)
    return <img src={iconUrl} alt={nodeName} width={size} height={size} className={className}
      onError={() => setImgError(true)} style={{ objectFit: 'contain' }} />;
  if (fallbackIcon) return <>{fallbackIcon}</>;
  return <span className={styles.initialIcon} style={{ width: size, height: size, fontSize: size * 0.5 }}>
    {nodeName.charAt(0).toUpperCase()}</span>;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function NodePalette({ onAddNode, onAddTriggerWithApp, darkMode, isEmpty = false }: NodePaletteProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentView, setCurrentView] = useState<PaletteView>({ type: 'main' });
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set(['actions', 'triggers']));
  const [actionTypes, setActionTypes] = useState<ActionTypeItem[]>([]);

  // ── Fetch action types once on mount ──
  useEffect(() => {
    let cancelled = false;
    fetch('/api/actiontypes')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        setActionTypes(data.actionTypes ?? []);
      })
      .catch(() => { /* silent */ });
    return () => { cancelled = true; };
  }, []);
  
  const paletteGroups = useMemo(() => NodeRegistry.getGroupedForPalette(), []);
  const allNodes = useMemo(() => paletteGroups.flatMap(g => g.nodes), [paletteGroups]);

  // ========== Classification: Core Triggers / In-Suite / Apps / Helpers ==========
  const { coreTriggers, inSuiteAppGroups, helperNodes, appGroups } = useMemo(() => {
    const triggers: PaletteNode[] = [];
    const inSuite: PaletteNode[] = [];
    const helpers: PaletteNode[] = [];
    const appMap = new Map<string, AppGroup>();

    allNodes.forEach(node => {
      // 1. Core Triggers (Manual, Schedule, Webhook, etc.)
      if (node.isTrigger && isCoreTrigger(node)) { triggers.push(node); return; }

      // 2. In-Suite Organism Nodes (new!)
      if (node.isInSuite) { inSuite.push(node); return; }

      // 3. Helper/Utility Nodes (Set, Code, IF, etc.)
      if (!node.isTrigger && isHelperNode(node)) { helpers.push(node); return; }

      // 4. App-specific nodes
      const appKey = getAppKeyFromNode(node);
      if (!appMap.has(appKey)) {
        appMap.set(appKey, {
          name: appKey,
          displayName: node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, ''),
          icon: getServiceIconUrl(node.name),
          actionNodes: [], triggerNodes: [],
          extractedActions: [], extractedTriggers: [],
          totalActions: 0, totalTriggers: 0,
        });
      }
      const group = appMap.get(appKey)!;
      const cleanName = node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, '');
      if (cleanName.length > 2 && cleanName.length < group.displayName.length) group.displayName = cleanName;

      if (node.isTrigger) {
        group.triggerNodes.push(node);
        const ext = extractTriggersFromNode(node);
        group.extractedTriggers.push(...ext);
        group.totalTriggers = group.extractedTriggers.length;
      } else {
        group.actionNodes.push(node);
        const ext = extractActionsFromNode(node);
        group.extractedActions.push(...ext);
        group.totalActions = group.extractedActions.reduce((s, g) => s + g.actions.length, 0);
      }
    });

    // Build AppGroup for each in-suite node (advanced detail view)
    const inSuiteGroups: AppGroup[] = inSuite.map(node => {
      const extractedActions = extractActionsFromNode(node);
      const extractedTriggers = node.isTrigger ? extractTriggersFromNode(node) : [];
      return {
        name: node.name,
        displayName: node.displayName,
        icon: null, // uses emoji via IN_SUITE_ICONS
        actionNodes: node.isTrigger ? [] : [node],
        triggerNodes: node.isTrigger ? [node] : [],
        extractedActions,
        extractedTriggers,
        totalActions: extractedActions.reduce((s, g) => s + g.actions.length, 0),
        totalTriggers: extractedTriggers.length,
      };
    });

    const sortedApps = Array.from(appMap.values())
      .filter(app => app.totalActions > 0 || app.totalTriggers > 0)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { coreTriggers: triggers, inSuiteAppGroups: inSuiteGroups, helperNodes: helpers, appGroups: sortedApps };
  }, [allNodes]);

  // ========== Filters ==========
  const filteredCoreTriggers = useMemo(() => {
    if (!searchTerm.trim()) return coreTriggers;
    const q = searchTerm.toLowerCase().trim();
    return coreTriggers.filter(n => n.displayName.toLowerCase().includes(q) || n.description.toLowerCase().includes(q));
  }, [coreTriggers, searchTerm]);

  const filteredInSuiteGroups = useMemo(() => {
    if (!searchTerm.trim()) return inSuiteAppGroups;
    const q = searchTerm.toLowerCase().trim();
    return inSuiteAppGroups.filter(g =>
      g.displayName.toLowerCase().includes(q) || g.name.toLowerCase().includes(q));
  }, [inSuiteAppGroups, searchTerm]);

  const filteredActionTypes = useMemo(() => {
    if (!searchTerm.trim()) return actionTypes;
    const q = searchTerm.toLowerCase().trim();
    return actionTypes.filter(a =>
      a.name.toLowerCase().includes(q) || (a.description?.toLowerCase().includes(q) ?? false));
  }, [actionTypes, searchTerm]);

  const filteredHelperNodes = useMemo(() => {
    if (!searchTerm.trim()) return helperNodes;
    const q = searchTerm.toLowerCase().trim();
    return helperNodes.filter(n => n.displayName.toLowerCase().includes(q) || n.description.toLowerCase().includes(q));
  }, [helperNodes, searchTerm]);

  const filteredAppGroups = useMemo(() => {
    if (!searchTerm.trim()) return appGroups;
    const q = searchTerm.toLowerCase().trim();
    return appGroups.filter(app => app.displayName.toLowerCase().includes(q) || app.name.toLowerCase().includes(q));
  }, [appGroups, searchTerm]);

  const filteredAppContent = useMemo(() => {
    if (currentView.type !== 'app-detail' && currentView.type !== 'insuite-detail') return { actions: [], triggers: [] };
    const { app } = currentView;
    if (!searchTerm.trim()) return { actions: app.extractedActions, triggers: app.extractedTriggers };
    const q = searchTerm.toLowerCase().trim();
    return {
      actions: app.extractedActions
        .map(g => ({ ...g, actions: g.actions.filter(a => a.displayName.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)) }))
        .filter(g => g.actions.length > 0),
      triggers: app.extractedTriggers.filter(t => t.displayName.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)),
    };
  }, [currentView, searchTerm]);

  // ========== Handlers ==========
  const toggleSection = useCallback((section: string) => {
    setExpandedSections(prev => { const n = new Set(prev); n.has(section) ? n.delete(section) : n.add(section); return n; });
  }, []);

  const handleActionClick = useCallback((action: ExtractedAction, sourceNode: PaletteNode) => {
    const nd = paletteNodeToNodeData(sourceNode, action.presetParams);
    nd.displayName = action.displayName;

    // If we arrived from "An app event" flow and this is an action (not a trigger), pair with manual trigger
    if (currentView.type === 'app-detail' && currentView.fromAppTriggers && !sourceNode.isTrigger && onAddTriggerWithApp) {
      const manualTriggerPalette = coreTriggers.find(n => n.name.toLowerCase().includes('manualtrigger'));
      if (manualTriggerPalette) {
        onAddTriggerWithApp(paletteNodeToNodeData(manualTriggerPalette), nd);
        return;
      }
    }
    onAddNode(nd);
  }, [onAddNode, onAddTriggerWithApp, currentView, coreTriggers]);
  const handleNodeClick = useCallback((node: PaletteNode) => { onAddNode(paletteNodeToNodeData(node)); }, [onAddNode]);
  const handleCategoryClick = useCallback((cat: CategoryId) => { setSearchTerm(''); setCurrentView({ type: 'category', category: cat }); }, []);
  const handleAppClick = useCallback((app: AppGroup) => { setSearchTerm(''); setCurrentView({ type: 'app-detail', app }); }, []);
  const handleInSuiteClick = useCallback((app: AppGroup) => { setSearchTerm(''); setCurrentView({ type: 'insuite-detail', app }); }, []);
  const handleAppTriggersClick = useCallback(() => { setSearchTerm(''); setCurrentView({ type: 'app-triggers' }); }, []);
  const handleAppTriggerSelect = useCallback((app: AppGroup) => {
    // Always navigate to app-detail so user can pick a specific action/trigger
    setSearchTerm('');
    setCurrentView({ type: 'app-detail', app, fromAppTriggers: true });
  }, []);

  const handleBackClick = useCallback(() => {
    setSearchTerm('');
    if (currentView.type === 'app-detail' && currentView.fromAppTriggers) setCurrentView({ type: 'app-triggers' });
    else if (currentView.type === 'app-detail') setCurrentView({ type: 'category', category: 'apps' });
    else if (currentView.type === 'insuite-detail') setCurrentView({ type: 'category', category: 'insuite' });
    else if (currentView.type === 'app-triggers') setCurrentView({ type: 'main' });
    else setCurrentView({ type: 'main' });
  }, [currentView]);

  const renderTriggerIcon = (node: PaletteNode) => {
    const n = node.name.toLowerCase();
    if (n.includes('webhook')) return <Webhook size={18} />;
    if (n.includes('schedule') || n.includes('cron')) return <Clock size={18} />;
    if (n.includes('manual')) return renderIconByName('build', 18, 'currentColor');
    return <Play size={18} />;
  };

  // ========== Category metadata ==========
  const CATEGORIES: { id: CategoryId; title: string; description: string; bpIcon: string; count: number }[] = useMemo(() => [
    { id: 'triggers',    title: 'Triggers',          description: 'Start your workflow with a trigger event',                bpIcon: 'lightning',      count: coreTriggers.length },
    { id: 'insuite',     title: 'Actions in Suite',   description: 'Automate Ontology Manager, Twin, Datasets and more',        bpIcon: 'cube',           count: inSuiteAppGroups.length },
    { id: 'apps',        title: 'Action in an app',   description: 'Do something in an app like Slack, Airtable or Notion',  bpIcon: 'globe-network',  count: appGroups.length },
    { id: 'core',        title: 'Core',               description: 'Run code, make HTTP requests, set webhooks, etc.',       bpIcon: 'code',           count: helperNodes.length },
    { id: 'actiontypes', title: 'Action Types',       description: 'Run a governed action type defined in your ontology',    bpIcon: 'take-action',    count: actionTypes.length },
  ], [coreTriggers.length, inSuiteAppGroups.length, appGroups.length, helperNodes.length, actionTypes.length]);

  // ========== RENDER ==========

  // Determine header
  const headerTitle = useMemo(() => {
    if (currentView.type === 'category') return CATEGORIES.find(c => c.id === currentView.category)?.title || 'Nodes';
    if (currentView.type === 'app-detail' || currentView.type === 'insuite-detail') return currentView.app.displayName;
    if (currentView.type === 'app-triggers') return 'An app event';
    return isEmpty ? 'What triggers this workflow?' : 'What happens next?';
  }, [currentView, CATEGORIES, isEmpty]);

  const headerIcon = useMemo(() => {
    if (currentView.type === 'category') {
      const cat = CATEGORIES.find(c => c.id === currentView.category);
      return cat ? renderIconByName(cat.bpIcon, 20, 'currentColor') : null;
    }
    if (currentView.type === 'insuite-detail') return <InSuiteIcon nodeName={currentView.app.name} size={24} />;
    if (currentView.type === 'app-detail') return <ServiceIcon nodeName={currentView.app.name} size={24} />;
    if (currentView.type === 'app-triggers') return renderIconByName('feed', 20, 'currentColor');
    return null;
  }, [currentView, CATEGORIES]);

  const searchPlaceholder = useMemo(() => {
    if (currentView.type === 'app-detail' || currentView.type === 'insuite-detail') return `Search ${currentView.app.displayName} Actions...`;
    if (currentView.type === 'app-triggers') return 'Search apps...';
    if (currentView.type === 'category') {
      const cat = CATEGORIES.find(c => c.id === currentView.category);
      return `Search ${cat?.title || 'nodes'}...`;
    }
    return 'Search nodes...';
  }, [currentView, CATEGORIES]);

  return (
    <div className={`${styles.palette} ${darkMode ? styles.dark : ''}`}>

      {/* Header */}
      {currentView.type === 'main' ? (
        <div className={styles.header}>
          <h3 className={styles.title}>{headerTitle}</h3>
          {isEmpty && <p className={styles.subtitle}>A trigger is a step that starts your workflow</p>}
        </div>
      ) : (
        <div className={styles.detailHeader}>
          <button className={styles.backButton} onClick={handleBackClick}><ChevronLeft size={18} /></button>
          {headerIcon}
          <h3 className={styles.detailTitle}>{headerTitle}</h3>
        </div>
      )}

      {/* Search */}
      <div className={styles.searchWrapper}>
        <Search size={16} className={styles.searchIcon} />
        <input type="text" placeholder={searchPlaceholder}
          value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className={styles.searchInput} />
      </div>

      {/* ================================================================
          CONTENT
          ================================================================ */}
      {/* ── MAIN ── */}
      {
        currentView.type === 'main' ? (
          isEmpty ? (
            /* Empty canvas: show triggers directly + "Trigger in app" option */
            <div className={styles.nodeList}>
              <div className={styles.sectionContent}>
                {filteredCoreTriggers.map((node) => (
                  <div key={node.name} onClick={() => handleNodeClick(node)} className={styles.nodeItem}>
                    <div className={styles.nodeItemIcon}>{renderTriggerIcon(node)}</div>
                    <div className={styles.nodeItemContent}>
                      <div className={styles.nodeItemName}>{node.displayName}</div>
                      <div className={styles.nodeItemDescription}>{node.description}</div>
                    </div>
                    <ChevronRight size={14} className={styles.appItemArrow} />
                  </div>
                ))}
                {filteredCoreTriggers.length === 0 && !searchTerm.trim() && (
                  <div className={styles.emptyState}><Search size={32} /><p>No triggers found</p></div>
                )}
              </div>

              {/* Divider + Trigger in app */}
              {(!searchTerm.trim() || appGroups.some(a => a.displayName.toLowerCase().includes(searchTerm.toLowerCase()))) && (
                <>
                  <div className={styles.appTriggerDivider}>
                    <span className={styles.appTriggerDividerLine} />
                  </div>
                  <div className={styles.sectionContent}>
                    <div className={styles.nodeItem} onClick={handleAppTriggersClick}>
                      <div className={styles.nodeItemIcon}>{renderIconByName('feed', 18, 'currentColor')}</div>
                      <div className={styles.nodeItemContent}>
                        <div className={styles.nodeItemName}>An app event</div>
                        <div className={styles.nodeItemDescription}>Start from a third-party app event</div>
                      </div>
                      <ChevronRight size={14} className={styles.appItemArrow} />
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Normal: category cards */
            <div className={styles.nodeList}>
              <div className={styles.appList}>
                {CATEGORIES.map(cat => (
                  <div key={cat.id} className={styles.categoryCard} onClick={() => handleCategoryClick(cat.id)}>
                    <div className={`${styles.categoryIcon} ${styles[`catIcon_${cat.id}`] || ''}`}>
                      {renderIconByName(cat.bpIcon, 22, 'currentColor')}
                    </div>
                    <div className={styles.categoryContent}>
                      <div className={styles.categoryTitle}>{cat.title}</div>
                      <div className={styles.categoryDesc}>{cat.description}</div>
                    </div>
                    <ChevronRight size={16} className={styles.appItemArrow} />
                  </div>
                ))}
              </div>
            </div>
          )

        /* ── CATEGORY: List of nodes inside a category ── */
        ) : currentView.type === 'category' && currentView.category === 'triggers' ? (
          <div className={styles.nodeList}>
            <div className={styles.sectionContent}>
              {filteredCoreTriggers.map((node) => (
                <div key={node.name} onClick={() => handleNodeClick(node)} className={styles.nodeItem}>
                  <div className={styles.nodeItemIcon}>{renderTriggerIcon(node)}</div>
                  <div className={styles.nodeItemContent}>
                    <div className={styles.nodeItemName}>{node.displayName}</div>
                    <div className={styles.nodeItemDescription}>{node.description}</div>
                  </div>
                  <span className={styles.triggerBadge}><Zap size={10} /></span>
                </div>
              ))}
              {filteredCoreTriggers.length === 0 && (
                <div className={styles.emptyState}><Search size={32} /><p>No triggers found</p></div>
              )}
            </div>
          </div>

        ) : currentView.type === 'category' && currentView.category === 'insuite' ? (
          <div className={styles.nodeList}>
            <div className={styles.appList}>
              {filteredInSuiteGroups.map((group) => (
                <div key={group.name} className={`${styles.appItem} ${styles.inSuiteItem}`}
                  onClick={() => handleInSuiteClick(group)}>
                  <div className={styles.appItemIcon}>
                    <InSuiteIcon nodeName={group.name} size={22} />
                  </div>
                  <div className={styles.appItemName}>{group.displayName}</div>
                  <ChevronRight size={16} className={styles.appItemArrow} />
                </div>
              ))}
              {filteredInSuiteGroups.length === 0 && (
                <div className={styles.emptyState}><Search size={32} /><p>No nodes found</p></div>
              )}
            </div>
          </div>

        ) : currentView.type === 'category' && currentView.category === 'apps' ? (
          <div className={styles.nodeList}>
            <div className={styles.appList}>
              {filteredAppGroups.map((app) => (
                <div key={app.name} className={styles.appItem} onClick={() => handleAppClick(app)}>
                  <div className={styles.appItemIcon}><ServiceIcon nodeName={app.name} size={22} /></div>
                  <div className={styles.appItemName}>{app.displayName}</div>
                  <ChevronRight size={16} className={styles.appItemArrow} />
                </div>
              ))}
              {filteredAppGroups.length === 0 && (
                <div className={styles.emptyState}><Search size={32} /><p>No apps found</p></div>
              )}
            </div>
          </div>

        ) : currentView.type === 'category' && currentView.category === 'core' ? (
          <div className={styles.nodeList}>
            <div className={styles.sectionContent}>
              {filteredHelperNodes.map((node) => (
                <div key={node.name} onClick={() => handleNodeClick(node)} className={styles.nodeItem}>
                  <div className={styles.nodeItemIcon}><ServiceIcon nodeName={node.name} size={18} fallbackIcon={<Settings size={18} />} /></div>
                  <div className={styles.nodeItemContent}>
                    <div className={styles.nodeItemName}>{node.displayName}</div>
                    <div className={styles.nodeItemDescription}>{node.description}</div>
                  </div>
                </div>
              ))}
              {filteredHelperNodes.length === 0 && (
                <div className={styles.emptyState}><Search size={32} /><p>No nodes found</p></div>
              )}
            </div>
          </div>

        ) : currentView.type === 'category' && currentView.category === 'actiontypes' ? (
          <div className={styles.nodeList}>
            <div className={styles.sectionContent}>
              {filteredActionTypes.map((at) => (
                <div
                  key={at.id}
                  onClick={() => onAddNode({
                    name: `actiontype.${at.id}`,
                    displayName: at.name,
                    description: at.description || '',
                    category: 'action_type',
                    trigger: false,
                    isAI: false,
                    inputs: ['main'],
                    outputs: ['main'],
                    // Fase 9.1.1.3 — pin version at drop-time. Top-level
                    // (no en presetParams) porque vive en data.actionTypeVersionId
                    // a nivel nodo, no en data.parameters.* del executor.
                    actionTypeVersionId: at.current_version_id ?? undefined,
                    // Fase 9.1.3.1 — version number para el badge UI.
                    actionTypeVersionNumber: at.current_version_number,
                    presetParams: {
                      actionTypeId: at.id,
                      kind: at.kind,
                      operation: at.operation,
                      resource: at.config?.resource,
                      targetObjectTypeId: at.target_object_type_id,
                      icon: at.icon,
                      color: at.color,
                    },
                  })}
                  className={styles.nodeItem}
                >
                  <div className={styles.nodeItemIcon}>
                    {renderIconByName(at.icon || 'take-action', 18, at.color || 'currentColor')}
                  </div>
                  <div className={styles.nodeItemContent}>
                    <div className={styles.nodeItemName}>{at.name}</div>
                    <div className={styles.nodeItemDescription}>
                      {at.description || `${at.kind} · ${at.operation}${at.target_object_type?.name ? ` · ${at.target_object_type.name}` : ''}`}
                    </div>
                  </div>
                  <ChevronRight size={14} className={styles.appItemArrow} />
                </div>
              ))}
              {filteredActionTypes.length === 0 && (
                <div className={styles.emptyState}>
                  <Search size={32} />
                  <p>{actionTypes.length === 0 ? 'No action types defined yet' : 'No action types found'}</p>
                </div>
              )}
            </div>
          </div>

        ) : (currentView.type === 'app-detail' || currentView.type === 'insuite-detail') ? (
          /* ── APP / IN-SUITE DETAIL VIEW (actions + triggers) ── */
          <div className={styles.nodeList}>
            {filteredAppContent.actions.length > 0 && (
              <div className={styles.collapsibleSection}>
                <button className={styles.collapsibleHeader} onClick={() => toggleSection('actions')}>
                  <ChevronDown size={16} className={`${styles.collapseIcon} ${expandedSections.has('actions') ? styles.expanded : ''}`} />
                  <span>Actions ({currentView.app.totalActions})</span>
                  <Zap size={12} className={styles.headerBadgeIcon} />
                </button>
                {expandedSections.has('actions') && (
                  <div className={styles.collapsibleContent}>
                    {filteredAppContent.actions.map((group) => (
                      <div key={group.resource} className={styles.actionGroup}>
                        <div className={styles.actionGroupHeader}>{group.displayName.toUpperCase()}</div>
                        {group.actions.map((action) => (
                          <div key={action.id}
                            onClick={() => handleActionClick(action, currentView.app.actionNodes[0])}
                            className={styles.actionItem}>
                            <div className={styles.actionItemIcon}>
                              {currentView.type === 'insuite-detail'
                                ? <InSuiteIcon nodeName={currentView.app.name} size={16} />
                                : <ServiceIcon nodeName={currentView.app.name} size={16} />}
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
            {filteredAppContent.triggers.length > 0 && (
              <div className={styles.collapsibleSection}>
                <button className={styles.collapsibleHeader} onClick={() => toggleSection('triggers')}>
                  <ChevronDown size={16} className={`${styles.collapseIcon} ${expandedSections.has('triggers') ? styles.expanded : ''}`} />
                  <span>Triggers ({filteredAppContent.triggers.length})</span>
                  <Zap size={12} className={styles.headerBadgeIcon} />
                </button>
                {expandedSections.has('triggers') && (
                  <div className={styles.collapsibleContent}>
                    {filteredAppContent.triggers.map((trigger) => (
                      <div key={trigger.id}
                        onClick={() => handleActionClick(trigger, currentView.app.triggerNodes[0])}
                        className={`${styles.actionItem} ${styles.triggerItem}`}>
                        <div className={styles.actionItemIcon}>
                          {currentView.type === 'insuite-detail'
                            ? <InSuiteIcon nodeName={currentView.app.name} size={16} />
                            : <ServiceIcon nodeName={currentView.app.name} size={16} />}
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
              <div className={styles.emptyState}><Search size={32} /><p>No actions found</p>
                <span className={styles.emptyHint}>Try a different search term</span></div>
            )}
          </div>

        ) : currentView.type === 'app-triggers' ? (
          /* ── APP TRIGGERS: All third-party apps for trigger selection ── */
          <div className={styles.nodeList}>
            <p className={styles.appTriggersHint}>
              Pick an app to start your workflow. Apps with triggers will let you choose an event;
              others will be added with a manual trigger.
            </p>
            <div className={styles.appList}>
              {filteredAppGroups.map((app) => (
                <div key={app.name} className={styles.appItem} onClick={() => handleAppTriggerSelect(app)}>
                  <div className={styles.appItemIcon}><ServiceIcon nodeName={app.name} size={22} /></div>
                  <div className={styles.appItemContent}>
                    <div className={styles.appItemName}>{app.displayName}</div>
                    {app.triggerNodes.length > 0
                      ? <span className={styles.appTriggerBadge}><Zap size={10} /> {app.totalTriggers} trigger{app.totalTriggers !== 1 ? 's' : ''}</span>
                      : <span className={styles.appManualBadge}><MousePointer size={10} /> Manual trigger</span>
                    }
                  </div>
                  <ChevronRight size={16} className={styles.appItemArrow} />
                </div>
              ))}
              {filteredAppGroups.length === 0 && (
                <div className={styles.emptyState}><Search size={32} /><p>No apps found</p></div>
              )}
            </div>
          </div>
        ) : null
      }

    </div>
  );
}
