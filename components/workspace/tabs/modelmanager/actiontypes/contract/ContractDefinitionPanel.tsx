// components/workspace/tabs/modelmanager/actiontypes/contract/ContractDefinitionPanel.tsx
// Step 2 — Forge del contrato.
// Calco visual y funcional del NodePropertiesPanel del workflow builder.
// Diferencias respecto al original:
//   - LEFT  → lista de propiedades del Object Type del action_type
//   - RIGHT → placeholder del handshake (capa de contrato — siguiente iteración)
//   - CENTER, header, credentials, hooks, upgrade banner → idénticos.

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import type { Node } from 'reactflow';
import { Sparkles, ArrowRight } from 'lucide-react';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';

import { NodeRegistry } from '@/lib/canvas';
import type {
  INodeProperties,
  TriggerPanelDefinition,
} from '@/lib/canvas/types/index';

type INodeTypeDescription = any;

import { resolveServiceType } from '@/lib/executors/normalize';

import { useNodeExecution } from '@/hooks/useNodeExecution';
import { useCredentials } from '@/hooks/useCredentials';
import { useDarkMode } from '@/context/DarkModeContext';

// Reuso de los mismos sub-componentes del NodePropertiesPanel original.
import { NodePanelHeader } from '@/components/dashboard/canvas/NodePropertiesPanel/components/NodePanelHeader';
import { WebhookPanel } from '@/components/dashboard/canvas/NodePropertiesPanel/components/WebhookPanel';
import { NodeSettings } from '@/components/dashboard/canvas/NodePropertiesPanel/components/NodeSettings';
import ActionTypePanel from '@/components/dashboard/canvas/NodePropertiesPanel/components/ActionTypePanel';
import ContractDiffModal from '@/components/workspace/tabs/modelmanager/actiontypes/detail/ContractDiffModal';

import HandshakeView from './handshake/HandshakeView';
import DiscoveryStep from './handshake/DiscoveryStep';
import {
  emptyServiceSchemaSnapshot,
  legacyToHandshakeDraftValue,
  type HandshakeBodyLike,
  type HandshakeDraftHeader,
} from './handshake/HandshakeView.helpers';
import type {
  HandshakeContract as HandshakeContractType,
  ServiceSchemaSnapshot,
} from '@/lib/handshake/types';
import type { HandshakeDraftValue } from './handshake/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';

import styles from './ContractDefinitionPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ContractDefinitionPanelProps {
  node: Node;
  onClose: () => void;
  onUpdateNode: (nodeId: string, data: Partial<any>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  /**
   * Override del modo oscuro. Si no se pasa, se toma del DarkModeContext.
   * Se mantiene como prop opcional por backwards-compat con el workflow
   * builder, que ya lo pasa explícitamente.
   */
  darkMode?: boolean;
  readOnly?: boolean;
  /**
   * Override del Object Type a mostrar en la columna izquierda.
   * Necesario cuando se usa desde el wizard (no hay action_type record
   * todavía) — el OT lo aporta la ot-slot del MappingCanvas.
   * Si está presente, tiene prioridad sobre el target_object_type_id
   * del actionTypeRecord.
   */
  objectTypeIdOverride?: string | null;
  /**
   * Override del contract type ('reciprocal' | 'inbound' | 'outbound' | etc.).
   * Necesario en el wizard donde el contract vive en el state del
   * MappingCanvas (no en el action-slot.data). Si está presente, gana
   * sobre cualquier resolución vía actionTypeRecord.
   */
  contractOverride?: string | null;
  /**
   * Override de service/resource/operation. En el wizard vienen del
   * action-slot data; en el detail view vendrían del actionTypeRecord.
   * Para MVP los pasamos siempre desde el caller — más explícito y
   * evita ambigüedad sobre la fuente.
   */
  serviceOverride?:   string | null;
  resourceOverride?:  string | null;
  operationOverride?: string | null;
}

interface ObjectTypeProperty {
  id: string;
  column_name: string;
  display_name: string | null;
  data_type: string | null;
  role: string | null;
  enabled?: boolean;
  sort_order?: number;
}

interface ObjectTypeRecord {
  id: string;
  name: string;
  plural_name?: string | null;
  icon?: string | null;
  color?: string | null;
  primary_key_column?: string | null;
  title_column?: string | null;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function ContractDefinitionPanel({
  node,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  darkMode: darkModeProp,
  readOnly = false,
  objectTypeIdOverride = null,
  contractOverride = null,
  serviceOverride = null,
  resourceOverride = null,
  operationOverride = null,
}: ContractDefinitionPanelProps) {
  // ============ Dark Mode (context > prop override) ============
  // El panel se monta dentro del MappingCanvas, que no le pasa darkMode.
  // Antes quedaba siempre en light aunque el theme global estuviera dark.
  // Ahora subscribimos al context para que el panel + el modal de
  // credenciales hereden el theme automáticamente. El prop sigue siendo
  // soportado como override (workflow builder lo pasa explícitamente).
  const { darkMode: darkModeCtx } = useDarkMode();
  const darkMode = darkModeProp ?? darkModeCtx;

  // ============ State ============
  const modalRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // ============ Action Type Record ============
  const actionTypeId = useMemo((): string | null => {
    const nodeName: string = node.data?.nodeName || '';
    if (!nodeName.startsWith('actiontype.')) return null;
    return node.data?.parameters?.actionTypeId
      ?? node.data?.params?.actionTypeId
      ?? nodeName.slice('actiontype.'.length);
  }, [node.data?.nodeName, node.data?.parameters?.actionTypeId, node.data?.params?.actionTypeId]);

  const [actionTypeRecord, setActionTypeRecord] = useState<any | null>(null);
  useEffect(() => {
    if (!actionTypeId) { setActionTypeRecord(null); return; }
    let cancelled = false;
    fetch(`/api/actiontypes?id=${actionTypeId}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!cancelled) setActionTypeRecord(d?.actionType || null); })
      .catch(() => { if (!cancelled) setActionTypeRecord(null); });
    return () => { cancelled = true; };
  }, [actionTypeId]);

  // ============ Object Type (target) + Properties ============
  // Prioridad: override (wizard) > target del actionTypeRecord (detail view).
  const targetObjectTypeId = useMemo((): string | null => {
    return objectTypeIdOverride ?? actionTypeRecord?.target_object_type_id ?? null;
  }, [objectTypeIdOverride, actionTypeRecord?.target_object_type_id]);

  // ============ Effective service / resource / operation / contract ============
  // Mismo patrón de override que objectTypeIdOverride: prop > node.data > record.
  const effectiveService = useMemo((): string => {
    if (serviceOverride) return serviceOverride;
    return (node.data as any)?.service
        ?? actionTypeRecord?.config?.service
        ?? '';
  }, [serviceOverride, node.data, actionTypeRecord?.config?.service]);

  const effectiveResource = useMemo((): string => {
    if (resourceOverride) return resourceOverride;
    return (node.data as any)?.resource
        ?? actionTypeRecord?.config?.resource
        ?? '';
  }, [resourceOverride, node.data, actionTypeRecord?.config?.resource]);

  const effectiveOperation = useMemo((): string => {
    if (operationOverride) return operationOverride;
    return (node.data as any)?.operation
        ?? actionTypeRecord?.operation
        ?? '';
  }, [operationOverride, node.data, actionTypeRecord?.operation]);

  const effectiveContract = useMemo((): string => {
    if (contractOverride) return contractOverride;
    return actionTypeRecord?.contract ?? '';
  }, [contractOverride, actionTypeRecord?.contract]);

  // ============ Handshake state ============
  //
  // Vive en `node.data.handshake` como `HandshakeDraftValue` canonical
  // (Fase 6.4). Antes de Fase 6.4 era el legacy `HandshakeContract`
  // body — al leer aplicamos `legacyToHandshakeDraftValue` que detecta
  // ambas shapes y produce canonical, así un draft viejo se promueve
  // sin migration runtime adicional.
  //
  // Tres slices interactúan:
  //   · `handshakeValue` (canonical)         — body editable + header
  //   · `discoveryParams` (`node.data.discoveryParams`) — locator picker state
  //   · `serviceSchemaSnapshot` vive DENTRO de handshakeValue
  //
  // Persist:
  //   onUpdateNode(node.id, { handshake: nextDraftValue, discoveryParams: ... })

  const handshakeHeader: HandshakeDraftHeader = useMemo(() => {
    const snap = (node.data as any)?.handshake?.serviceSchemaSnapshot
              ?? (node.data as any)?.serviceSchemaSnapshot
              ?? emptyServiceSchemaSnapshot(effectiveService);
    return {
      actionTypeId: actionTypeId ?? '',
      workspaceId:  (actionTypeRecord as any)?.workspace_id ?? '',
      objectTypeId: targetObjectTypeId ?? '',
      contract:     (effectiveContract || 'reciprocal') as HandshakeContractType,
      service:      effectiveService,
      resource:     effectiveResource,
      operation:    effectiveOperation,
      serviceSchemaSnapshot: snap as ServiceSchemaSnapshot,
    };
  }, [
    actionTypeId, actionTypeRecord, targetObjectTypeId,
    effectiveContract, effectiveService, effectiveResource, effectiveOperation,
    node.data,
  ]);

  const handshakeValue: HandshakeDraftValue = useMemo(() => {
    const stored = (node.data as any)?.handshake;
    const body: HandshakeBodyLike = stored && typeof stored === 'object'
      ? (stored as HandshakeBodyLike)
      : {};
    return legacyToHandshakeDraftValue(body, handshakeHeader);
  }, [node.data, handshakeHeader]);

  const handleHandshakeChange = useCallback((next: HandshakeDraftValue) => {
    if (readOnly) return;
    onUpdateNode(node.id, { handshake: next });
  }, [node.id, onUpdateNode, readOnly]);

  // ─── Discovery step state (Fase 6.3 wiring) ─────────────────────
  // Locator params (in-progress UI state) vive en node.data.discoveryParams,
  // separado del handshake — son input al discoverSchema, no parte del draft.

  const discoveryParams: AdapterDiscoveryParams = useMemo(() => {
    const stored = (node.data as any)?.discoveryParams;
    return (stored && typeof stored === 'object') ? stored : {};
  }, [node.data]);

  const handleDiscoveryParamsChange = useCallback((next: AdapterDiscoveryParams) => {
    if (readOnly) return;
    onUpdateNode(node.id, { discoveryParams: next });
  }, [node.id, onUpdateNode, readOnly]);

  const handleSnapshotChange = useCallback((next: ServiceSchemaSnapshot | null) => {
    if (readOnly) return;
    onUpdateNode(node.id, {
      handshake: {
        ...handshakeValue,
        serviceSchemaSnapshot: next ?? emptyServiceSchemaSnapshot(effectiveService),
      },
    });
  }, [readOnly, onUpdateNode, node.id, handshakeValue, effectiveService]);

  // El credentialId vivirá en el credentials context. Hasta que la
  // Fase 6.6 polish wire `getCredentialIdFor`, leemos un fallback de
  // node.data.credentialId si el caller lo provisó.
  const discoveryCredentialId: string | null =
    typeof (node.data as any)?.credentialId === 'string'
      ? (node.data as any).credentialId
      : null;

  // Snapshot real (no placeholder) — usado para gating del DiscoveryStep.
  const activeSnapshot: ServiceSchemaSnapshot | null =
    handshakeValue.serviceSchemaSnapshot.version === 'unknown'
      ? null
      : handshakeValue.serviceSchemaSnapshot;

  const [objectType, setObjectType] = useState<ObjectTypeRecord | null>(null);
  const [otProperties, setOtProperties] = useState<ObjectTypeProperty[]>([]);
  const [otLoading, setOtLoading] = useState(false);

  useEffect(() => {
    if (!targetObjectTypeId) {
      setObjectType(null);
      setOtProperties([]);
      return;
    }
    let cancelled = false;
    setOtLoading(true);
    fetch(`/api/model?objectTypeId=${targetObjectTypeId}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (cancelled) return;
        setObjectType(d?.objectType ?? null);
        setOtProperties(Array.isArray(d?.properties) ? d.properties : []);
      })
      .catch(() => {
        if (!cancelled) {
          setObjectType(null);
          setOtProperties([]);
        }
      })
      .finally(() => { if (!cancelled) setOtLoading(false); });
    return () => { cancelled = true; };
  }, [targetObjectTypeId]);

  // ============ Upgrade flow (staleness detection) ============
  const pinnedVersionId     = typeof node.data?.actionTypeVersionId     === 'string' ? node.data.actionTypeVersionId     : null;
  const pinnedVersionNumber = typeof node.data?.actionTypeVersionNumber === 'number' ? node.data.actionTypeVersionNumber : null;
  const currentVersionId     = typeof actionTypeRecord?.current_version_id     === 'string' ? actionTypeRecord.current_version_id     : null;
  const currentVersionNumber = typeof actionTypeRecord?.current_version_number === 'number' ? actionTypeRecord.current_version_number : null;

  const isStale =
    !!actionTypeId
    && pinnedVersionNumber !== null
    && currentVersionNumber !== null
    && pinnedVersionId !== currentVersionId
    && pinnedVersionNumber < currentVersionNumber;

  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const handleApplyUpgrade = useCallback(() => {
    if (!isStale || !currentVersionId || currentVersionNumber === null) return;
    onUpdateNode(node.id, {
      actionTypeVersionId:     currentVersionId,
      actionTypeVersionNumber: currentVersionNumber,
    });
  }, [isStale, currentVersionId, currentVersionNumber, node.id, onUpdateNode]);

  // ============ Node Definition ============
  const nodeDefinition = useMemo((): INodeTypeDescription | null => {
    if (actionTypeRecord?.config?.sourceNodeName) {
      const byService = NodeRegistry.getByName(actionTypeRecord.config.sourceNodeName);
      if (byService) return byService;
    }

    const possibleNames = [
      node.data?.nodeName,
      node.data?.type,
      node.type,
      node.data?.name,
    ].filter(Boolean);

    for (const name of possibleNames) {
      if (!name) continue;
      const definition = NodeRegistry.getByName(name);
      if (definition) return definition;
    }

    const searchName = possibleNames[0];
    if (searchName) {
      const bySearch = NodeRegistry.search({ query: searchName, limit: 1 });
      if (bySearch.length > 0) return bySearch[0];
    }

    return null;
  }, [actionTypeRecord, node.data?.nodeName, node.data?.type, node.type, node.data?.name]);

  // ============ Service Type (via credential-map) ============
  const serviceType = useMemo(() => {
    if (!nodeDefinition?.name) return '';
    return resolveServiceType(nodeDefinition.name);
  }, [nodeDefinition]);

  // ============ Hooks de Ejecución y Credenciales ============
  const {
    state: executionState,
    execute,
    reset: resetExecution,
    isExecuting
  } = useNodeExecution();

  const {
    hasCredentialsFor,
    fetchCredentials
  } = useCredentials({
    serviceType,
    autoFetch: !!serviceType,
  });

  // ============ Computed ============
  const isTriggerNode = useMemo(() => {
    if (!nodeDefinition) return false;
    return nodeDefinition.group?.includes('trigger') ?? false;
  }, [nodeDefinition]);

  const isAINode = useMemo(() => {
    if (!nodeDefinition) return false;
    return NodeRegistry.getNodeCategory(nodeDefinition) === 'ai';
  }, [nodeDefinition]);

  const triggerPanelConfig = useMemo((): TriggerPanelDefinition | Record<string, any> | null => {
    if (!nodeDefinition || !isTriggerNode) return null;
    const panel = nodeDefinition.triggerPanel;
    if (typeof panel === 'boolean') return panel ? {} : null;
    return panel || null;
  }, [nodeDefinition, isTriggerNode]);

  // ============ Webhook Detection ============
  const isWebhookNode = useMemo(() => {
    const name = (nodeDefinition?.name || '').toLowerCase();
    return name.includes('webhook');
  }, [nodeDefinition]);

  const [isWebhookListening, setIsWebhookListening] = useState(false);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const showTriggerPanel = isTriggerNode && triggerPanelConfig !== null && !isWebhookNode;
  const hasInputPanel = !isTriggerNode || showTriggerPanel;

  const parameters = useMemo(() => {
    return node.data?.parameters || node.data?.params || {};
  }, [node.data?.parameters, node.data?.params]);

  const defaultValues = useMemo(() => {
    if (!nodeDefinition?.properties) return {};

    const defaults: Record<string, any> = {};
    nodeDefinition.properties.forEach((prop: any) => {
      if (prop.default === undefined) return;
      if (prop.name in defaults && prop.displayOptions) {
        const show = prop.displayOptions.show;
        if (show) {
          const visible = Object.entries(show).every(([key, conds]: [string, any]) => {
            const cur = defaults[key];
            return conds?.some((c: any) => cur === c);
          });
          if (!visible) return;
        }
      }
      defaults[prop.name] = prop.default;
    });
    return defaults;
  }, [nodeDefinition]);

  const effectiveParameters = useMemo(() => {
    const merged = { ...defaultValues, ...parameters };
    if (Array.isArray(merged.httpMethod) && !merged.multipleMethods) {
      merged.httpMethod = merged.httpMethod[0] || 'GET';
    }
    return merged;
  }, [defaultValues, parameters]);

  const webhookPath = useMemo(() => {
    return effectiveParameters.path || '';
  }, [effectiveParameters]);

  useEffect(() => {
    if (isWebhookNode && !webhookPath) {
      const uuid = crypto.randomUUID();
      const newParams = { ...effectiveParameters, path: uuid };
      onUpdateNode(node.id, { parameters: newParams, params: newParams });
    }
  }, [isWebhookNode, webhookPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const webhookHttpMethod = useMemo(() => {
    return effectiveParameters.httpMethod || 'GET';
  }, [effectiveParameters]);

  useEffect(() => {
    if (!isWebhookListening || !webhookPath) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/webhook-test/${webhookPath}?poll=true`);
        const data = await res.json();
        if (data.event) {
          setIsWebhookListening(false);
          const outputData = [data.event];
          onUpdateNode(node.id, {
            lastOutput: outputData,
            lastOutputStatus: 'success',
            lastOutputError: undefined,
            lastOutputTimestamp: Date.now(),
            execution: { status: 'success', running: false },
          });
          toast.success('Webhook event received!', {
            description: `${data.event.method} request captured`,
          });
        }
      } catch {
        // Silent — poll will retry
      }
    };

    pollIntervalRef.current = setInterval(poll, 1500);
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [isWebhookListening, webhookPath, node.id, onUpdateNode]);

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, []);

  const handleStartListening = useCallback(() => {
    setIsWebhookListening(true);
  }, []);

  const handleStopListening = useCallback(() => {
    setIsWebhookListening(false);
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
  }, []);

  const activeCredentials = useMemo(() => {
    const allCreds = nodeDefinition?.credentials || [];
    return allCreds.filter((cred: any) => {
      const displayOpts = cred.displayOptions;
      if (!displayOpts) return true;
      if (displayOpts.show) {
        for (const [key, conditions] of Object.entries(displayOpts.show)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          if (currentValue === undefined && conditionsArray?.length > 0) return false;
          if (!conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }
      if (displayOpts.hide) {
        for (const [key, conditions] of Object.entries(displayOpts.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          if (conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }
      return true;
    });
  }, [nodeDefinition, effectiveParameters]);
  const needsCredentials = activeCredentials.length > 0;
  const hasCredentials = hasCredentialsFor(serviceType);

  // ============ Visible Properties (n8n schema) ============
  const visibleProperties = useMemo((): INodeProperties[] => {
    if (!nodeDefinition || !nodeDefinition.properties) return [];

    const seenNames = new Set<string>();

    return nodeDefinition.properties.filter((prop: any) => {
      const displayOptions = prop.displayOptions;

      if (displayOptions?.show) {
        for (const [key, conditions] of Object.entries(displayOptions.show)) {
          if (key.startsWith('@')) continue;

          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];

          if (currentValue === undefined && conditionsArray?.length > 0) {
            return false;
          }

          if (!conditionsArray?.some((c: any) => currentValue === c)) {
            return false;
          }
        }
      }

      if (displayOptions?.hide) {
        for (const [key, conditions] of Object.entries(displayOptions.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];

          if (conditionsArray?.some((c: any) => currentValue === c)) {
            return false;
          }
        }
      }

      if (seenNames.has(prop.name)) return false;
      seenNames.add(prop.name);

      return true;
    });
  }, [nodeDefinition, effectiveParameters]);

  // ============ Handlers ============
  const handleParameterChange = useCallback((name: string, value: any) => {
    if (readOnly) return;
    const newParams = { ...effectiveParameters, [name]: value };
    onUpdateNode(node.id, {
      parameters: newParams,
      params: newParams,
    });
  }, [node.id, effectiveParameters, onUpdateNode, readOnly]);

  const handleExecute = useCallback(async () => {
    if (needsCredentials && !hasCredentials) {
      toast.error('Credentials required', {
        description: 'Please configure your credentials before testing.',
      });
      return;
    }

    const result = await execute(node, []);

    if (result.success) {
      const outputData = Array.isArray(result.data) ? result.data : [result.data];
      onUpdateNode(node.id, {
        lastOutput: outputData,
        lastOutputStatus: 'success',
        lastOutputError: undefined,
        lastOutputTimestamp: result.timestamp,
        execution: { status: 'success', running: false },
      });
      toast.success('Execution successful!', {
        description: `Completed in ${result.executionTime}ms`,
      });
    } else {
      onUpdateNode(node.id, {
        lastOutput: [],
        lastOutputStatus: 'error',
        lastOutputError: result.error,
        lastOutputTimestamp: result.timestamp,
        execution: { status: 'error', running: false },
      });
      toast.error('Execution failed', {
        description: result.error || 'An error occurred',
      });
    }
  }, [node, execute, needsCredentials, hasCredentials, onUpdateNode]);

  const handleDelete = useCallback(() => {
    onDeleteNode?.(node.id);
    onClose();
  }, [node.id, onDeleteNode, onClose]);

  const handleDuplicate = useCallback(() => {
    onDuplicateNode?.(node.id);
  }, [node.id, onDuplicateNode]);

  const handleCredentialsSaved = useCallback(() => {
    fetchCredentials(serviceType);
    toast.success('Credentials saved!', {
      description: 'You can now test this node.',
    });
  }, [fetchCredentials, serviceType]);

  // ============ Keyboard ============
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    resetExecution();
  }, [node.id, resetExecution]);

  // ============ Calculate Panel Widths ============
  const panelWidths = useMemo(() => {
    if (isWebhookNode) {
      return { left: 32, main: 32, right: 36 };
    }
    if (isTriggerNode) {
      return { left: 0, main: 40, right: 60 };
    }
    if (!hasInputPanel) {
      return { left: 0, main: 34, right: 66 };
    }
    const mainFixed = 28;
    const side = (100 - mainFixed) / 2;
    return { left: side, main: mainFixed, right: side };
  }, [hasInputPanel, isTriggerNode, isWebhookNode]);

  // ============ OT Properties grouped by role ============
  const otGroups = useMemo(() => {
    const groups: Record<string, ObjectTypeProperty[]> = {
      identity: [],
      dimension: [],
      measure: [],
      temporal: [],
      other: [],
    };
    const pkColumn = objectType?.primary_key_column ?? null;
    for (const prop of otProperties) {
      if (prop.enabled === false) continue;
      const isPk = pkColumn !== null && prop.column_name === pkColumn;
      if (isPk) {
        groups.identity.push(prop);
        continue;
      }
      const role = (prop.role || '').toLowerCase();
      if (role === 'dimension')      groups.dimension.push(prop);
      else if (role === 'measure')   groups.measure.push(prop);
      else if (role === 'temporal')  groups.temporal.push(prop);
      else                           groups.other.push(prop);
    }
    return groups;
  }, [otProperties, objectType?.primary_key_column]);

  // ============ Portal Target ============
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // ============ Render ============
  // Icono BP del OT (con su color) cuando hay selección; cube neutral
  // cuando todavía no hay OT vinculado. Mismo patrón que el resto del
  // app (DataSourcePanel, GraphCanvas, ObjectTypeOverview).
  const otIconName  = objectType?.icon  || 'cube';
  const otIconColor = objectType?.color || 'var(--ws-text-secondary, #6b7280)';

  // Mismo lenguaje visual que ObjectTypeProperties: chip de base-type
  // (icono en caja sutil 22x22), nombre, y a la derecha el role badge
  // canónico cuando aplica (PkBadge=key gold, TitleBadge=bookmark blue).
  const pkColumn    = objectType?.primary_key_column ?? null;
  const titleColumn = objectType?.title_column ?? null;

  const renderOtGroup = (label: string, props: ObjectTypeProperty[]) => {
    if (props.length === 0) return null;
    return (
      <div className={styles.otGroup} key={label}>
        <div className={styles.otGroupLabel}>{label}</div>
        <div className={styles.otGroupList}>
          {props.map(p => {
            const isPk    = pkColumn    !== null && p.column_name === pkColumn;
            const isTitle = titleColumn !== null && p.column_name === titleColumn;
            return (
              <div className={styles.otProperty} key={p.id}>
                <RoleTooltip label={formatTypeLabel(p.data_type)}>
                  <span className={styles.otPropertyTypeChip}>
                    {renderDataTypeIcon(p.data_type ?? 'text', 13)}
                  </span>
                </RoleTooltip>
                <span className={styles.otPropertyName}>
                  {p.display_name || p.column_name}
                </span>
                {isPk    && <PkBadge />}
                {isTitle && <TitleBadge />}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const modalContent = (
    <div className={styles.portalContainer}>
      <motion.div
        className={styles.backdrop}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      />

      <motion.div
        ref={modalRef}
        className={`${styles.dialog} ${darkMode ? styles.dark : ''}`}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          ref={containerRef}
          className={styles.container}
        >
          {/* ============ HEADER ============ */}
          <NodePanelHeader
            node={node}
            nodeDefinition={nodeDefinition}
            isTrigger={isTriggerNode}
            isAI={isAINode}
            onClose={onClose}
            onRename={(name) => onUpdateNode(node.id, { label: name })}
            darkMode={darkMode}
          />

          {/* ============ MAIN CONTENT ============ */}
          <main className={styles.main}>
            {/* WEBHOOK PANEL (Left) — replaces OT panel for webhook nodes */}
            {isWebhookNode && (
              <div
                className={`${styles.column} ${styles.dataColumn}`}
                style={{ width: `${panelWidths.left}%` }}
              >
                <WebhookPanel
                  node={node}
                  webhookPath={webhookPath}
                  httpMethod={webhookHttpMethod}
                  darkMode={darkMode}
                  isListening={isWebhookListening}
                  onStartListening={handleStartListening}
                  onStopListening={handleStopListening}
                />
              </div>
            )}

            {/* OT PROPERTIES (Left) — reemplaza al InputPanel del workflow builder.
                Lista las propiedades del Object Type al que apunta este action_type.
                El OT siempre vive a la izquierda — la dirección del contrato
                (in/out/reciprocal) se expresa dentro del handshake, no
                intercambiando columnas. */}
            {!isTriggerNode && !isWebhookNode && hasInputPanel && (
              <div
                className={`${styles.column} ${styles.dataColumn}`}
                style={{ width: `${panelWidths.left}%` }}
              >
                <div className={styles.columnOverline}>Object Type</div>
                <div className={styles.columnBody}>
                <div className={styles.otPanel}>
                  <div className={styles.otHeader}>
                    <div className={styles.otHeaderIcon}>
                      {renderIconByName(otIconName, 18, otIconColor)}
                    </div>
                    <div className={styles.otHeaderText}>
                      <div className={styles.otHeaderTitle}>
                        {objectType?.name || (otLoading ? 'Loading…' : 'Object Type')}
                      </div>
                      <div className={styles.otHeaderSubtitle}>
                        {otProperties.length} {otProperties.length === 1 ? 'property' : 'properties'}
                      </div>
                    </div>
                  </div>

                  <div className={styles.otScroll}>
                    {otLoading && otProperties.length === 0 && (
                      <div className={styles.otEmpty}>Loading properties…</div>
                    )}

                    {!otLoading && !targetObjectTypeId && (
                      <div className={styles.otEmpty}>
                        This action type is not bound to an Object Type.
                      </div>
                    )}

                    {!otLoading && targetObjectTypeId && otProperties.length === 0 && (
                      <div className={styles.otEmpty}>
                        No properties defined yet.
                      </div>
                    )}

                    {renderOtGroup('Identity',   otGroups.identity)}
                    {renderOtGroup('Dimensions', otGroups.dimension)}
                    {renderOtGroup('Measures',   otGroups.measure)}
                    {renderOtGroup('Temporal',   otGroups.temporal)}
                    {renderOtGroup('Other',      otGroups.other)}
                  </div>
                </div>
                </div>
              </div>
            )}

            {/* SETTINGS PANEL — idéntico al original. */}
            <div
              className={styles.column}
              style={{ width: `${panelWidths.main}%` }}
            >
              <div className={styles.columnOverline}>Service</div>
              <div className={styles.settingsWrapper}>
                {actionTypeRecord && (
                  <ActionTypePanel record={actionTypeRecord} darkMode={darkMode} />
                )}

                {isStale && currentVersionNumber !== null && pinnedVersionNumber !== null && !readOnly && (
                  <div style={upgradeBannerStyle}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <Sparkles size={16} style={{ color: '#9a6700', flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#9a6700' }}>
                          Newer version available
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ws-text-secondary, #57606a)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)', fontVariantNumeric: 'tabular-nums' }}>v{pinnedVersionNumber}</span>
                          <ArrowRight size={11} />
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)', fontVariantNumeric: 'tabular-nums', color: '#1a7f37', fontWeight: 500 }}>v{currentVersionNumber}</span>
                          <span style={{ marginLeft: 4 }}>· review changes before applying</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => setUpgradeOpen(true)}
                      style={upgradeBannerCtaStyle}
                      type="button"
                    >
                      Review &amp; upgrade →
                    </button>
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                  <NodeSettings
                    node={node}
                    nodeDefinition={nodeDefinition}
                    properties={visibleProperties}
                    parameters={effectiveParameters}
                    onParameterChange={handleParameterChange}
                    onExecute={handleExecute}
                    onDelete={handleDelete}
                    onDuplicate={handleDuplicate}
                    isRunning={isExecuting}
                    readOnly={readOnly}
                    darkMode={darkMode}
                    hasCredentials={hasCredentials}
                    onCredentialsSaved={handleCredentialsSaved}
                    isWebhook={isWebhookNode}
                    webhookPath={webhookPath}
                    webhookHttpMethod={webhookHttpMethod}
                  />
                </div>
              </div>
            </div>

            {/* HANDSHAKE (Right) — bindings entre OT y servicio.
                Identity / Outbound / Inbound condicionalmente renderizados
                según el action profile. La dirección del flujo
                (in/out/reciprocal) se expresa con flechas dentro del panel,
                nunca intercambiando esta columna con la del OT. */}
            <div
              className={`${styles.column} ${styles.dataColumn}`}
              style={{ width: `${panelWidths.right}%` }}
            >
              <div className={styles.columnOverline}>Handshake</div>
              <div className={styles.columnBody}>
                <DiscoveryStep
                  service={effectiveService}
                  credentialId={discoveryCredentialId}
                  params={discoveryParams}
                  snapshot={activeSnapshot}
                  onParamsChange={handleDiscoveryParamsChange}
                  onSnapshotChange={handleSnapshotChange}
                />

                <HandshakeView
                  value={handshakeValue}
                  onChange={handleHandshakeChange}
                  otProperties={otProperties.map(p => ({
                    column_name: p.column_name,
                    display_name: p.display_name,
                    data_type:   p.data_type,
                  }))}
                  primaryKeyColumn={objectType?.primary_key_column ?? null}
                />
              </div>
            </div>
          </main>
        </div>
      </motion.div>

      {upgradeOpen && actionTypeId && pinnedVersionId && pinnedVersionNumber !== null
        && currentVersionId && currentVersionNumber !== null && (
        <ContractDiffModal
          actionTypeId={actionTypeId}
          versionA={{ id: pinnedVersionId,  number: pinnedVersionNumber }}
          versionB={{ id: currentVersionId, number: currentVersionNumber }}
          mode="upgrade"
          onApply={handleApplyUpgrade}
          onClose={() => setUpgradeOpen(false)}
        />
      )}
    </div>
  );

  if (!mounted) return null;

  return createPortal(modalContent, document.body);
}

const upgradeBannerStyle: React.CSSProperties = {
  display:        'flex',
  alignItems:     'center',
  gap:            12,
  padding:        '10px 14px',
  margin:         '0 0 12px 0',
  background:     'rgba(154, 103, 0, 0.06)',
  border:         '1px solid rgba(154, 103, 0, 0.2)',
  borderLeft:     '3px solid #9a6700',
  borderRadius:   6,
};

const upgradeBannerCtaStyle: React.CSSProperties = {
  flexShrink:   0,
  background:   '#9a6700',
  color:        '#ffffff',
  border:       'none',
  padding:      '6px 12px',
  borderRadius: 5,
  fontSize:     12,
  fontWeight:   600,
  cursor:       'pointer',
  letterSpacing: '0.01em',
};

export default ContractDefinitionPanel;
