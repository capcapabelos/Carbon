// components/dashboard/canvas/NodePalette.tsx
// v7.0: In-Suite organism nodes integrated into palette
// - 8 in-suite nodes shown in dedicated "Canvas Organism" section
// - Twin I/O, Flow Control, Storage, Output sub-groups
// - Draggable + clickable like all other nodes

'use client';

import { 
  Search, Zap, ChevronRight, ChevronLeft, ChevronDown,
  GripVertical, Bot, Workflow, Loader2, Inbox, RefreshCw,
  Play, Clock, Webhook, MousePointer, Settings, Cpu,
} from 'lucide-react';
import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useUser } from "@clerk/nextjs";
import { createClient } from '@supabase/supabase-js';
import { NodeRegistry, type PaletteNode } from '@/lib/canvas';
import { DRAG_EVENT_DATA_KEY } from './constants';
import WorkflowPaletteItem, { 
  type WorkflowData, getWorkflowDragData 
} from './WorkflowPaletteItem';
import styles from './NodePalette.module.css';

import { 
  SERVICE_ICON_MAP, SERVICE_KEYWORDS,
  extractServiceFromNodeName as extractServiceFromName,
  getServiceIconUrl, normalizeServiceName,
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

// 🧬 In-Suite icon map: node name → emoji
const IN_SUITE_ICONS: Record<string, string> = {
  twinQuery: '🔍', twinWrite: '✏️',
  canvasTrigger: '⚡', decisionGate: '🚦',
  dataTable: '🗄️',
  alert: '🔔', eventLog: '📋', report: '📄',
};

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
    const operationProp = properties.find((p: any) => 
      OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options' &&
      p.displayOptions?.show?.resource?.includes(resourceValue));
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

function getNodeDragData(nodeData: NodeData) {
  return {
    type: 'node',
    nodes: [{
      type: nodeData.name, name: nodeData.displayName, displayName: nodeData.displayName,
      description: nodeData.description, icon: nodeData.icon ? String(nodeData.icon) : undefined,
      trigger: nodeData.trigger, isAI: nodeData.isAI,
      inputs: nodeData.inputs, outputs: nodeData.outputs,
      category: nodeData.category, parameters: nodeData.presetParams || {},
    }],
    connections: [],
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
    process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!), []);
  
  const paletteGroups = useMemo(() => NodeRegistry.getGroupedForPalette(), []);
  const stats = useMemo(() => NodeRegistry.getStats(), []);
  const allNodes = useMemo(() => paletteGroups.flatMap(g => g.nodes), [paletteGroups]);

  // ========== Classification: Core Triggers / In-Suite / Apps / Helpers ==========
  const { coreTriggers, inSuiteNodes, helperNodes, appGroups } = useMemo(() => {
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

    const sortedApps = Array.from(appMap.values())
      .filter(app => app.totalActions > 0 || app.totalTriggers > 0)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { coreTriggers: triggers, inSuiteNodes: inSuite, helperNodes: helpers, appGroups: sortedApps };
  }, [allNodes]);

  // ========== Filters ==========
  const filteredCoreTriggers = useMemo(() => {
    if (!searchTerm.trim()) return coreTriggers;
    const q = searchTerm.toLowerCase().trim();
    return coreTriggers.filter(n => n.displayName.toLowerCase().includes(q) || n.description.toLowerCase().includes(q));
  }, [coreTriggers, searchTerm]);

  const filteredInSuiteNodes = useMemo(() => {
    if (!searchTerm.trim()) return inSuiteNodes;
    const q = searchTerm.toLowerCase().trim();
    return inSuiteNodes.filter(n =>
      n.displayName.toLowerCase().includes(q) || n.description.toLowerCase().includes(q) ||
      n.tags.some(t => t.toLowerCase().includes(q)));
  }, [inSuiteNodes, searchTerm]);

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
    if (currentView.type !== 'app-detail') return { actions: [], triggers: [] };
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

  const filteredWorkflows = useMemo(() => {
    if (!searchTerm.trim()) return workflows;
    const q = searchTerm.toLowerCase().trim();
    return workflows.filter(wf => {
      const title = wf.title || wf.name || '';
      const desc = wf.description || wf.reasoning || '';
      return title.toLowerCase().includes(q) || desc.toLowerCase().includes(q);
    });
  }, [workflows, searchTerm]);

  // ========== Fetch Workflows ==========
  const fetchWorkflows = useCallback(async () => {
    if (!user) return;
    try {
      setWorkflowsLoading(true); setWorkflowsError(null);
      const { data, error } = await supabase.from('proposed_workflows').select('*')
        .eq('user_id', user.id).in('status', CONFIGURABLE_STATUSES)
        .order('strategic_priority', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false }).limit(20);
      if (error) throw error;
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("Error fetching workflows", err);
      setWorkflowsError("Error loading workflows");
    } finally { setWorkflowsLoading(false); }
  }, [user, supabase]);

  useEffect(() => {
    if (activeTab === 'workflows' && workflows.length === 0 && !workflowsLoading) fetchWorkflows();
  }, [activeTab, workflows.length, workflowsLoading, fetchWorkflows]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`palette-workflows-${user.id}`)
      .on('postgres_changes', 
        { event: '*', schema: 'public', table: 'proposed_workflows', filter: `user_id=eq.${user.id}` }, 
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const nw = payload.new as WorkflowData;
            if (CONFIGURABLE_STATUSES.includes(nw.status || '')) setWorkflows(prev => [nw, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            const uw = payload.new as WorkflowData;
            if (!CONFIGURABLE_STATUSES.includes(uw.status || '')) setWorkflows(prev => prev.filter(w => w.id !== uw.id));
            else setWorkflows(prev => prev.map(w => w.id === uw.id ? uw : w));
          } else if (payload.eventType === 'DELETE') {
            const did = (payload.old as any)?.id;
            if (did) setWorkflows(prev => prev.filter(w => w.id !== did));
          }
        }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user, supabase]);

  // ========== Handlers ==========
  const toggleSection = useCallback((section: string) => {
    setExpandedSections(prev => { const n = new Set(prev); n.has(section) ? n.delete(section) : n.add(section); return n; });
  }, []);

  const handleActionDragStart = useCallback((e: React.DragEvent, action: ExtractedAction, sourceNode: PaletteNode) => {
    const nodeData = paletteNodeToNodeData(sourceNode, action.presetParams);
    nodeData.displayName = action.displayName;
    const dragData = getNodeDragData(nodeData);
    e.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.dropEffect = 'copy';
    if (dragGhostRef.current) {
      const gl = dragGhostRef.current.querySelector('.ghost-label');
      if (gl) gl.textContent = action.displayName;
      dragGhostRef.current.style.display = 'flex';
      e.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => { if (dragGhostRef.current) dragGhostRef.current.style.display = 'none'; });
    }
    setDraggingItem(action.id);
  }, []);

  const handleNodeDragStart = useCallback((e: React.DragEvent, node: PaletteNode) => {
    const dragData = getNodeDragData(paletteNodeToNodeData(node));
    e.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.dropEffect = 'copy';
    if (dragGhostRef.current) {
      const gl = dragGhostRef.current.querySelector('.ghost-label');
      if (gl) gl.textContent = node.displayName;
      dragGhostRef.current.style.display = 'flex';
      e.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => { if (dragGhostRef.current) dragGhostRef.current.style.display = 'none'; });
    }
    setDraggingItem(node.name);
  }, []);

  const handleWorkflowDragStart = useCallback((e: React.DragEvent, workflow: WorkflowData) => {
    const dragData = getWorkflowDragData(workflow);
    e.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.dropEffect = 'copy';
    if (dragGhostRef.current) {
      const gl = dragGhostRef.current.querySelector('.ghost-label');
      if (gl) gl.textContent = workflow.title || workflow.name || 'Workflow';
      dragGhostRef.current.style.display = 'flex';
      dragGhostRef.current.classList.add(styles.workflowGhost);
      e.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      requestAnimationFrame(() => {
        if (dragGhostRef.current) { dragGhostRef.current.style.display = 'none'; dragGhostRef.current.classList.remove(styles.workflowGhost); }
      });
    }
    setDraggingItem(workflow.id);
  }, []);

  const handleDragEnd = useCallback(() => setDraggingItem(null), []);
  const handleActionClick = useCallback((action: ExtractedAction, sourceNode: PaletteNode) => {
    const nd = paletteNodeToNodeData(sourceNode, action.presetParams); nd.displayName = action.displayName; onAddNode(nd);
  }, [onAddNode]);
  const handleNodeClick = useCallback((node: PaletteNode) => { onAddNode(paletteNodeToNodeData(node)); }, [onAddNode]);
  const handleAppClick = useCallback((app: AppGroup) => { setSearchTerm(''); setCurrentView({ type: 'app-detail', app }); }, []);
  const handleBackClick = useCallback(() => { setSearchTerm(''); setCurrentView({ type: 'main' }); }, []);
  const handleWorkflowClick = useCallback((wf: WorkflowData) => { onAddWorkflow?.(getWorkflowDragData(wf)); }, [onAddWorkflow]);

  const renderTriggerIcon = (node: PaletteNode) => {
    const n = node.name.toLowerCase();
    if (n.includes('webhook')) return <Webhook size={18} />;
    if (n.includes('schedule') || n.includes('cron')) return <Clock size={18} />;
    if (n.includes('manual')) return <MousePointer size={18} />;
    return <Play size={18} />;
  };

  // ========== RENDER ==========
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
          <button className={styles.backButton} onClick={handleBackClick}><ChevronLeft size={18} /></button>
          <ServiceIcon nodeName={currentView.app.name} size={24} />
          <h3 className={styles.detailTitle}>{currentView.app.displayName}</h3>
        </div>
      )}

      {/* Tabs */}
      {currentView.type === 'main' && (
        <div className={styles.tabsContainer}>
          <button className={`${styles.tab} ${activeTab === 'nodes' ? styles.activeTab : ''}`} onClick={() => setActiveTab('nodes')}>
            <Zap size={14} /><span>Nodes</span>
          </button>
          <button className={`${styles.tab} ${activeTab === 'workflows' ? styles.activeTab : ''}`} onClick={() => setActiveTab('workflows')}>
            <Workflow size={14} /><span>Workflows</span>
            {workflows.length > 0 && <span className={styles.tabBadge}>{workflows.length}</span>}
          </button>
        </div>
      )}

      {/* Search */}
      <div className={styles.searchWrapper}>
        <Search size={16} className={styles.searchIcon} />
        <input type="text"
          placeholder={currentView.type === 'app-detail' ? `Search ${currentView.app.displayName} Actions...`
            : activeTab === 'nodes' ? "Search nodes..." : "Search workflows..."}
          value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className={styles.searchInput} />
      </div>

      {/* Content */}
      {activeTab === 'nodes' ? (
        currentView.type === 'main' ? (
          <div className={styles.nodeList}>

            {/* ── Core Triggers ── */}
            {filteredCoreTriggers.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <Zap size={14} className={styles.sectionIcon} /><span>Core Triggers</span>
                  <span className={styles.sectionCount}>{filteredCoreTriggers.length}</span>
                </div>
                <div className={styles.sectionContent}>
                  {filteredCoreTriggers.map((node) => (
                    <div key={node.name} draggable onDragStart={(e) => handleNodeDragStart(e, node)} onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)} className={`${styles.nodeItem} ${draggingItem === node.name ? styles.dragging : ''}`}>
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

            {/* ── 🧬 In-Suite Organism Nodes ── */}
            {filteredInSuiteNodes.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <Cpu size={14} className={styles.sectionIcon} /><span>Canvas Organism</span>
                  <span className={styles.sectionCount}>{filteredInSuiteNodes.length}</span>
                </div>
                <div className={styles.sectionContent}>
                  {filteredInSuiteNodes.map((node) => (
                    <div key={node.name} draggable onDragStart={(e) => handleNodeDragStart(e, node)} onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)}
                      className={`${styles.nodeItem} ${styles.inSuiteItem} ${draggingItem === node.name ? styles.dragging : ''}`}>
                      <div className={styles.dragHandle}><GripVertical size={12} /></div>
                      <div className={styles.nodeItemIcon}>
                        <span className={styles.inSuiteNodeIcon}>{IN_SUITE_ICONS[node.name] || '🧬'}</span>
                      </div>
                      <div className={styles.nodeItemContent}>
                        <div className={styles.nodeItemName}>{node.displayName}</div>
                        <div className={styles.nodeItemDescription}>{node.description}</div>
                      </div>
                      {node.isTrigger && <span className={styles.triggerBadge}><Zap size={10} /></span>}
                      <span className={styles.inSuiteBadge}>organism</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── Apps ── */}
            <div className={styles.section}>
              <div className={styles.sectionHeader}>
                <Settings size={14} className={styles.sectionIcon} /><span>Action in an app</span>
                <span className={styles.sectionCount}>{filteredAppGroups.length}</span>
              </div>
              <div className={styles.appList}>
                {filteredAppGroups.map((app) => (
                  <div key={app.name} className={styles.appItem} onClick={() => handleAppClick(app)}>
                    <div className={styles.appItemIcon}><ServiceIcon nodeName={app.name} size={22} /></div>
                    <div className={styles.appItemName}>{app.displayName}</div>
                    <ChevronRight size={16} className={styles.appItemArrow} />
                  </div>
                ))}
              </div>
            </div>

            {/* ── Helper/Utility ── */}
            {filteredHelperNodes.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <Settings size={14} className={styles.sectionIcon} /><span>Data &amp; Flow</span>
                  <span className={styles.sectionCount}>{filteredHelperNodes.length}</span>
                </div>
                <div className={styles.sectionContent}>
                  {filteredHelperNodes.map((node) => (
                    <div key={node.name} draggable onDragStart={(e) => handleNodeDragStart(e, node)} onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)} className={`${styles.nodeItem} ${draggingItem === node.name ? styles.dragging : ''}`}>
                      <div className={styles.dragHandle}><GripVertical size={12} /></div>
                      <div className={styles.nodeItemIcon}><ServiceIcon nodeName={node.name} size={18} fallbackIcon={<Settings size={18} />} /></div>
                      <div className={styles.nodeItemContent}>
                        <div className={styles.nodeItemName}>{node.displayName}</div>
                        <div className={styles.nodeItemDescription}>{node.description}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {filteredCoreTriggers.length === 0 && filteredInSuiteNodes.length === 0 && filteredAppGroups.length === 0 && filteredHelperNodes.length === 0 && (
              <div className={styles.emptyState}>
                <Zap size={32} /><p>No nodes found</p><span className={styles.emptyHint}>Try a different search term</span>
              </div>
            )}
          </div>
        ) : (
          /* APP DETAIL VIEW */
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
                          <div key={action.id} draggable
                            onDragStart={(e) => handleActionDragStart(e, action, currentView.app.actionNodes[0])}
                            onDragEnd={handleDragEnd}
                            onClick={() => handleActionClick(action, currentView.app.actionNodes[0])}
                            className={`${styles.actionItem} ${draggingItem === action.id ? styles.dragging : ''}`}>
                            <div className={styles.actionItemIcon}><ServiceIcon nodeName={currentView.app.name} size={16} /></div>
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
                      <div key={trigger.id} draggable
                        onDragStart={(e) => handleActionDragStart(e, trigger, currentView.app.triggerNodes[0])}
                        onDragEnd={handleDragEnd}
                        onClick={() => handleActionClick(trigger, currentView.app.triggerNodes[0])}
                        className={`${styles.actionItem} ${styles.triggerItem} ${draggingItem === trigger.id ? styles.dragging : ''}`}>
                        <div className={styles.actionItemIcon}><ServiceIcon nodeName={currentView.app.name} size={16} /></div>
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
        )
      ) : (
        /* WORKFLOWS TAB */
        <div className={styles.workflowList}>
          <div className={styles.workflowActions}>
            <button className={styles.refreshBtn} onClick={fetchWorkflows} disabled={workflowsLoading}>
              <RefreshCw size={14} className={workflowsLoading ? styles.spinning : ''} /><span>Refresh</span>
            </button>
          </div>
          {workflowsLoading && workflows.length === 0 && (
            <div className={styles.loadingState}><Loader2 size={24} className={styles.spinner} /><span>Loading workflows...</span></div>
          )}
          {workflowsError && (<div className={styles.errorState}><span>⚠️ {workflowsError}</span><button onClick={fetchWorkflows}>Retry</button></div>)}
          {!workflowsLoading && !workflowsError && filteredWorkflows.length > 0 && (
            <div className={styles.workflowItems}>
              {filteredWorkflows.map((wf) => (
                <WorkflowPaletteItem key={wf.id} workflow={wf} isDragging={draggingItem === wf.id}
                  onDragStart={handleWorkflowDragStart} onDragEnd={handleDragEnd} onClick={handleWorkflowClick} />
              ))}
            </div>
          )}
          {!workflowsLoading && !workflowsError && filteredWorkflows.length === 0 && (
            <div className={styles.emptyState}><Inbox size={32} />
              <p>{workflows.length > 0 ? 'No workflows match your search' : 'No workflows to configure'}</p>
              <span className={styles.emptyHint}>{workflows.length > 0 ? 'Try a different search term' : 'AI-generated workflows will appear here.'}</span>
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