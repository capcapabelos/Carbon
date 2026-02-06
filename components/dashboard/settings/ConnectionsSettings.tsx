// components/dashboard/ui/ConnectionsSettings.tsx
/**
 * CONNECTIONS SETTINGS v4.1 — Settings/Admin Panel
 * 
 * Panel de GESTIÓN de conexiones. Identidad propia, distinta a IntegracionesClient.
 * 
 * 🔥 v4.1: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma
 * 
 * Funciones:
 * - Health dots: verde activo, rojo error, gris inactivo
 * - Tabla con header: Servicio | Tipo | Categoría | Última sync | Acciones
 * - Expandir detalles (credential info, diagnostics)
 * - Reaprender (re-sync según tipo: OAuth redirect / credenciales)
 * - Desconectar (botón rojo, siempre visible en activas)
 * - Configurar tablas (databases)
 * 
 * Business logic preserved from v3.2
 */

'use client';

import { useState, useMemo, useCallback, useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css';
import { useIntegrationStatus, IntegrationStatus } from '@/hooks/useIntegrationStatus';
import { toast } from 'sonner';
import { 
  IntegrationRegistry, 
  IntegrationDefinition,
  IntegrationCategory,
  CATEGORY_LABELS,
} from '@/app/dashboard/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';

import TableSelectorModal from '@/components/dashboard/modals/TableSelectorModal';

import DiagnosticBadge, {
  generateBadgeFromError,
  generatePreConnectionWarning,
} from '@/components/dashboard/modals/Diagnosticbadge';

// ============================================================================
// TYPES
// ============================================================================

interface IntegrationWithStatus extends IntegrationDefinition {
  status: IntegrationStatus['connected'];
  lastSuccessfulConnection: string | null;
  lastError?: string | null;
  credentialId?: string;
}

interface TableSelectorState {
  service: string;
  serviceName: string;
  credentialId: string;
}

// ============================================================================
// FIELD FILTERING (preserved from v3.2)
// ============================================================================

function getBasicCredentialFields(fields: CredentialField[]): CredentialField[] {
  const toggleFieldNames = new Set<string>();
  for (const field of fields) {
    if (field.displayOptions?.show) {
      for (const [parentFieldName] of Object.entries(field.displayOptions.show)) {
        toggleFieldNames.add(parentFieldName);
      }
    }
  }
  return fields.filter(field => {
    if (field.displayOptions?.show) return false;
    if (field.type === 'boolean' && toggleFieldNames.has(field.name)) return false;
    const advancedOptionalFields = [
      'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout', 'requestTimeout', 'tdsVersion',
      'customEndpoints', 'temporaryCredentials',
    ];
    if (advancedOptionalFields.includes(field.name) && !field.required) return false;
    return true;
  });
}

// ============================================================================
// ICONS
// ============================================================================

const ChevronIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

const RefreshIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </svg>
);

const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

// ============================================================================
// HELPERS
// ============================================================================

function formatRelativeTime(dateStr: string | null): string {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Ahora';
  if (diffMins < 60) return `${diffMins}min`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
}

// ============================================================================
// FILTER TABS
// ============================================================================

const STATUS_FILTERS: [string, string][] = [
  ['all', 'Todas'],
  ['connected', 'Activas'],
  ['disconnected', 'Inactivas'],
  ['error', 'Errores'],
];

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function ConnectionsSettings() {
  const { isLoaded, user } = useUser();
  const userId = user?.id;
  const { darkMode } = useDarkMode();

  // ── Business state (preserved) ──
  const [isReconnecting, setIsReconnecting] = useState<string | null>(null);
  const [setupFields, setSetupFields] = useState<Record<string, Record<string, string>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  const [tableSelectorOpen, setTableSelectorOpen] = useState<TableSelectorState | null>(null);
  const [hostValues, setHostValues] = useState<Record<string, string>>({});
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});
  const SHOPIFY_SHOP_URL = 'prueba-storely.myshopify.com';

  // ── UI state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const contentRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // ── Status hook ──
  const statusData = useIntegrationStatus(userId ?? '');

  const statusMap = useMemo(() => ({
    // OAuth original
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.meta,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    // 🆕 OAuth redirect
    box: statusData.box,
    salesforce: statusData.salesforce,
    quickbooks: statusData.quickbooks,
    // Databases
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
    // 🆕 API Token
    cloudflare: statusData.cloudflare,
    hubspot: statusData.hubspot,
    figma: statusData.figma,
    // Legacy extras
    mongodb: statusData.getStatus('mongodb'),
    redis: statusData.getStatus('redis'),
    discord: statusData.getStatus('discord'),
  }), [statusData]);

  const integrationsWithStatus: IntegrationWithStatus[] = useMemo(() => {
    return IntegrationRegistry.getAvailable().map(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      return {
        ...integration,
        status: status?.connected || 'disconnected',
        lastSuccessfulConnection: status?.lastUsed?.toISOString() || null,
        lastError: status?.error || null,
        credentialId: status?.credentialId,
      };
    });
  }, [statusMap]);

  // ── Filtered + searched ──
  const filteredIntegrations = useMemo(() => {
    const sorted = [...integrationsWithStatus].sort((a, b) => {
      const order: Record<string, number> = { connected: 0, error: 1, pending: 2, loading: 3, disconnected: 4 };
      return (order[a.status] ?? 5) - (order[b.status] ?? 5);
    });
    return sorted.filter(i => {
      let matchFilter = true;
      if (activeFilter === 'connected') matchFilter = i.status === 'connected';
      else if (activeFilter === 'disconnected') matchFilter = i.status === 'disconnected';
      else if (activeFilter === 'error') matchFilter = i.status === 'error' || !!i.lastError;
      
      const matchSearch = !searchQuery ||
        i.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        i.description.toLowerCase().includes(searchQuery.toLowerCase());
      return matchFilter && matchSearch;
    });
  }, [integrationsWithStatus, activeFilter, searchQuery]);

  // ── Stats ──
  const stats = useMemo(() => ({
    total: integrationsWithStatus.length,
    connected: statusData.stats.totalConnected,
    oauth: statusData.stats.oauthConnected,
    databases: statusData.stats.databasesConnected,
    errors: integrationsWithStatus.filter(i => i.status === 'error' || i.lastError).length,
  }), [integrationsWithStatus, statusData.stats]);

  // ============================================================================
  // HANDLERS (all business logic preserved from v3.2)
  // ============================================================================

  const handleSetupFieldChange = useCallback((integrationId: string, field: string, value: string) => {
    setSetupFields(prev => ({
      ...prev,
      [integrationId]: { ...(prev[integrationId] || {}), [field]: value },
    }));
    if (field === 'host' || field === 'server') {
      setHostValues(prev => ({ ...prev, [integrationId]: value }));
    }
  }, []);

  const handleDisconnect = useCallback((integration: IntegrationWithStatus) => {
    if (!userId) return;
    toast(`Desconectar ${integration.name}`, {
      description: '¿Estás seguro? Se perderán los datos aprendidos de esta integración.',
      action: {
        label: 'Confirmar',
        onClick: async () => {
          const disconnectPromise = async () => {
            const response = await fetch(`/api/integrations/${integration.id}/disconnect`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userId }),
            });
            if (!response.ok) {
              const error = await response.json().catch(() => ({}));
              throw new Error(error.error || `Error HTTP: ${response.status}`);
            }
            await statusData.refetch();
            return integration.name;
          };
          toast.promise(disconnectPromise(), {
            loading: `Desconectando ${integration.name}...`,
            success: (name) => `${name} desconectado.`,
            error: (err) => `Error: ${err.message}`,
          });
        },
      },
      cancel: { label: 'Cancelar', onClick: () => toast.dismiss() },
    });
  }, [userId, statusData]);

  const handleConfigureTables = useCallback((integration: IntegrationWithStatus) => {
    if (integration.credentialId) {
      setTableSelectorOpen({
        service: integration.id,
        serviceName: integration.name,
        credentialId: integration.credentialId,
      });
    }
  }, []);

  const handleRelearn = useCallback(async (integration: IntegrationWithStatus) => {
    if (!userId) {
      toast.error('Debes estar autenticado.');
      return;
    }

    setIsReconnecting(integration.id);
    
    try {
      if (integration.id === 'shopify') {
        const shop = setupFields['shopify']?.shop || SHOPIFY_SHOP_URL;
        window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
        return;
      }

      // 🆕 OAuth2 redirect services (box, salesforce, quickbooks)
      if (['box', 'salesforce', 'quickbooks'].includes(integration.id)) {
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.message || `Error ${response.status}`);
        }
        const data = await response.json();
        if (data.authUrl) {
          toast.success(`Redirigiendo a ${integration.name}...`);
          window.location.href = data.authUrl;
        }
        return;
      }

      if (integration.type === 'webhook') {
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.message || `Error ${response.status}`);
        }
        const data = await response.json();
        if (data.authUrl) {
          toast.success(`Redirigiendo a ${integration.name}...`);
          window.location.href = data.authUrl;
        }
        return;
      }

      if (integration.type === 'polling') {
        const isCredentialService = integration.category === 'database' || 
          ['cloudflare', 'hubspot', 'figma'].includes(integration.id);

        if (isCredentialService) {
          const allCredentialFields = IntegrationRegistry.getCredentialFields(integration.id);
          const fields = setupFields[integration.id] || {};
          const basicFields = getBasicCredentialFields(allCredentialFields);

          for (const field of basicFields) {
            if (field.required && !fields[field.name] && field.default === undefined) {
              toast.error(`El campo "${field.displayName}" es requerido`);
              setIsReconnecting(null);
              return;
            }
          }

          const credentials: Record<string, any> = {};
          for (const field of basicFields) {
            const userValue = fields[field.name];
            if (userValue !== undefined && userValue !== '') {
              credentials[field.name] = userValue;
            } else if (field.default !== undefined) {
              credentials[field.name] = field.default;
            }
          }

          const response = await fetch(integration.connectPath, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, credentials }),
          });
          if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || error.message || `Error ${response.status}`);
          }

          const data = await response.json();
          if (data.success) {
            setActiveSetup(null);
            setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
            setConnectionErrors(prev => {
              const { [integration.id]: _, ...rest } = prev;
              return rest;
            });

            const isDatabase = integration.category === 'database';

            if (isDatabase) {
              toast.success(`${integration.name} resincronizado`, {
                description: 'Selecciona qué tablas debe aprender el sistema.',
                duration: 4000,
              });
              setTableSelectorOpen({
                service: integration.id,
                serviceName: integration.name,
                credentialId: data.credentialId,
              });
            } else {
              toast.success(`${integration.name} resincronizado`, {
                description: 'Conexión establecida correctamente.',
                duration: 4000,
              });
            }
            await statusData.refetch();
          }
          return;
        }
      }
    } catch (error) {
      console.error('Relearn Error:', error);
      const errorMessage = error instanceof Error ? error.message : 'Error al reconectar';
      setConnectionErrors(prev => ({ ...prev, [integration.id]: errorMessage }));
      toast.error(errorMessage);
    } finally {
      setIsReconnecting(null);
    }
  }, [userId, setupFields, statusData]);

  const handleToggleRow = useCallback((id: string) => {
    setExpandedId(prev => prev === id ? null : id);
  }, []);

  // ============================================================================
  // RENDER: Credential fields (for relearn of polling services)
  // ============================================================================

  const renderCredentialField = (integration: IntegrationWithStatus, field: CredentialField) => {
    const fieldValue = setupFields[integration.id]?.[field.name] || '';

    if (field.type === 'options' && field.options) {
      return (
        <div key={field.name} className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={`cs-${integration.id}-${field.name}`}>
            {field.displayName}
            {field.required && <span className={styles.required}> *</span>}
          </label>
          {field.description && <span className={styles.fieldHint}>{field.description}</span>}
          <select
            id={`cs-${integration.id}-${field.name}`}
            value={fieldValue || field.default || ''}
            onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
            className={styles.fieldInput}
          >
            {field.options.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.name}</option>
            ))}
          </select>
        </div>
      );
    }

    if (field.type === 'boolean') {
      return (
        <div key={field.name} className={styles.fieldGroup}>
          <label className={styles.fieldCheckboxLabel} htmlFor={`cs-${integration.id}-${field.name}`}>
            <input
              id={`cs-${integration.id}-${field.name}`}
              type="checkbox"
              checked={fieldValue === 'true'}
              onChange={(e) => handleSetupFieldChange(integration.id, field.name, String(e.target.checked))}
              className={styles.fieldCheckbox}
            />
            <span>{field.displayName}</span>
          </label>
          {field.description && <span className={styles.fieldHint} style={{ marginLeft: 24 }}>{field.description}</span>}
        </div>
      );
    }

    return (
      <div key={field.name} className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor={`cs-${integration.id}-${field.name}`}>
          {field.displayName}
          {field.required && <span className={styles.required}> *</span>}
        </label>
        {field.description && <span className={styles.fieldHint}>{field.description}</span>}
        <input
          id={`cs-${integration.id}-${field.name}`}
          type={
            field.type === 'string' && field.typeOptions?.password
              ? 'password'
              : field.type === 'number' ? 'number' : 'text'
          }
          placeholder={field.placeholder || ''}
          value={fieldValue}
          onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
          className={styles.fieldInput}
        />
      </div>
    );
  };

  // ============================================================================
  // RENDER: Expanded details
  // ============================================================================

  const renderExpandedContent = (integration: IntegrationWithStatus) => {
    const isSyncing = isReconnecting === integration.id;
    const isDatabase = integration.category === 'database';
    const isCredentialService = isDatabase || ['cloudflare', 'hubspot', 'figma'].includes(integration.id);
    const isPolling = integration.type === 'polling';
    const isSetupActive = activeSetup === integration.id;
    const isConnected = integration.status === 'connected';
    const currentHost = hostValues[integration.id] || setupFields[integration.id]?.host || setupFields[integration.id]?.server;
    const currentError = connectionErrors[integration.id] || integration.lastError;
    const errorBadge = currentError ? generateBadgeFromError(currentError, currentHost) : null;
    const preWarning = isSetupActive && currentHost ? generatePreConnectionWarning(currentHost) : null;

    return (
      <div className={styles.detailsPanel}>
        {/* Info grid */}
        <div className={styles.detailsGrid}>
          <div className={styles.detailItem}>
            <span className={styles.detailKey}>Estado</span>
            <span className={styles.detailVal}>
              <span className={styles.healthDotSmall} data-status={integration.status} />
              {isConnected ? 'Activo' : integration.status === 'error' ? 'Error' :
               integration.status === 'pending' ? 'Pendiente' : 'Inactivo'}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailKey}>Tipo</span>
            <span className={styles.detailVal}>
              {integration.type === 'webhook' ? 'Webhook (tiempo real)' : 'Polling (sincronización)'}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailKey}>Categoría</span>
            <span className={styles.detailVal}>
              {CATEGORY_LABELS[integration.category as IntegrationCategory] || integration.category}
            </span>
          </div>
          <div className={styles.detailItem}>
            <span className={styles.detailKey}>Última sync</span>
            <span className={styles.detailVal}>
              {integration.lastSuccessfulConnection 
                ? new Date(integration.lastSuccessfulConnection).toLocaleString('es-ES') 
                : 'Nunca'}
            </span>
          </div>
          {integration.credentialId && (
            <div className={styles.detailItem}>
              <span className={styles.detailKey}>ID</span>
              <span className={`${styles.detailVal} ${styles.mono}`}>
                {integration.credentialId.slice(0, 20)}…
              </span>
            </div>
          )}
        </div>

        {/* Pre-connection warning */}
        {preWarning?.show && (
          <div className={styles.diagnosticWrapper}>
            <DiagnosticBadge
              type={preWarning.type}
              message={preWarning.message}
              context={{ service: integration.id, serviceName: integration.name, host: currentHost }}
              showPreConnectionWarning={true}
            />
          </div>
        )}

        {/* Error diagnostic */}
        {errorBadge?.show ? (
          <div className={styles.diagnosticWrapper}>
            <DiagnosticBadge
              type={errorBadge.type}
              message={errorBadge.message}
              context={{
                service: integration.id,
                serviceName: integration.name,
                host: currentHost,
                port: setupFields[integration.id]?.port ? Number(setupFields[integration.id].port) : undefined,
                errorMessage: currentError || undefined,
              }}
              onRetry={() => {
                setConnectionErrors(prev => {
                  const { [integration.id]: _, ...rest } = prev;
                  return rest;
                });
                handleRelearn(integration);
              }}
            />
          </div>
        ) : currentError ? (
          <div className={styles.errorBanner}>⚠ {currentError}</div>
        ) : null}

        {/* Credential form for reconfigure */}
        {isCredentialService && isPolling && isSetupActive && (() => {
          const allFields = IntegrationRegistry.getCredentialFields(integration.id);
          const basicFields = getBasicCredentialFields(allFields);
          if (basicFields.length === 0) return null;
          return (
            <div className={styles.reconfigSection}>
              <span className={styles.reconfigTitle}>Nuevas credenciales</span>
              <div className={styles.fieldsGrid}>
                {basicFields.map(field => renderCredentialField(integration, field))}
              </div>
            </div>
          );
        })()}

        {/* ── DETAIL ACTIONS ── */}
        <div className={styles.detailActions}>
          {/* Database: configure tables */}
          {isDatabase && isConnected && integration.credentialId && (
            <button onClick={() => handleConfigureTables(integration)} className={styles.btnOutline}>
              📊 Tablas
            </button>
          )}

          {/* Reaprender (connected, not in setup mode) */}
          {isConnected && !isSetupActive && (
            <button
              onClick={() => {
                if (isCredentialService && isPolling) {
                  setActiveSetup(integration.id);
                } else {
                  handleRelearn(integration);
                }
              }}
              disabled={isSyncing}
              className={styles.btnOutline}
            >
              <RefreshIcon size={12} />
              {isSyncing ? 'Resincronizando…' : 'Reaprender'}
            </button>
          )}

          {/* Setup active: submit + cancel */}
          {isCredentialService && isPolling && isSetupActive && (
            <>
              <button
                onClick={() => handleRelearn(integration)}
                disabled={isSyncing}
                className={styles.btnOutline}
              >
                <RefreshIcon size={12} />
                {isSyncing ? 'Resincronizando…' : 'Guardar y reaprender'}
              </button>
              <button onClick={() => setActiveSetup(null)} className={styles.btnGhost}>
                Cancelar
              </button>
            </>
          )}

          {/* Error: retry */}
          {integration.status === 'error' && !isSetupActive && (
            <button
              onClick={() => {
                setConnectionErrors(prev => {
                  const { [integration.id]: _, ...rest } = prev;
                  return rest;
                });
                if (isCredentialService && isPolling) setActiveSetup(integration.id);
                else handleRelearn(integration);
              }}
              className={styles.btnOutline}
            >
              <RefreshIcon size={12} />
              Reintentar
            </button>
          )}

          {/* DESCONECTAR — red, always last */}
          {(isConnected || integration.status === 'error') && (
            <button onClick={() => handleDisconnect(integration)} className={styles.btnDanger}>
              Desconectar
            </button>
          )}
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER: Row
  // ============================================================================

  const renderRow = (integration: IntegrationWithStatus, index: number) => {
    const isExpanded = expandedId === integration.id;
    const isSyncing = isReconnecting === integration.id;

    const rowCls = [
      styles.row,
      isExpanded ? styles.rowOpen : '',
      integration.status === 'connected' ? styles.rowActive : '',
      integration.status === 'error' ? styles.rowErrorState : '',
      isSyncing ? styles.rowSyncing : '',
    ].filter(Boolean).join(' ');

    return (
      <div key={integration.id} className={rowCls} style={{ animationDelay: `${index * 0.02}s` }}>
        {/* Sync bar */}
        {isSyncing && (
          <div className={styles.syncBar}>
            <div className={styles.syncBarFill} />
          </div>
        )}

        {/* Main row (clickable) */}
        <div className={styles.rowMain} onClick={() => handleToggleRow(integration.id)}>
          {/* Health dot */}
          <span className={styles.healthDotSmall} data-status={integration.status} />

          {/* Logo */}
          <div className={styles.rowLogo}>
            <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain' }} />
          </div>

          {/* Name + secondary info */}
          <div className={styles.rowInfo}>
            <span className={styles.rowName}>
              {integration.name}
              {integration.isBeta && <span className={styles.miniTag}>Beta</span>}
              {integration.isEnterprise && <span className={styles.miniTag}>Ent</span>}
            </span>
            <span className={styles.rowSub}>
              {integration.status === 'connected'
                ? formatRelativeTime(integration.lastSuccessfulConnection)
                : integration.status === 'error'
                  ? 'Error'
                  : 'Sin conectar'}
            </span>
          </div>

          {/* Type */}
          <span className={styles.rowType}>
            {integration.type === 'webhook' ? '⚡' : '🔄'}
          </span>

          {/* Category (hidden on mobile) */}
          <span className={styles.rowCategory}>
            {CATEGORY_LABELS[integration.category as IntegrationCategory] || integration.category}
          </span>

          {/* Row action buttons */}
          <div className={styles.rowActions} onClick={(e) => e.stopPropagation()}>
            {/* Desconectar (red, only for connected/error) */}
            {(integration.status === 'connected' || integration.status === 'error') && (
              <button
                className={styles.rowBtnDanger}
                onClick={() => handleDisconnect(integration)}
                title="Desconectar"
              >
                Desconectar
              </button>
            )}
          </div>

          {/* Chevron */}
          <div className={`${styles.chevron} ${isExpanded ? styles.chevronOpen : ''}`}>
            <ChevronIcon />
          </div>
        </div>

        {/* Expandable */}
        <div className={`${styles.expandable} ${isExpanded ? styles.expandableOpen : ''}`}>
          <div ref={el => { contentRefs.current[integration.id] = el; }}>
            {isExpanded && renderExpandedContent(integration)}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  if (!isLoaded) {
    return (
      <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}>Cargando…</div>
      </div>
    );
  }

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      <div className={styles.inner}>

        {/* ── HEADER ── */}
        <header className={styles.header}>
          <h1 className={styles.title}>Conexiones</h1>
          <p className={styles.subtitle}>
            Gestiona el estado de salud, credenciales y datos de tus integraciones activas.
          </p>
        </header>

        {/* ── HEALTH SUMMARY ── */}
        <div className={styles.healthSummary}>
          <div className={styles.healthChip}>
            <span className={styles.healthDotSmall} data-status="connected" />
            <strong>{stats.connected}</strong> activas
          </div>
          <div className={styles.healthChip}>
            <strong>{stats.oauth}</strong> OAuth
          </div>
          <div className={styles.healthChip}>
            <strong>{stats.databases}</strong> BD
          </div>
          {stats.errors > 0 && (
            <div className={`${styles.healthChip} ${styles.healthChipError}`}>
              <span className={styles.healthDotSmall} data-status="error" />
              <strong>{stats.errors}</strong> errores
            </div>
          )}
          <div className={styles.healthChip}>
            <strong>{stats.total}</strong> total
          </div>
        </div>

        {/* ── Loading overlay ── */}
        {statusData.isLoading && (
          <div className={styles.loadingOverlay}>Cargando estado…</div>
        )}

        {/* ── TOOLBAR ── */}
        <div className={styles.toolbar}>
          <div className={styles.searchBox}>
            <SearchIcon />
            <input
              type="text"
              placeholder="Buscar servicio…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
            />
          </div>
          <div className={styles.filterTabs}>
            {STATUS_FILTERS.map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveFilter(key)}
                className={`${styles.filterTab} ${activeFilter === key ? styles.filterTabActive : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* ── TABLE HEADER ── */}
        <div className={styles.tableHeader}>
          <span className={styles.thDot} />
          <span className={styles.thLogo} />
          <span className={styles.thName}>Servicio</span>
          <span className={styles.thType}>Tipo</span>
          <span className={styles.thCategory}>Categoría</span>
          <span className={styles.thActions}>Acciones</span>
          <span className={styles.thChevron} />
        </div>

        {/* ── ROW LIST ── */}
        <div className={styles.rowList}>
          {filteredIntegrations.map((integration, i) => renderRow(integration, i))}

          {filteredIntegrations.length === 0 && (
            <div className={styles.emptyState}>
              {activeFilter === 'error'
                ? 'Sin errores de conexión'
                : activeFilter === 'connected'
                  ? 'No hay integraciones activas'
                  : 'No se encontraron integraciones'}
            </div>
          )}
        </div>
      </div>

      {/* ── TABLE SELECTOR MODAL ── */}
      {tableSelectorOpen && userId && (
        <TableSelectorModal
          service={tableSelectorOpen.service}
          serviceName={tableSelectorOpen.serviceName}
          credentialId={tableSelectorOpen.credentialId}
          userId={userId}
          onClose={() => { setTableSelectorOpen(null); statusData.refetch(); }}
          onSyncStarted={(tables) => {
            toast.success(`Aprendiendo ${tables.length} tabla${tables.length !== 1 ? 's' : ''}`, {
              description: 'El sistema analizará estructura y datos para crear flujos inteligentes.',
              duration: 5000,
            });
          }}
        />
      )}
    </div>
  );
}