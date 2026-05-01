// ═══════════════════════════════════════════════════════════════════
// ConnectorPicker.tsx — Mini node palette for third-party app actions
// Used in the Connector tab of the Action Type wizard.
// Two-level navigation: App grid → App detail (action groups)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { NodeRegistry, type PaletteNode } from '@/lib/canvas';
import {
  extractServiceFromNodeName,
  getServiceIconUrl,
} from '@/lib/nodes/service-utils';
import {
  deriveContractFromOperation,
  resolveActionSupportedContracts,
} from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';
import s from './connectorpicker.module.css';

// Fase 8.7 — reconcile el contract derivado de la operation con lo
// que el service realmente soporta. Si el default derivado no está
// en supportedContracts, usa el primero de la lista como fallback.
// Garantiza que el wizard ofrezca un contract válido desde el arranque
// (crítico para governed: Redis/Kafka deben skip mapping por default).
function reconcileContract(
  derived:  Contract,
  supported: readonly Contract[] | undefined,
): Contract {
  if (!supported || supported.length === 0) return derived;
  if (supported.includes(derived)) return derived;
  return supported[0];
}

// Fase 8.8 — calcula el default contract para una operation aplicando
// la cadena de precedencia:
//   1. defaultContractPerOperation[opKey]  — override explícito del service
//   2. deriveContractFromOperation(op)     — heurística global read/write/upsert
//   3. reconcileContract                   — si el elegido no está en supportedContracts
function resolveInitialContract(
  resource:  string | undefined,
  operation: string,
  overrides: Record<string, string> | undefined,
  supported: Contract[] | undefined,
): Contract {
  const opKey = resource ? `${resource}:${operation}` : `:${operation}`;
  const explicit = overrides?.[opKey];
  const candidate: Contract = (explicit as Contract | undefined)
    ?? deriveContractFromOperation(operation);
  return reconcileContract(candidate, supported);
}

// ============================================================================
// TYPES
// ============================================================================

interface NodePropertyOption {
  name?: string;
  value: string;
  description?: string;
  action?: string;
}

interface ExtractedAction {
  id: string;
  displayName: string;
  description: string;
  resource?: string;
  operation?: string;
  /** Fase 8.5 — derived from operation at extraction time. UI may
   *  show as a hint; the user can override in the mapping step. */
  contract: Contract;
  /** Fase 9 — the set of contracts this action is allowed to take.
   *  Computed from the executor's declared default + the service's
   *  supportedContracts. Usually a singleton (the canonical contract
   *  of the action); longer lists are only justified for polymorphic
   *  actions, which should typically be `governed` instead. */
  supportedContracts?: readonly Contract[];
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
  extractedActions: ActionGroup[];
  totalActions: number;
}

export interface ConnectorSelection {
  app: { name: string; displayName: string; icon: string | null };
  action: ExtractedAction;
  sourceNodeName: string;
}

interface ConnectorPickerProps {
  onSelect?: (selection: ConnectorSelection) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

const CORE_TRIGGER_NAMES = [
  'manualTrigger', 'scheduleTrigger', 'webhook', 'webhookTrigger',
  'executeWorkflowTrigger', 'errorTrigger', 'startTrigger',
  'formTrigger', 'chatTrigger',
];

const HELPER_NODE_NAMES = [
  'set', 'code', 'function', 'functionItem', 'if', 'switch', 'merge',
  'splitInBatches', 'loop', 'wait', 'noOp', 'executeWorkflow',
  'respondToWebhook', 'filter', 'sort', 'limit', 'aggregate',
  'removeDuplicates', 'itemLists', 'summarize', 'compareDatasets',
  'html', 'markdown', 'xml', 'convertToFile', 'extractFromFile',
  'spreadsheetFile', 'readPdf', 'crypto', 'dateTime', 'httpRequest',
  'stickyNote', 'debug',
];

function isCoreTrigger(node: PaletteNode): boolean {
  return CORE_TRIGGER_NAMES.some(n =>
    node.name.toLowerCase().includes(n.toLowerCase()));
}

function isHelperNode(node: PaletteNode): boolean {
  return HELPER_NODE_NAMES.some(n =>
    node.name.toLowerCase().includes(n.toLowerCase()));
}

function getAppKey(node: PaletteNode): string {
  const service = extractServiceFromNodeName(node.name);
  if (service) return service;
  return node.name.replace(/Trigger$/, '').replace(/Action$/, '').replace(/Node$/, '').toLowerCase();
}

function capitalizeFirst(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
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

function isNodePropertyOption(item: unknown): item is NodePropertyOption {
  return typeof item === 'object' && item !== null && 'value' in item &&
    typeof (item as NodePropertyOption).value === 'string';
}
function getOptionValue(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.value : undefined; }
function getOptionName(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.name : undefined; }
function getOptionDescription(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.description : undefined; }
function getOptionAction(o: unknown): string | undefined { return isNodePropertyOption(o) ? o.action : undefined; }

const OPERATION_PROP_NAMES = ['operation', 'action', 'method'];

function extractActionsFromNode(
  node: PaletteNode,
  serviceContracts: Record<string, Contract[]>,
  serviceDefaults:  Record<string, Record<string, string>>,
): ActionGroup[] {
  const fullNode = NodeRegistry.getByName(node.name);
  if (!fullNode?.properties) return [];
  const properties = fullNode.properties;
  const actionGroups: ActionGroup[] = [];

  // Fase 8.7/8.8 — lookup supportedContracts + defaultContractPerOperation
  // por service key. El node.name viene como 'n8n-nodes-base.redis' /
  // 'n8n-nodes-base.kafka' / etc.; normalizamos a la última parte después
  // del punto (lowercase) para matchear el executorMap key (mismo patrón
  // que resolveExecutorKey en registry.ts server-side).
  const serviceKey = (() => {
    const raw = node.name.toLowerCase();
    if (!raw.includes('.')) return raw;
    const parts = raw.split('.');
    return parts[parts.length - 1];
  })();
  const supported = serviceContracts[serviceKey];
  const overrides = serviceDefaults[serviceKey];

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
          contract:   resolveInitialContract(undefined, opValue, overrides, supported),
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
        contract: resolveInitialContract(resourceValue, opValue, overrides, supported),
        presetParams: { resource: resourceValue, [operationProp.name]: opValue },
      });
    }
    if (actions.length > 0)
      actionGroups.push({ resource: resourceValue, displayName: `${resourceName}`, actions });
  }
  return actionGroups;
}

// ============================================================================
// SERVICE ICON
// ============================================================================

function ServiceIcon({ nodeName, size = 24 }: { nodeName: string; size?: number }) {
  const [imgError, setImgError] = useState(false);
  const iconUrl = useMemo(() => getServiceIconUrl(nodeName), [nodeName]);
  if (iconUrl && !imgError)
    return <img src={iconUrl} alt={nodeName} width={size} height={size}
      onError={() => setImgError(true)} style={{ objectFit: 'contain' }} />;
  return (
    <span className={s.initialIcon} style={{ width: size, height: size, fontSize: size * 0.45 }}>
      {nodeName.charAt(0).toUpperCase()}
    </span>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

type ViewState =
  | { type: 'grid' }
  | { type: 'detail'; app: AppGroup };

export default function ConnectorPicker({ onSelect }: ConnectorPickerProps) {
  const [view, setView] = useState<ViewState>({ type: 'grid' });
  const [search, setSearch] = useState('');
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  // Fase 8.7/8.8 — maps fetched once at mount:
  //   serviceContracts — { service: Contract[] } (supportedContracts)
  //   serviceDefaults  — { service: { 'resource:op': Contract } } (per-op override)
  // Ambos drivean el contract default de cada action extraída, respetando
  // la cadena de precedencia definida en resolveInitialContract.
  const [serviceContracts, setServiceContracts] = useState<Record<string, Contract[]>>({});
  const [serviceDefaults,  setServiceDefaults]  = useState<Record<string, Record<string, string>>>({});
  useEffect(() => {
    let cancelled = false;
    fetch('/api/executors/contracts', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled || !data) return;
        if (data.contracts) setServiceContracts(data.contracts);
        if (data.defaults)  setServiceDefaults(data.defaults);
      })
      .catch(() => { /* silent — falls back to derived default */ });
    return () => { cancelled = true; };
  }, []);

  // ── Build app groups (third-party action nodes only) ──
  const appGroups = useMemo(() => {
    const paletteGroups = NodeRegistry.getGroupedForPalette();
    const allNodes = paletteGroups.flatMap(g => g.nodes);
    const appMap = new Map<string, AppGroup>();

    allNodes.forEach(node => {
      if (node.isTrigger) return;
      if (node.isInSuite) return;
      if (isCoreTrigger(node) || isHelperNode(node)) return;

      const appKey = getAppKey(node);
      if (!appMap.has(appKey)) {
        appMap.set(appKey, {
          name: appKey,
          displayName: node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, ''),
          icon: getServiceIconUrl(node.name),
          actionNodes: [],
          extractedActions: [],
          totalActions: 0,
        });
      }
      const group = appMap.get(appKey)!;
      const cleanName = node.displayName.replace(/ Trigger$/, '').replace(/ Action$/, '');
      if (cleanName.length > 2 && cleanName.length < group.displayName.length) group.displayName = cleanName;

      group.actionNodes.push(node);
      const ext = extractActionsFromNode(node, serviceContracts, serviceDefaults);
      group.extractedActions.push(...ext);
      group.totalActions = group.extractedActions.reduce((acc, g) => acc + g.actions.length, 0);
    });

    return Array.from(appMap.values())
      .filter(app => app.totalActions > 0)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [serviceContracts, serviceDefaults]);

  // ── Filtered lists ──
  const filteredApps = useMemo(() => {
    if (!search.trim()) return appGroups;
    const q = search.toLowerCase().trim();
    return appGroups.filter(a =>
      a.displayName.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
  }, [appGroups, search]);

  const filteredActions = useMemo(() => {
    if (view.type !== 'detail') return [];
    const groups = view.app.extractedActions;
    if (!search.trim()) return groups;
    const q = search.toLowerCase().trim();
    return groups
      .map(g => ({
        ...g,
        actions: g.actions.filter(a =>
          a.displayName.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q)),
      }))
      .filter(g => g.actions.length > 0);
  }, [view, search]);

  // ── Handlers ──
  const handleAppClick = useCallback((app: AppGroup) => {
    setSearch('');
    setSelectedActionId(null);
    const allResources = new Set(app.extractedActions.map(g => g.resource));
    setExpandedGroups(allResources);
    setView({ type: 'detail', app });
  }, []);

  const handleBack = useCallback(() => {
    setSearch('');
    setSelectedActionId(null);
    setView({ type: 'grid' });
  }, []);

  const handleActionClick = useCallback((action: ExtractedAction, app: AppGroup) => {
    setSelectedActionId(action.id);

    // Fase 9 — re-resolve contract at click-time.  The action's cached
    // contract may have been computed before the /api/executors/contracts
    // fetch had resolved (empty `serviceContracts` in the initial render),
    // which caused reconcileContract to skip and return the heuristic
    // candidate instead of clamping to the service's `supportedContracts`.
    // Symptom: governed-only services (git, redis, …) showed up as
    // 'reciprocal' and the wizard failed to skip the mapping step.
    const sourceName = (app.actionNodes[0]?.name ?? app.name).toLowerCase();
    const serviceKey = sourceName.includes('.')
      ? sourceName.split('.').pop()!
      : sourceName;
    const supported = serviceContracts[serviceKey];
    const overrides = serviceDefaults[serviceKey];
    const freshContract = resolveInitialContract(
      action.resource,
      action.operation ?? '',
      overrides,
      supported,
    );
    const actionSupported = resolveActionSupportedContracts(freshContract, supported);

    onSelect?.({
      app: { name: app.name, displayName: app.displayName, icon: app.icon },
      action: { ...action, contract: freshContract, supportedContracts: actionSupported },
      sourceNodeName: app.actionNodes[0]?.name ?? app.name,
    });
  }, [onSelect, serviceContracts, serviceDefaults]);

  const toggleGroup = useCallback((resource: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      next.has(resource) ? next.delete(resource) : next.add(resource);
      return next;
    });
  }, []);

  // ── Render ──
  return (
    <div className={s.root}>
      {/* Header */}
      {view.type === 'detail' ? (
        <div className={s.detailHeader}>
          <button className={s.backBtn} onClick={handleBack} type="button">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <span className={s.detailIcon}>
            <ServiceIcon nodeName={view.app.name} size={22} />
          </span>
          <span className={s.detailName}>{view.app.displayName}</span>
          <span className={s.detailBadge}>{view.app.totalActions} action{view.app.totalActions !== 1 ? 's' : ''}</span>
        </div>
      ) : (
        <div className={s.gridHeader}>
          <span className={s.gridTitle}>Choose an app</span>
          <span className={s.gridCount}>{appGroups.length} apps</span>
        </div>
      )}

      {/* Search */}
      <div className={s.searchWrap}>
        <svg className={s.searchIcon} width="15" height="15" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          className={s.searchInput}
          placeholder={view.type === 'detail' ? `Search ${view.app.displayName} actions…` : 'Search apps…'}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {search && (
          <button className={s.searchClear} onClick={() => setSearch('')} type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      {/* Content */}
      <div className={s.content}>
        {view.type === 'grid' ? (
          /* ── App Grid ── */
          filteredApps.length > 0 ? (
            <div className={s.appGrid}>
              {filteredApps.map(app => (
                <div key={app.name} className={s.appCard} onClick={() => handleAppClick(app)}>
                  <span className={s.appIcon}>
                    <ServiceIcon nodeName={app.name} size={24} />
                  </span>
                  <div className={s.appInfo}>
                    <span className={s.appName}>{app.displayName}</span>
                    <span className={s.appActions}>{app.totalActions} action{app.totalActions !== 1 ? 's' : ''}</span>
                  </div>
                  <svg className={s.appArrow} width="14" height="14" viewBox="0 0 24 24"
                    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </div>
              ))}
            </div>
          ) : (
            <div className={s.empty}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <span>No apps found</span>
            </div>
          )
        ) : (
          /* ── App Detail: Action Groups ── */
          filteredActions.length > 0 ? (
            <div className={s.actionList}>
              {filteredActions.map(group => (
                <div key={group.resource} className={s.actionGroup}>
                  <button
                    className={s.groupHeader}
                    type="button"
                    onClick={() => toggleGroup(group.resource)}
                  >
                    <svg
                      className={`${s.groupChevron} ${expandedGroups.has(group.resource) ? s.groupChevronOpen : ''}`}
                      width="14" height="14" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                    >
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                    <span className={s.groupName}>{group.displayName}</span>
                    <span className={s.groupCount}>{group.actions.length}</span>
                  </button>
                  {expandedGroups.has(group.resource) && (
                    <div className={s.groupActions}>
                      {group.actions.map(action => (
                        <div
                          key={action.id}
                          className={`${s.actionRow} ${selectedActionId === action.id ? s.actionRowSelected : ''}`}
                          onClick={() => handleActionClick(action, view.app)}
                        >
                          <span className={s.actionIcon}>
                            <ServiceIcon nodeName={view.app.name} size={16} />
                          </span>
                          <span className={s.actionName}>{action.displayName}</span>
                          {selectedActionId === action.id && (
                            <svg className={s.actionCheck} width="14" height="14" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className={s.empty}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <span>No actions found</span>
            </div>
          )
        )}
      </div>
    </div>
  );
}
