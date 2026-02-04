// components/dashboard/ui/ConnectionsSettings.tsx
/**
 * COMPONENTE DE CONFIGURACIÓN DE CONEXIONES - v3.2
 * 
 * Gestiona la visibilidad y estado de todas las integraciones.
 * - OAuth services (Gmail, Slack, Microsoft...) → api_connections
 * - Credential services (Oracle, MySQL...) → user_credentials
 * 
 * v3.2:
 * - Filtrado de campos: solo muestra campos básicos (sin displayOptions.show)
 * - Los campos avanzados (SSL, SSH, Custom Endpoints) se ocultan
 * - El objetivo es conectar para "aprender tablas", no ejecutar queries complejas
 */

'use client';

import { useState, useMemo, useCallback } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css';
import { useIntegrationStatus, IntegrationStatus } from '@/hooks/useIntegrationStatus';
import { toast } from 'sonner';
import { 
  IntegrationRegistry, 
  IntegrationDefinition,
  IntegrationCategory 
} from '@/app/dashboard/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';

// ✨ Import TableSelectorModal
import TableSelectorModal from '@/components/dashboard/modals/TableSelectorModal';

// ✨ Diagnostic System - Generative UI for connection errors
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
// FIELD FILTERING UTILITIES
// ============================================================================

/**
 * Filtra campos para mostrar solo los básicos en el contexto de integraciones.
 * 
 * Reglas:
 * 1. Excluir campos con displayOptions.show (son condicionales/avanzados)
 * 2. Excluir campos booleanos que actúan como toggles para campos avanzados
 * 3. Solo mostrar campos esenciales para una conexión básica
 */
function getBasicCredentialFields(fields: CredentialField[]): CredentialField[] {
  // Identificar qué campos booleanos controlan otros campos (son toggles)
  const toggleFieldNames = new Set<string>();
  
  for (const field of fields) {
    if (field.displayOptions?.show) {
      // Este campo depende de otros - encontrar de cuáles
      for (const [parentFieldName] of Object.entries(field.displayOptions.show)) {
        toggleFieldNames.add(parentFieldName);
      }
    }
  }

  return fields.filter(field => {
    // 1. Excluir campos que dependen de otros (tienen displayOptions.show)
    if (field.displayOptions?.show) {
      return false;
    }
    
    // 2. Excluir campos booleanos que son toggles para campos avanzados
    if (field.type === 'boolean' && toggleFieldNames.has(field.name)) {
      return false;
    }
    
    // 3. Excluir campos específicos que son opcionales y avanzados
    const advancedOptionalFields = [
      // SQL Server
      'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout', 'requestTimeout', 'tdsVersion',
      // MySQL
      'connectTimeout',
      // General
      'customEndpoints', 'temporaryCredentials',
    ];
    
    if (advancedOptionalFields.includes(field.name) && !field.required) {
      return false;
    }
    
    return true;
  });
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectionsSettings() {
  const { isLoaded, user } = useUser();
  const userId = user?.id;
  const { darkMode } = useDarkMode();

  // Estado local
  const [isReconnecting, setIsReconnecting] = useState<string | null>(null);
  const [setupFields, setSetupFields] = useState<Record<string, Record<string, string>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  
  // ✨ Table selector modal state
  const [tableSelectorOpen, setTableSelectorOpen] = useState<TableSelectorState | null>(null);
  
  // ✨ Track host values for pre-connection warnings
  const [hostValues, setHostValues] = useState<Record<string, string>>({});
  
  // ✨ Local connection errors (for showing DiagnosticBadge immediately)
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});
  
  const SHOPIFY_SHOP_URL = 'prueba-storely.myshopify.com';

  // Hook de status - ahora incluye TODOS los servicios (OAuth + Credentials)
  const statusData = useIntegrationStatus(userId ?? '');

  // Mapear status del hook a IDs de integración
  const statusMap = useMemo(() => ({
    // OAuth services
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.meta,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    
    // Credential services (databases)
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
    mongodb: statusData.getStatus('mongodb'),
    redis: statusData.getStatus('redis'),
    discord: statusData.getStatus('discord'),
  }), [statusData]);

  // Combinar integraciones con status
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

  // Agrupar por categoría
  const groupedIntegrations = useMemo(() => {
    const groups: Record<string, IntegrationWithStatus[]> = {};
    
    for (const integration of integrationsWithStatus) {
      if (!groups[integration.category]) {
        groups[integration.category] = [];
      }
      groups[integration.category].push(integration);
    }
    
    // Ordenar: conectados primero
    for (const category of Object.keys(groups)) {
      groups[category].sort((a, b) => {
        if (a.status === 'connected' && b.status !== 'connected') return -1;
        if (a.status !== 'connected' && b.status === 'connected') return 1;
        return 0;
      });
    }
    
    return groups;
  }, [integrationsWithStatus]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleSetupFieldChange = useCallback((integrationId: string, field: string, value: string) => {
    setSetupFields(prev => ({
      ...prev,
      [integrationId]: {
        ...(prev[integrationId] || {}),
        [field]: value,
      },
    }));
    
    // ✨ Track host changes for pre-connection warnings
    if (field === 'host' || field === 'server') {
      setHostValues(prev => ({ ...prev, [integrationId]: value }));
    }
  }, []);

  const handleDisconnect = useCallback((integration: IntegrationWithStatus) => {
    if (!userId) return;

    toast(`Desconectar ${integration.name}`, {
      description: `¿Estás seguro de que quieres eliminar esta conexión?`,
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
            success: (name) => `${name} desconectado con éxito.`,
            error: (err) => `Error: ${err.message}`,
          });
        },
      },
      cancel: { label: 'Cancelar', onClick: () => toast.dismiss() },
    });
  }, [userId, statusData]);

  // ✨ Handler for opening table selector on already-connected databases
  const handleConfigureTables = useCallback((integration: IntegrationWithStatus) => {
    if (integration.credentialId) {
      setTableSelectorOpen({
        service: integration.id,
        serviceName: integration.name,
        credentialId: integration.credentialId,
      });
    }
  }, []);

  const handleConnect = useCallback(async (integration: IntegrationWithStatus) => {
    if (!userId) {
      toast.error("Debes estar autenticado.");
      return;
    }

    if (integration.isComingSoon) {
      toast.info("Esta integración estará disponible próximamente.");
      return;
    }

    setIsReconnecting(integration.id);
    
    try {
      // Caso especial: Shopify necesita el shop domain
      if (integration.id === 'shopify') {
        const shop = setupFields['shopify']?.shop || SHOPIFY_SHOP_URL;
        window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
        return;
      }

      // Para OAuth services (webhook type), solo enviamos userId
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

      // Para Credential services (polling type), enviamos userId + credenciales
      if (integration.type === 'polling') {
        const allCredentialFields = IntegrationRegistry.getCredentialFields(integration.id);
        const fields = setupFields[integration.id] || {};
        
        // ✨ Validar solo campos básicos requeridos
        const basicFields = getBasicCredentialFields(allCredentialFields);
        for (const field of basicFields) {
          if (field.required && !fields[field.name] && field.default === undefined) {
            toast.error(`El campo "${field.displayName}" es requerido`);
            setIsReconnecting(null);
            return;
          }
        }

        // Construir objeto de credenciales solo con campos básicos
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
          // ✨ Open table selector modal for databases
          setActiveSetup(null);
          setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
          
          // ✨ Limpiar error local tras conexión exitosa
          setConnectionErrors(prev => {
            const { [integration.id]: _, ...rest } = prev;
            return rest;
          });
          
          toast.success(`${integration.name} conectado ✓`, {
            description: 'Descubriendo tablas... Selecciona qué datos debe aprender el sistema.',
            duration: 4000,
          });

          // Open table selector modal
          setTableSelectorOpen({
            service: integration.id,
            serviceName: integration.name,
            credentialId: data.credentialId,
          });
          
          await statusData.refetch();
        }
        return;
      }

    } catch (error) {
      console.error("Connection Error:", error);
      const errorMessage = error instanceof Error ? error.message : "Error al conectar";
      // ✨ Guardar error local para mostrar DiagnosticBadge
      setConnectionErrors(prev => ({ ...prev, [integration.id]: errorMessage }));
      toast.error(errorMessage);
    } finally {
      setIsReconnecting(null);
    }
  }, [userId, setupFields, statusData]);

  // ============================================================================
  // RENDER HELPERS
  // ============================================================================

  const getStatusClass = (status: IntegrationWithStatus['status']) => {
    switch (status) {
      case 'connected': return styles.connected;
      case 'loading': return styles.loading;
      case 'disconnected': 
      case 'error': 
      case 'pending': 
        return styles.attention;
      default: 
        return '';
    }
  };

  const getStatusText = (status: IntegrationWithStatus['status']) => {
    switch (status) {
      case 'connected': return '✓ Conectado';
      case 'disconnected': return 'Desconectado';
      case 'error': return '⚠ Error';
      case 'pending': return 'Pendiente';
      case 'loading': return 'Cargando...';
      default: return 'Desconocido';
    }
  };

  const renderCredentialFields = (integration: IntegrationWithStatus) => {
    if (integration.type !== 'polling') return null;
    if (integration.status === 'connected') return null;
    if (activeSetup !== integration.id) return null;

    const allFields = IntegrationRegistry.getCredentialFields(integration.id);
    
    // ✨ FILTRAR: Solo mostrar campos básicos
    const basicFields = getBasicCredentialFields(allFields);
    
    if (basicFields.length === 0) return null;

    return (
      <div className={styles.setupFields}>
        {basicFields.map(field => {
          const fieldValue = setupFields[integration.id]?.[field.name] || '';
          
          // Campo tipo options (select/dropdown)
          if (field.type === 'options' && field.options) {
            return (
              <div key={field.name} className={styles.setupField}>
                <label htmlFor={`${integration.id}-${field.name}`}>
                  {field.displayName}
                  {field.required && <span className={styles.required}>*</span>}
                </label>
                <select
                  id={`${integration.id}-${field.name}`}
                  value={fieldValue || field.default || ''}
                  onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
                  className={styles.input}
                >
                  {field.options.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.name}
                    </option>
                  ))}
                </select>
                {field.description && (
                  <small className={styles.fieldDescription}>{field.description}</small>
                )}
              </div>
            );
          }
          
          // Campo string/number/password
          return (
            <div key={field.name} className={styles.setupField}>
              <label htmlFor={`${integration.id}-${field.name}`}>
                {field.displayName}
                {field.required && <span className={styles.required}>*</span>}
              </label>
              <input
                id={`${integration.id}-${field.name}`}
                type={
                  field.type === 'string' && field.typeOptions?.password 
                    ? 'password' 
                    : field.type === 'number'
                      ? 'number'
                      : 'text'
                }
                placeholder={field.placeholder || ''}
                value={fieldValue}
                onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
                className={styles.input}
              />
              {field.description && (
                <small className={styles.fieldDescription}>{field.description}</small>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderIntegrationCard = (integration: IntegrationWithStatus) => {
    const isConnecting = isReconnecting === integration.id;
    const needsSetup = integration.type === 'polling' && integration.status !== 'connected';
    const isDatabase = integration.category === 'database';
    const isSetupActive = activeSetup === integration.id;

    // ✨ Generate diagnostic badges
    const currentHost = hostValues[integration.id] || setupFields[integration.id]?.host || setupFields[integration.id]?.server;
    // Usar error local (connectionErrors) o error del estado (integration.lastError)
    const currentError = connectionErrors[integration.id] || integration.lastError;
    const errorBadge = currentError 
      ? generateBadgeFromError(currentError, currentHost)
      : null;
    const preWarning = isSetupActive && currentHost
      ? generatePreConnectionWarning(currentHost)
      : null;

    return (
      <div
        key={integration.id}
        className={`${styles.connectionCard} ${darkMode ? styles.dark : styles.light}`}
      >
        {/* Header */}
        <div className={styles.connectionHeader}>
          <Image 
            src={integration.logo} 
            alt={integration.name} 
            width={48} 
            height={48} 
            className={styles.connectionLogo} 
          />
          <div className={styles.headerText}>
            <span className={styles.appName}>{integration.name}</span>
            {integration.isBeta && <span className={styles.betaBadge}>Beta</span>}
            {integration.isEnterprise && <span className={styles.enterpriseBadge}>Enterprise</span>}
          </div>
        </div>

        {/* Status */}
        <div className={styles.connectionStatus}>
          <span className={`${styles.statusIndicator} ${getStatusClass(integration.status)}`}></span>
          <span className={`${styles.statusText} ${getStatusClass(integration.status)}`}>
            {getStatusText(integration.status)}
          </span>
        </div>

        {/* Type badge */}
        <div className={styles.typeBadge}>
          {integration.type === 'webhook' && '⚡ Tiempo real'}
          {integration.type === 'polling' && '🔄 Sincronización'}
          {integration.type === 'hybrid' && '⚡🔄 Híbrido'}
        </div>

        {/* Description */}
        <p className={styles.connectionMeta}>
          {integration.description}
        </p>

        {/* ✨ Pre-connection warning (shows while typing host for AWS/GCP/Azure) */}
        {!integration.lastError && preWarning?.show && (
          <div style={{ marginBottom: '12px' }}>
            <DiagnosticBadge
              type={preWarning.type}
              message={preWarning.message}
              context={{
                service: integration.id,
                serviceName: integration.name,
                host: currentHost,
              }}
              showPreConnectionWarning={true}
            />
          </div>
        )}

        {/* Credential fields (for polling integrations) */}
        {renderCredentialFields(integration)}

        {/* Actions */}
        <div className={styles.cardActions}>
          {integration.status === 'connected' ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {/* ✨ Database-specific: Configure tables button */}
              {isDatabase && integration.credentialId && (
                <button 
                  className={`${styles.button} ${styles.secondary}`}
                  onClick={() => handleConfigureTables(integration)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '12px',
                    padding: '6px 12px',
                  }}
                >
                  📊 Tablas
                </button>
              )}
              <button 
                className={`${styles.button} ${styles.danger}`} 
                onClick={() => handleDisconnect(integration)}
              >
                Desconectar
              </button>
            </div>
          ) : needsSetup && activeSetup !== integration.id ? (
            <button 
              className={`${styles.button} ${styles.secondary}`}
              onClick={() => setActiveSetup(integration.id)}
              disabled={integration.isComingSoon}
            >
              {integration.isComingSoon ? 'Próximamente' : 'Configurar'}
            </button>
          ) : (
            <button 
              className={`${styles.button} ${styles.primary}`} 
              onClick={() => handleConnect(integration)}
              disabled={isConnecting || integration.isComingSoon}
            >
              {isConnecting ? 'Conectando...' : integration.isComingSoon ? 'Próximamente' : 'Conectar'}
            </button>
          )}
          
          {/* Cancel setup button */}
          {activeSetup === integration.id && (
            <button 
              className={`${styles.button} ${styles.ghost}`}
              onClick={() => setActiveSetup(null)}
            >
              Cancelar
            </button>
          )}
        </div>

        {/* ✨ Error badge with diagnostic modal (replaces simple error text) */}
        {errorBadge?.show ? (
          <div style={{ marginTop: '12px' }}>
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
                // Limpiar error local antes de reintentar
                setConnectionErrors(prev => {
                  const { [integration.id]: _, ...rest } = prev;
                  return rest;
                });
                handleConnect(integration);
              }}
            />
          </div>
        ) : currentError ? (
          <p className={styles.errorText}>{currentError}</p>
        ) : null}
      </div>
    );
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  if (!isLoaded) {
    return <div className={styles.loading}>Cargando...</div>;
  }

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}>
      <h1 className={styles.title}>Conexiones del Sistema</h1>
      <p className={styles.description}>
        Gestiona tus integraciones de webhooks, bases de datos y almacenamiento 
        para habilitar la automatización empresarial.
      </p>

      {/* Stats */}
      <div className={styles.statsRow}>
        <div className={styles.stat}>
          <span className={styles.statNumber}>
            {statusData.stats.totalConnected}
          </span>
          <span className={styles.statLabel}>Conectadas</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>
            {statusData.stats.oauthConnected}
          </span>
          <span className={styles.statLabel}>OAuth</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>
            {statusData.stats.databasesConnected}
          </span>
          <span className={styles.statLabel}>Databases</span>
        </div>
      </div>

      <hr className={styles.horizontalRule} />

      {/* Loading state */}
      {statusData.isLoading && (
        <div className={styles.loadingOverlay}>
          <span>Cargando estado de integraciones...</span>
        </div>
      )}

      {/* Integrations by category */}
      {Object.entries(groupedIntegrations).map(([category, integrations]) => (
        <div key={category} className={styles.section}>
          <h2 className={styles.subTitle}>
            
          </h2>
          <div className={styles.connectionsGrid}>
            {integrations.map(integration => renderIntegrationCard(integration))}
          </div>
        </div>
      ))}

      {/* ════════════════════════════════════════════════════════════════════
          TABLE SELECTOR MODAL
          Shows after database connect or when clicking "Tablas" button
      ════════════════════════════════════════════════════════════════════ */}
      {tableSelectorOpen && userId && (
        <TableSelectorModal
          service={tableSelectorOpen.service}
          serviceName={tableSelectorOpen.serviceName}
          credentialId={tableSelectorOpen.credentialId}
          userId={userId}
          onClose={() => {
            setTableSelectorOpen(null);
            statusData.refetch();
          }}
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