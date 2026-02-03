// app/dashboard/integraciones/IntegracionesClient.tsx
/**
 * Integrations Client Component - v2.3
 * 
 * OAuth → Redirect flow
 * Databases → Formulario inline → POST { userId, credentials } → TableSelectorModal
 * 
 * NEW v2.3: 
 * - Incluye credentialId en IntegrationWithStatus
 * - Solo muestra botón "Tablas" si hay credentialId disponible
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

// ============================================================================
// TYPES
// ============================================================================

interface IntegrationWithStatus extends IntegrationDefinition {
  connected: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
  error?: string | null;
  loading: boolean;
  credentialId?: string;  // ✨ NEW: For databases - enables table selector
}

interface TableSelectorState {
  service: string;
  serviceName: string;
  credentialId: string;
}

// ============================================================================
// HELP PER SERVICE (for error toasts + guidance banners)
// ============================================================================

const SERVICE_HELP: Record<string, { guide: string; settingsUrl?: string }> = {
  supabase: {
    guide: 'Copia la URL de tu proyecto (ej: https://xxx.supabase.co) y el Service Role Secret desde Settings → API.',
    settingsUrl: 'https://supabase.com/dashboard/project/_/settings/api',
  },
  postgresql: {
    guide: 'Introduce el host, puerto, base de datos, usuario y contraseña de tu servidor PostgreSQL.',
  },
  mysql: {
    guide: 'Introduce el host, puerto, base de datos, usuario y contraseña de tu servidor MySQL.',
  },
  oracle: {
    guide: 'Copia el TNS connection string desde Oracle Cloud Console → Database Connection.',
    settingsUrl: 'https://cloud.oracle.com/',
  },
  sqlserver: {
    guide: 'Introduce el server name, puerto, base de datos, usuario y contraseña de SQL Server.',
  },
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const userId = user?.id;

  const [setupFields, setSetupFields] = useState<Record<string, Record<string, string>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [isEnterprise, setIsEnterprise] = useState(false);
  
  // Table selector modal state
  const [tableSelectorOpen, setTableSelectorOpen] = useState<TableSelectorState | null>(null);

  const statusData = useIntegrationStatus(userId ?? '');

  const statusMap = useMemo(() => ({
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.facebook,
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

  // ✨ FIXED: Now includes credentialId from statusData
  const integrationsWithStatus: IntegrationWithStatus[] = useMemo(() => {
    return IntegrationRegistry.getAll().map(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      return {
        ...integration,
        connected: status?.connected || 'disconnected',
        error: status?.error || null,
        loading: status?.isLoading || false,
        credentialId: status?.credentialId,  // ✨ NEW: Include credentialId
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

  const handleSetupFieldChange = useCallback((integrationId: string, field: string, value: string) => {
    setSetupFields(prev => ({
      ...prev,
      [integrationId]: { ...(prev[integrationId] || {}), [field]: value },
    }));
  }, []);

  const handleCancelSetup = useCallback(() => {
    setActiveSetup(null);
  }, []);

  const showConnectionError = (integrationId: string, errorMessage: string) => {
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
        const credentialFields = IntegrationRegistry.getCredentialFields(integration.id);
        const fields = setupFields[integration.id] || {};

        // Validar requeridos
        for (const field of credentialFields) {
          if (field.required && !fields[field.name]) {
            toast.warning('Campo requerido', {
              description: `"${field.displayName}" es obligatorio.${field.description ? ` ${field.description}` : ''}`,
              duration: 8000,
            });
            setConnectingId(null);
            return;
          }
        }

        // Construir credentials object
        const credentials: Record<string, string> = {};
        for (const field of credentialFields) {
          if (fields[field.name]) {
            credentials[field.name] = fields[field.name];
          } else if (field.default !== undefined) {
            credentials[field.name] = String(field.default);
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
          // ✨ Open table selector modal for databases
          setActiveSetup(null);
          setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
          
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

  // ✨ FIXED: Now uses credentialId from the integration object directly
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

    // Databases
    if (integration.category === 'database') {
      const fields = IntegrationRegistry.getCredentialFields(integration.id);
      if (fields.length === 0) {
        return (
          <div className={styles.setupFields}>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '13px' }}>
              Configuración no disponible para este servicio.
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
              padding: '10px 14px', marginBottom: '14px', borderRadius: '8px',
              backgroundColor: darkMode ? 'rgba(59,130,246,0.1)' : '#eff6ff',
              color: darkMode ? '#93c5fd' : '#1e40af',
              fontSize: '13px', lineHeight: '1.5', display: 'flex', alignItems: 'flex-start', gap: '8px',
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
                      Abrir panel →
                    </a>
                  </>
                )}
              </span>
            </div>
          )}

          {fields.map(field => (
            <div key={field.name} className={styles.setupField}>
              <label htmlFor={`${integration.id}-${field.name}`}>
                {field.displayName}
                {field.required && <span className={styles.required}> *</span>}
              </label>
              {field.description && (
                <span style={{
                  fontSize: '11px', color: darkMode ? '#9ca3af' : '#6b7280',
                  display: 'block', marginBottom: '4px',
                }}>
                  {field.description}
                </span>
              )}
              <input
                id={`${integration.id}-${field.name}`}
                type={field.typeOptions?.password ? 'password' : field.type === 'number' ? 'number' : 'text'}
                placeholder={field.placeholder || ''}
                value={setupFields[integration.id]?.[field.name] ?? (field.default !== undefined ? String(field.default) : '')}
                onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
                className={styles.input}
              />
            </div>
          ))}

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
          {integration.type === 'webhook' && '⚡ Tiempo real'}
          {integration.type === 'polling' && '🔄 Sincronización'}
        </div>

        {renderSetupFields(integration)}

        <div className={styles.integrationActions}>
          {integration.loading || isConnecting ? (
            <Spinner color='blue' />
          ) : integration.isComingSoon ? (
            <span className={styles.comingSoonStatus}>Próximamente</span>
          ) : integration.connected === 'connected' ? (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={isSmall ? styles.connectedStatusSmall : styles.connectedStatus}>
                ✓ Conectado
              </span>
              {/* ✨ FIXED: Only show button if credentialId exists */}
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
                  📊 Tablas
                </button>
              )}
              <button
                onClick={() => handleDisconnect(integration)}
                style={{
                  background: 'none', border: 'none',
                  color: darkMode ? '#6b7280' : '#9ca3af',
                  cursor: 'pointer', fontSize: '12px', textDecoration: 'underline',
                }}
              >
                Desconectar
              </button>
            </div>
          ) : needsSetup && !isSetupActive ? (
            <button
              onClick={() => setActiveSetup(integration.id)}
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

        {integration.error && <p className={styles.errorText}>{integration.error}</p>}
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