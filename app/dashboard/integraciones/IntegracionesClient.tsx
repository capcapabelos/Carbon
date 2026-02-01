// app/dashboard/integraciones/IntegracionesClient.tsx
/**
 * Integrations Client Component - CLEAN VERSION
 * 
 * 8 OAuth nativas + 6 Databases con worker
 * 
 * OAuth → Redirect flow
 * Databases → Formulario de credenciales inline
 */

'use client';

import { useState, useMemo, useCallback } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';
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
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const userId = user?.id;

  // Estado local
  const [setupFields, setSetupFields] = useState<Record<string, Record<string, string>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  
  // Para Microsoft Teams enterprise
  const [isEnterprise, setIsEnterprise] = useState(false);

  // Hook de status
  const statusData = useIntegrationStatus(userId ?? '');

  // Mapear status del hook a IDs de integración
  const statusMap = useMemo(() => ({
    // OAuth
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.facebook,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    // Databases
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
  }), [statusData]);

  // Combinar integraciones con status
  const integrationsWithStatus: IntegrationWithStatus[] = useMemo(() => {
    return IntegrationRegistry.getAll().map(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      return {
        ...integration,
        connected: status?.connected || 'disconnected',
        error: status?.error || null,
        loading: status?.isLoading || false,
      };
    });
  }, [statusMap]);

  // Featured (primeras 4 disponibles)
  const featuredIntegrations = useMemo(() => {
    const available = integrationsWithStatus.filter(i => !i.isComingSoon);
    const connected = available.filter(i => i.connected === 'connected');
    const notConnected = available.filter(i => i.connected !== 'connected');
    return [...connected, ...notConnected].slice(0, 4);
  }, [integrationsWithStatus]);

  // Agrupar por categoría
  const groupedIntegrations = useMemo(() => {
    const groups: Record<string, IntegrationWithStatus[]> = {};
    
    for (const integration of integrationsWithStatus) {
      if (!groups[integration.category]) {
        groups[integration.category] = [];
      }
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
      [integrationId]: {
        ...(prev[integrationId] || {}),
        [field]: value,
      },
    }));
  }, []);

  const handleCancelSetup = useCallback(() => {
    setActiveSetup(null);
    setErrorMessage(null);
  }, []);

  const handleConnectIntegration = async (integration: IntegrationWithStatus) => {
    if (integration.isComingSoon) return;
    
    setConnectingId(integration.id);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      // =====================================================================
      // OAUTH INTEGRATIONS - Redirect flow
      // =====================================================================
      
      // Notion - URL directa
      if (integration.id === 'notion') {
        const redirectUri = `${window.location.origin}/api/integrations/notion/callback`;
        window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
        return;
      }

      // Shopify - necesita shop URL
      if (integration.id === 'shopify') {
        const shop = setupFields['shopify']?.shop;
        if (!shop) {
          setErrorMessage('Ingresa la URL de tu tienda Shopify');
          setConnectingId(null);
          return;
        }
        window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
        return;
      }

      // =====================================================================
      // DATABASE INTEGRATIONS - Credential flow
      // =====================================================================
      
      if (integration.category === 'database') {
        const credentialFields = IntegrationRegistry.getCredentialFields(integration.id);
        const fields = setupFields[integration.id] || {};
        
        // Validar campos requeridos
        for (const field of credentialFields) {
          if (field.required && !fields[field.name]) {
            setErrorMessage(`El campo "${field.displayName}" es requerido`);
            setConnectingId(null);
            return;
          }
        }

        // Construir objeto de credenciales
        const credentials: Record<string, string> = {};
        for (const field of credentialFields) {
          if (fields[field.name]) {
            credentials[field.name] = fields[field.name];
          }
        }

        // Enviar a la API
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credentials }),
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || data.message || `Error ${response.status}`);
        }

        if (data.success) {
          setSuccessMessage(`${integration.name} conectado correctamente`);
          setActiveSetup(null);
          setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
          // Refrescar status
          statusData.refetch();
        }
        return;
      }

      // =====================================================================
      // OTHER OAUTH - API redirect
      // =====================================================================
      
      const body: Record<string, any> = { userId };
      
      if (integration.id === 'microsoft') {
        body.isEnterprise = isEnterprise;
      }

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
        return;
      }

    } catch (error: any) {
      console.error(`Error connecting ${integration.id}:`, error);
      setErrorMessage(error.message || 'Error al conectar. Inténtalo de nuevo.');
    } finally {
      setConnectingId(null);
    }
  };

  // ============================================================================
  // RENDER HELPERS
  // ============================================================================

  const renderSetupFields = (integration: IntegrationWithStatus) => {
    if (integration.connected === 'connected') return null;
    if (activeSetup !== integration.id) return null;

    // Shopify - campo especial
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

    // Microsoft - checkbox enterprise
    if (integration.id === 'microsoft') {
      return (
        <div className={styles.setupFields}>
          <div className={styles.setupField}>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={isEnterprise}
                onChange={(e) => setIsEnterprise(e.target.checked)}
              />
              Incluir Microsoft Teams (Enterprise)
            </label>
          </div>
        </div>
      );
    }

    // Databases - campos dinámicos desde CredentialRegistry
    if (integration.category === 'database') {
      const fields = IntegrationRegistry.getCredentialFields(integration.id);
      
      if (fields.length === 0) {
        return (
          <div className={styles.setupFields}>
            <p className={styles.noFieldsMessage}>
              Configuración no disponible. Verifica que las credenciales estén registradas.
            </p>
          </div>
        );
      }

      return (
        <div className={styles.setupFields}>
          {fields.map(field => (
            <div key={field.name} className={styles.setupField}>
              <label htmlFor={`${integration.id}-${field.name}`}>
                {field.displayName}
                {field.required && <span className={styles.required}> *</span>}
              </label>
              <input
                id={`${integration.id}-${field.name}`}
                type={field.typeOptions?.password ? 'password' : 'text'}
                placeholder={field.placeholder || field.description || ''}
                value={setupFields[integration.id]?.[field.name] || ''}
                onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.value)}
                className={styles.input}
              />
            </div>
          ))}
          
          {/* Botones de acción */}
          <div className={styles.setupActions}>
            <button
              onClick={() => handleConnectIntegration(integration)}
              disabled={connectingId === integration.id}
              className={styles.connectButton}
            >
              {connectingId === integration.id ? 'Conectando...' : 'Guardar y Conectar'}
            </button>
            <button
              onClick={handleCancelSetup}
              className={styles.cancelButton}
            >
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

    const cardClass = isSmall 
      ? `${styles.integrationCard} ${styles.smallCard}`
      : styles.integrationCard;

    return (
      <div key={integration.id} className={cardClass}>
        {/* Logo */}
        <div className={isSmall ? styles.integrationLogoWrapperSmall : styles.integrationLogoWrapper}>
          <Image
            src={integration.logo}
            alt={`${integration.name} Logo`}
            fill
            style={{ objectFit: 'contain' }}
          />
        </div>

        {/* Name + Badges */}
        <h3 className={isSmall ? styles.integrationNameSmall : styles.integrationName}>
          {integration.name}
          {integration.isBeta && <span className={styles.betaBadge}>Beta</span>}
          {integration.isEnterprise && <span className={styles.enterpriseBadge}>Enterprise</span>}
        </h3>

        {/* Description */}
        <p className={isSmall ? styles.integrationDescriptionSmall : styles.integrationDescription}>
          {integration.description}
        </p>

        {/* Type badge */}
        <div className={styles.typeBadge}>
          {integration.type === 'webhook' && '⚡ Tiempo real'}
          {integration.type === 'polling' && '🔄 Sincronización'}
        </div>

        {/* Setup fields (cuando está activo) */}
        {renderSetupFields(integration)}

        {/* Actions */}
        <div className={styles.integrationActions}>
          {integration.loading || isConnecting ? (
            <Spinner color='blue' />
          ) : integration.isComingSoon ? (
            <span className={styles.comingSoonStatus}>Próximamente</span>
          ) : integration.connected === 'connected' ? (
            <span className={isSmall ? styles.connectedStatusSmall : styles.connectedStatus}>
              ✓ Conectado
            </span>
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

        {/* Error específico de la integración */}
        {integration.error && (
          <p className={styles.errorText}>{integration.error}</p>
        )}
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
      {/* Hero */}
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

      {/* Messages */}
      {errorMessage && (
        <div className={styles.errorBanner}>
          <p>❌ {errorMessage}</p>
          <button onClick={() => setErrorMessage(null)}>✕</button>
        </div>
      )}

      {successMessage && (
        <div className={styles.successBanner}>
          <p>✅ {successMessage}</p>
          <button onClick={() => setSuccessMessage(null)}>✕</button>
        </div>
      )}

      {/* Stats */}
      <section className={styles.statsSection}>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().total}</span>
          <span className={styles.statLabel}>Integraciones</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().oauth}</span>
          <span className={styles.statLabel}>OAuth</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>{IntegrationRegistry.getStats().databases}</span>
          <span className={styles.statLabel}>Databases</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNumber}>
            {integrationsWithStatus.filter(i => i.connected === 'connected').length}
          </span>
          <span className={styles.statLabel}>Conectadas</span>
        </div>
      </section>

      {/* Featured */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Integraciones Destacadas</h2>
        <div className={styles.featuredIntegrationsGrid}>
          {featuredIntegrations.map(integration => renderIntegrationCard(integration, false))}
        </div>
      </section>

      {/* By Category */}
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
    </div>
  );
}