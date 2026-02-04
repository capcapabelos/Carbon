/**
 * Integrations Client Component - v3.2
 * 
 * OAuth → Redirect flow
 * Databases → Formulario inline → POST { userId, credentials } → TableSelectorModal
 * 
 * v3.2: 
 * - Filtrado de campos: solo muestra campos básicos (sin displayOptions.show)
 * - Los campos avanzados (SSL, SSH, Custom Endpoints) se ocultan en integraciones
 * - El objetivo es conectar para "aprender tablas", no ejecutar queries complejas
 */

'use client';

import { useState, useMemo, useCallback } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';
import TableSelectorModal from '@/components/dashboard/modals/TableSelectorModal';
import { 
  IntegrationRegistry, 
  IntegrationDefinition,
  IntegrationCategory,
  CATEGORY_LABELS,
} from './lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';

// ✨ Diagnostic Badge para errores de conexión
import DiagnosticBadge, {
  generateBadgeFromError,
  generatePreConnectionWarning,
} from '@/components/dashboard/modals/Diagnosticbadge';

// ============================================================================
// TYPES
// ============================================================================

interface IntegrationWithStatus extends IntegrationDefinition {
  connected: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
  error?: string | null;
  loading: boolean;
  credentialId?: string;
}

interface TableSelectorState {
  service: string;
  serviceName: string;
  credentialId: string;
}

// ============================================================================
// HELP PER SERVICE
// ============================================================================

const SERVICE_HELP: Record<string, { guide: string; settingsUrl?: string }> = {
  supabase: {
    guide: 'Copia la URL de tu proyecto (ej: https://xxx.supabase.co) y el Service Role Secret desde Settings > API.',
    settingsUrl: 'https://supabase.com/dashboard/project/_/settings/api',
  },
  postgresql: {
    guide: 'Introduce el host, puerto, base de datos, usuario y contraseña de tu servidor PostgreSQL.',
  },
  mysql: {
    guide: 'Introduce el host, puerto, base de datos, usuario y contraseña de tu servidor MySQL. El puerto por defecto es 3306.',
  },
  dynamodb: {
    guide: 'Necesitas tu Access Key ID y Secret Access Key de AWS IAM. Crea un usuario IAM con permisos de DynamoDB.',
    settingsUrl: 'https://console.aws.amazon.com/iam/home#/users',
  },
  oracle: {
    guide: 'Copia el TNS connection string desde Oracle Cloud Console > Database Connection.',
    settingsUrl: 'https://cloud.oracle.com/',
  },
  sqlserver: {
    guide: 'Introduce el server name, puerto, base de datos, usuario y contraseña de SQL Server.',
  },
};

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

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const userId = user?.id;

  const [setupFields, setSetupFields] = useState<Record<string, Record<string, any>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [isEnterprise, setIsEnterprise] = useState(false);
  
  // Table selector modal state
  const [tableSelectorOpen, setTableSelectorOpen] = useState<TableSelectorState | null>(null);

  // ✨ Track host value for pre-connection warnings
  const [hostValues, setHostValues] = useState<Record<string, string>>({});

  // ✨ Local connection errors (for showing DiagnosticBadge immediately after failed connection)
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});

  const statusData = useIntegrationStatus(userId);

  const statusMap = useMemo(() => ({
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.meta,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
  }), [statusData]);

  const integrationsWithStatus: IntegrationWithStatus[] = useMemo(() => {
    return IntegrationRegistry.getAll().map(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      return {
        ...integration,
        connected: status?.connected || 'disconnected',
        error: status?.error || null,
        loading: status?.isLoading || false,
        credentialId: status?.credentialId,
      };
    });
  }, [statusMap]);

  const featuredIntegrations = useMemo(() => {
    const available = integrationsWithStatus.filter(i => !i.isComingSoon);
    const connected = available.filter(i => i.connected === 'connected');
    const notConnected = available.filter(i => i.connected !== 'connected');
    return [...connected, ...notConnected].slice(0, 4);
  }, [integrationsWithStatus]);

  const groupedIntegrations = useMemo(() => {
    const groups: Record<string, IntegrationWithStatus[]> = {};
    for (const integration of integrationsWithStatus) {
      if (!groups[integration.category]) groups[integration.category] = [];
      groups[integration.category].push(integration);
    }
    return groups;
  }, [integrationsWithStatus]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleSetupFieldChange = useCallback((integrationId: string, field: string, value: any) => {
    setSetupFields(prev => ({
      ...prev,
      [integrationId]: { ...(prev[integrationId] || {}), [field]: value },
    }));
    
    // ✨ Track host changes for pre-connection warnings
    if (field === 'host' || field === 'server') {
      setHostValues(prev => ({ ...prev, [integrationId]: value }));
    }
  }, []);

  const handleCancelSetup = useCallback(() => {
    setActiveSetup(null);
  }, []);

  const showConnectionError = (integrationId: string, errorMessage: string) => {
    // ✨ Guardar error en estado local para mostrar DiagnosticBadge
    setConnectionErrors(prev => ({ ...prev, [integrationId]: errorMessage }));
    
    const help = SERVICE_HELP[integrationId];
    toast.error('Error de conexión', {
      description: errorMessage,
      duration: 15000,
      action: help?.settingsUrl
        ? { label: 'Abrir panel', onClick: () => window.open(help.settingsUrl, '_blank') }
        : undefined,
    });
  };

  const handleConnectIntegration = async (integration: IntegrationWithStatus) => {
    if (integration.isComingSoon) return;
    
    if (!userId) {
      toast.error('Sesión requerida', { 
        description: 'Por favor, inicia sesión para conectar integraciones.' 
      });
      return;
    }
    
    setConnectingId(integration.id);

    try {
      // ── Notion ──
      if (integration.id === 'notion') {
        const redirectUri = `${window.location.origin}/api/integrations/notion/callback`;
        window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
        return;
      }

      // ── Shopify ──
      if (integration.id === 'shopify') {
        const shop = setupFields['shopify']?.shop;
        if (!shop) {
          toast.warning('Campo requerido', { description: 'Ingresa la URL de tu tienda Shopify.' });
          setConnectingId(null);
          return;
        }
        window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
        return;
      }

      // ── DATABASES ──
      if (integration.category === 'database') {
        // ✨ Obtener TODOS los campos para enviar, pero UI solo mostró básicos
        const allCredentialFields = IntegrationRegistry.getCredentialFields(integration.id);
        const fields = setupFields[integration.id] || {};

        // Validar solo campos requeridos que se muestran
        const basicFields = getBasicCredentialFields(allCredentialFields);
        for (const field of basicFields) {
          if (field.required && !fields[field.name] && field.default === undefined) {
            toast.warning('Campo requerido', {
              description: `"${field.displayName}" es obligatorio.${field.description ? ` ${field.description}` : ''}`,
              duration: 8000,
            });
            setConnectingId(null);
            return;
          }
        }

        // Construir credentials object con valores ingresados + defaults necesarios
        // Solo incluir campos básicos + campos con valores reales del usuario
        const credentials: Record<string, any> = {};
        for (const field of basicFields) {
          const userValue = fields[field.name];
          if (userValue !== undefined && userValue !== '') {
            credentials[field.name] = userValue;
          } else if (field.default !== undefined) {
            // Solo incluir defaults de campos básicos (no avanzados)
            credentials[field.name] = field.default;
          }
        }

        // POST { userId, credentials }
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, credentials }),
        });

        const data = await response.json();

        if (!response.ok) {
          showConnectionError(integration.id, data.error || data.message || `Error ${response.status}`);
          setConnectingId(null);
          return;
        }

        if (data.success) {
          setActiveSetup(null);
          setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
          
          // ✨ Limpiar error local tras conexión exitosa
          setConnectionErrors(prev => {
            const { [integration.id]: _, ...rest } = prev;
            return rest;
          });
          
          toast.success(`${integration.name} conectado`, {
            description: 'Descubriendo tablas... Selecciona qué datos debe aprender el sistema.',
            duration: 4000,
          });

          // Open table selector modal
          setTableSelectorOpen({
            service: integration.id,
            serviceName: integration.name,
            credentialId: data.credentialId,
          });
        }
        return;
      }

      // ── OTHER OAUTH ──
      const body: Record<string, any> = { userId };
      if (integration.id === 'microsoft') body.isEnterprise = isEnterprise;

      const response = await fetch(integration.connectPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message || `Error ${response.status}`);
      }

      const data = await response.json();
      if (data.authUrl) {
        window.location.href = data.authUrl;
      }

    } catch (error: any) {
      console.error(`Error connecting ${integration.id}:`, error);
      showConnectionError(integration.id, error.message || 'Error al conectar. Inténtalo de nuevo.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleDisconnect = async (integration: IntegrationWithStatus) => {
    if (!userId) {
      toast.error('Sesión requerida');
      return;
    }
    
    try {
      const response = await fetch(`/api/integrations/${integration.id}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Error al desconectar');
      }
      toast.success(`${integration.name} desconectado`, {
        description: 'Los datos sincronizados serán eliminados.',
      });
      statusData.refetch();
    } catch (error: any) {
      toast.error('Error', { description: error.message });
    }
  };

  const handleConfigureTables = (integration: IntegrationWithStatus) => {
    if (integration.credentialId) {
      setTableSelectorOpen({
        service: integration.id,
        serviceName: integration.name,
        credentialId: integration.credentialId,
      });
    }
  };

  // ============================================================================
  // RENDER HELPERS
  // ============================================================================

  const renderCredentialField = (
    integration: IntegrationWithStatus, 
    field: CredentialField, 
    index: number
  ) => {
    const fieldValue = setupFields[integration.id]?.[field.name] 
      ?? (field.default !== undefined ? field.default : '');

    // Campo tipo options (select/dropdown)
    if (field.type === 'options' && field.options) {
      return (
        <div key={field.name} className={styles.setupField}>
          <label htmlFor={`${integration.id}-${field.name}`}>
            {field.displayName}
            {field.required && <span className={styles.required}> *</span>}
          </label>
          {field.description && (
            <span style={{
              fontSize: '11px', 
              color: darkMode ? '#9ca3af' : '#6b7280',
              display: 'block', 
              marginBottom: '4px',
            }}>
              {field.description}
            </span>
          )}
          <select
            id={`${integration.id}-${field.name}`}
            value={fieldValue}
            onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
            className={styles.input}
            style={{ cursor: 'pointer' }}
          >
            {field.options.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.name}
              </option>
            ))}
          </select>
        </div>
      );
    }

    // Campo tipo boolean (checkbox/toggle) - No debería aparecer en básicos, pero por si acaso
    if (field.type === 'boolean') {
      return (
        <div key={field.name} className={styles.setupField}>
          <label 
            htmlFor={`${integration.id}-${field.name}`}
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              gap: '8px',
              cursor: 'pointer',
            }}
          >
            <input
              id={`${integration.id}-${field.name}`}
              type="checkbox"
              checked={fieldValue === true || fieldValue === 'true'}
              onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.checked)}
              style={{ width: '16px', height: '16px' }}
            />
            <span>{field.displayName}</span>
          </label>
          {field.description && (
            <span style={{
              fontSize: '11px', 
              color: darkMode ? '#9ca3af' : '#6b7280',
              display: 'block', 
              marginTop: '4px',
              marginLeft: '24px',
            }}>
              {field.description}
            </span>
          )}
        </div>
      );
    }

    // Campo string/number/password (input)
    return (
      <div key={field.name} className={styles.setupField}>
        <label htmlFor={`${integration.id}-${field.name}`}>
          {field.displayName}
          {field.required && <span className={styles.required}> *</span>}
        </label>
        {field.description && (
          <span style={{
            fontSize: '11px', 
            color: darkMode ? '#9ca3af' : '#6b7280',
            display: 'block', 
            marginBottom: '4px',
          }}>
            {field.description}
          </span>
        )}
        <input
          id={`${integration.id}-${field.name}`}
          type={
            field.typeOptions?.password || field.type === 'password'
              ? 'password' 
              : field.type === 'number' 
                ? 'number' 
                : 'text'
          }
          placeholder={field.placeholder || ''}
          value={fieldValue}
          onChange={(e) => handleSetupFieldChange(
            integration.id, 
            field.name, 
            field.type === 'number' ? Number(e.target.value) : e.target.value
          )}
          className={styles.input}
        />
      </div>
    );
  };

  const renderSetupFields = (integration: IntegrationWithStatus) => {
    if (integration.connected === 'connected') return null;
    if (activeSetup !== integration.id) return null;

    // Shopify
    if (integration.id === 'shopify') {
      return (
        <div className={styles.setupFields}>
          <div className={styles.setupField}>
            <label>URL de tu tienda</label>
            <input
              type="text"
              placeholder="mi-tienda.myshopify.com"
              value={setupFields['shopify']?.shop || ''}
              onChange={(e) => handleSetupFieldChange('shopify', 'shop', e.target.value)}
              className={styles.input}
            />
          </div>
        </div>
      );
    }

    // Microsoft
    if (integration.id === 'microsoft') {
      return (
        <div className={styles.setupFields}>
          <div className={styles.setupField}>
            <label className={styles.checkboxLabel}>
              <input type="checkbox" checked={isEnterprise} onChange={(e) => setIsEnterprise(e.target.checked)} />
              Incluir Microsoft Teams (Enterprise)
            </label>
          </div>
        </div>
      );
    }

    // Databases - usar campos BÁSICOS del CredentialRegistry
    if (integration.category === 'database') {
      const allFields = IntegrationRegistry.getCredentialFields(integration.id);
      
      // ✨ FILTRAR: Solo mostrar campos básicos (sin displayOptions.show ni toggles)
      const basicFields = getBasicCredentialFields(allFields);
      
      if (basicFields.length === 0) {
        return (
          <div className={styles.setupFields}>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '13px' }}>
              Configuración no disponible para este servicio.
              <br />
              <small>
                credentialType: {integration.credentialType} no encontrado en CredentialRegistry
              </small>
            </p>
          </div>
        );
      }

      const help = SERVICE_HELP[integration.id];

      return (
        <div className={styles.setupFields}>
          {/* Help banner */}
          {help && (
            <div style={{
              padding: '10px 14px', 
              marginBottom: '14px', 
              borderRadius: '8px',
              backgroundColor: darkMode ? 'rgba(59,130,246,0.1)' : '#eff6ff',
              color: darkMode ? '#93c5fd' : '#1e40af',
              fontSize: '13px', 
              lineHeight: '1.5', 
              display: 'flex', 
              alignItems: 'flex-start', 
              gap: '8px',
            }}>
              <span style={{ flexShrink: 0 }}>💡</span>
              <span>
                {help.guide}
                {help.settingsUrl && (
                  <>
                    {' '}
                    <a
                      href={help.settingsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ textDecoration: 'underline', fontWeight: 500 }}
                    >
                      Abrir panel {'\u2192'}
                    </a>
                  </>
                )}
              </span>
            </div>
          )}

          {/* ✨ Renderizar solo campos BÁSICOS */}
          {basicFields.map((field, index) => renderCredentialField(integration, field, index))}

          <div className={styles.setupActions}>
            <button
              onClick={() => handleConnectIntegration(integration)}
              disabled={connectingId === integration.id}
              className={styles.connectButton}
            >
              {connectingId === integration.id ? 'Conectando...' : 'Guardar y Conectar'}
            </button>
            <button onClick={handleCancelSetup} className={styles.cancelButton}>
              Cancelar
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  const renderIntegrationCard = (integration: IntegrationWithStatus, isSmall: boolean = false) => {
    const isConnecting = connectingId === integration.id;
    const isSetupActive = activeSetup === integration.id;
    const needsSetup = integration.requiresSetup || integration.category === 'database';
    const isDatabase = integration.category === 'database';

    // ✨ Generate diagnostic badges
    const currentHost = hostValues[integration.id] || setupFields[integration.id]?.host || setupFields[integration.id]?.server;
    // Usar error local (connectionErrors) o error del estado (integration.error)
    const currentError = connectionErrors[integration.id] || integration.error;
    const errorBadge = currentError 
      ? generateBadgeFromError(currentError, currentHost)
      : null;
    const preWarning = isSetupActive && currentHost
      ? generatePreConnectionWarning(currentHost)
      : null;

    const cardClass = isSmall
      ? `${styles.integrationCard} ${styles.smallCard}`
      : styles.integrationCard;

    return (
      <div key={integration.id} className={cardClass}>
        <div className={isSmall ? styles.integrationLogoWrapperSmall : styles.integrationLogoWrapper}>
          <Image src={integration.logo} alt={`${integration.name} Logo`} fill style={{ objectFit: 'contain' }} />
        </div>

        <h3 className={isSmall ? styles.integrationNameSmall : styles.integrationName}>
          {integration.name}
          {integration.isBeta && <span className={styles.betaBadge}>Beta</span>}
          {integration.isEnterprise && <span className={styles.enterpriseBadge}>Enterprise</span>}
        </h3>

        <p className={isSmall ? styles.integrationDescriptionSmall : styles.integrationDescription}>
          {integration.description}
        </p>

        <div className={styles.typeBadge}>
          {integration.type === 'webhook' && 'Tiempo real'}
          {integration.type === 'polling' && 'Sincronización'}
        </div>

        {/* ✨ Pre-connection warning (shows while typing host for AWS/GCP/Azure) */}
        {!integration.error && preWarning?.show && (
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

        {renderSetupFields(integration)}

        <div className={styles.integrationActions}>
          {integration.loading || isConnecting ? (
            <Spinner color='blue' />
          ) : integration.isComingSoon ? (
            <span className={styles.comingSoonStatus}>Próximamente</span>
          ) : integration.connected === 'connected' ? (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={isSmall ? styles.connectedStatusSmall : styles.connectedStatus}>
                Conectado
              </span>
              {isDatabase && integration.credentialId && (
                <button
                  onClick={() => handleConfigureTables(integration)}
                  style={{
                    background: darkMode ? 'rgba(99, 102, 241, 0.15)' : 'rgba(99, 102, 241, 0.1)',
                    border: `1px solid ${darkMode ? 'rgba(99, 102, 241, 0.3)' : 'rgba(99, 102, 241, 0.2)'}`,
                    borderRadius: '6px',
                    color: darkMode ? '#a5b4fc' : '#6366f1',
                    cursor: 'pointer',
                    fontSize: '11px',
                    padding: '4px 10px',
                    fontWeight: 500,
                  }}
                >
                  Tablas
                </button>
              )}
              <button
                onClick={() => handleDisconnect(integration)}
                style={{
                  background: 'none', 
                  border: 'none',
                  color: darkMode ? '#6b7280' : '#9ca3af',
                  cursor: 'pointer', 
                  fontSize: '12px', 
                  textDecoration: 'underline',
                }}
              >
                Desconectar
              </button>
            </div>
          ) : needsSetup && !isSetupActive ? (
            <button
              onClick={() => {
                // Limpiar error local al reconfigurar
                setConnectionErrors(prev => {
                  const { [integration.id]: _, ...rest } = prev;
                  return rest;
                });
                setActiveSetup(integration.id);
              }}
              className={isSmall ? `${styles.buttonSmall} ${styles.configureButtonSmall}` : styles.configureButton}
            >
              Configurar
            </button>
          ) : !isSetupActive ? (
            <button
              onClick={() => handleConnectIntegration(integration)}
              disabled={isConnecting}
              className={isSmall ? `${styles.buttonSmall} ${styles.connectButtonSmall}` : styles.connectButton}
            >
              Conectar
            </button>
          ) : null}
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
                port: setupFields[integration.id]?.port,
                errorMessage: currentError || undefined,
              }}
              onRetry={() => {
                // Limpiar error local antes de reintentar
                setConnectionErrors(prev => {
                  const { [integration.id]: _, ...rest } = prev;
                  return rest;
                });
                handleConnectIntegration(integration);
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
    return (
      <div className={styles.loadingContainer}>
        <Spinner color="blue" />
        <p>Cargando...</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className={`${styles.integrationsPageContainer} ${darkMode ? styles.darkMode : ''}`}>
        <div className={styles.loadingContainer}>
          <p style={{ fontSize: '16px', color: darkMode ? '#9ca3af' : '#6b7280' }}>
            Inicia sesión para gestionar tus integraciones
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.integrationsPageContainer} ${darkMode ? styles.darkMode : ''}`}>
      <section className={styles.heroSection}>
        <h1 className={styles.heroHeadline}>
          Conecta tus Herramientas Favoritas y{' '}
          <span className={styles.lineBreakMobile}></span>
          Libera el Potencial de tu IA
        </h1>
        <p className={styles.heroSubheadline}>
          Nuestra IA se integra con tus plataformas clave para automatizar tareas,
          obtener insights valiosos y optimizar tu negocio como nunca antes.
        </p>
      </section>

      <section className={styles.statsSection}>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().total}</span>
          <span className={styles.statLabel}>Integraciones</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().available}</span>
          <span className={styles.statLabel}>Disponibles</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>
            {integrationsWithStatus.filter(i => i.connected === 'connected').length}
          </span>
          <span className={styles.statLabel}>Conectadas</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().databases}</span>
          <span className={styles.statLabel}>Bases de Datos</span>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Integraciones Destacadas</h2>
        <div className={styles.featuredIntegrationsGrid}>
          {featuredIntegrations.map(integration => renderIntegrationCard(integration, false))}
        </div>
      </section>

      {Object.entries(groupedIntegrations).map(([category, integrations]) => (
        <section key={category} className={styles.section}>
          <h2 className={styles.sectionTitle}>
            {CATEGORY_LABELS[category as IntegrationCategory] || category}
          </h2>
          <div className={styles.allIntegrationsGrid}>
            {integrations.map(integration => renderIntegrationCard(integration, true))}
          </div>
        </section>
      ))}

      {/* TABLE SELECTOR MODAL */}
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