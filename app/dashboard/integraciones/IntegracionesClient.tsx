/**
 * Integrations Client Component - v4.3.1 "Knowledge Base"
 * 
 * v4.3.1 FIXES:
 * - handleConnectIntegration: guards with isLoaded before showing session toast
 * - handleDisconnect: same isLoaded guard
 * 
 * v4.3 CHANGES:
 * - Added NotionPageSelectorModal (auto-opens after Notion OAuth callback)
 * - Added DriveFileSelectorModal (auto-opens after Drive OAuth callback)
 * - StatusPill: "Páginas" button for Notion, "Archivos" button for Drive
 * - Expanded content: manage buttons for Notion pages and Drive files
 * - Callback detection for both notion and drive OAuth returns
 * 
 * v4.2: +BoxFolderSelectorModal
 * 
 * OAuth → Redirect flow
 * Databases → Formulario inline → TableSelectorModal
 * Credential Services → Formulario inline
 * Box → OAuth → BoxFolderSelectorModal
 * Notion → OAuth → NotionPageSelectorModal
 * Drive → OAuth → DriveFileSelectorModal
 */

'use client';

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { useSearchParams, useRouter } from 'next/navigation';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser, useAuth } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';
import TableSelectorModal from '@/components/dashboard/modals/TableSelectorModal';
import BoxFolderSelectorModal from '@/components/dashboard/modals/Boxfolderselectormodal';
import NotionPageSelectorModal from '@/components/dashboard/modals/Notionpageselectormodal';
import DriveFileSelectorModal from '@/components/dashboard/modals/Drivefileselectormodal';
import { 
  IntegrationRegistry, 
  IntegrationDefinition,
  IntegrationCategory,
  CATEGORY_LABELS,
} from './lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';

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
// CATEGORY CONFIG
// ============================================================================

const CATEGORY_FILTERS: Record<string, string> = {
  all: 'Todas',
  ...CATEGORY_LABELS,
};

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
  cloudflare: {
    guide: 'Crea un API Token en tu perfil de Cloudflare con los permisos necesarios para los recursos que quieras gestionar.',
    settingsUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  },
  hubspot: {
    guide: 'Crea una Private App en HubSpot y copia el Access Token. Settings → Integrations → Private Apps.',
    settingsUrl: 'https://app.hubspot.com/private-apps/',
  },
  figma: {
    guide: 'Genera un Personal Access Token en Figma → Settings → Security → Personal Access Tokens.',
    settingsUrl: 'https://www.figma.com/settings',
  },
};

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

const BookIcon = ({ size = 14, className = '' }: { size?: number; className?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
  </svg>
);

const BookCheckIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    <polyline points="9 10 11 12 15 8" />
  </svg>
);

const SearchIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const ChevronDownIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" 
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

function LearningProgressBar({ 
  isConnecting, 
  isConnected 
}: { 
  isConnecting: boolean; 
  isConnected: boolean;
}) {
  return (
    <div className={styles.learningBar}>
      {isConnecting && (
        <div className={styles.learningBarFill}>
          <div className={styles.learningBarShimmer} />
        </div>
      )}
      {isConnected && <div className={styles.learningBarComplete} />}
    </div>
  );
}

/** Services that have content selector modals */
const CONTENT_SELECTOR_SERVICES: Record<string, { label: string; emoji: string }> = {
  box: { label: 'Carpetas', emoji: '📦' },
  notion: { label: 'Páginas', emoji: '📝' },
  drive: { label: 'Archivos', emoji: '📁' },
};

function StatusPill({ 
  connected, 
  loading, 
  isConnecting,
  isDatabase,
  serviceId,
  credentialId,
  onConfigureTables,
  onOpenContentSelector,
}: { 
  connected: string; 
  loading: boolean;
  isConnecting: boolean;
  isDatabase: boolean;
  serviceId: string;
  credentialId?: string;
  onConfigureTables?: () => void;
  onOpenContentSelector?: () => void;
}) {
  if (loading || isConnecting) {
    return (
      <span className={`${styles.statusPill} ${styles.statusLearning}`}>
        <BookIcon size={13} className={styles.spinSlow} />
        Aprendiendo…
      </span>
    );
  }

  if (connected === 'connected') {
    const selectorConfig = CONTENT_SELECTOR_SERVICES[serviceId];

    return (
      <div className={styles.statusPillGroup}>
        <span className={`${styles.statusPill} ${styles.statusLearned}`}>
          <BookCheckIcon size={13} />
          Aprendido
        </span>
        {isDatabase && credentialId && (
          <button onClick={onConfigureTables} className={styles.tablesBtn}>
            Tablas
          </button>
        )}
        {selectorConfig && (
          <button onClick={onOpenContentSelector} className={styles.tablesBtn}>
            {selectorConfig.label}
          </button>
        )}
      </div>
    );
  }

  if (connected === 'error') {
    return (
      <span className={`${styles.statusPill} ${styles.statusError}`}>
        ⚠ Error
      </span>
    );
  }

  return null;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const { isSignedIn } = useAuth();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const router = useRouter();

  // ── Business state ──
  const [setupFields, setSetupFields] = useState<Record<string, Record<string, any>>>({});
  const [activeSetup, setActiveSetup] = useState<string | null>(null);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [isEnterprise, setIsEnterprise] = useState(false);
  const [tableSelectorOpen, setTableSelectorOpen] = useState<TableSelectorState | null>(null);
  const [hostValues, setHostValues] = useState<Record<string, string>>({});
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});

  // ── Content selector modals ──
  const [boxSelectorOpen, setBoxSelectorOpen] = useState(false);
  const [notionSelectorOpen, setNotionSelectorOpen] = useState(false);
  const [driveSelectorOpen, setDriveSelectorOpen] = useState(false);

  // ── UI state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const contentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const statusData = useIntegrationStatus(userId);

  // ============================================================================
  // DETECT OAUTH CALLBACKS → Auto-open content selectors
  // ============================================================================

  useEffect(() => {
    const status = searchParams.get('status');
    const message = searchParams.get('message') || '';
    const tab = searchParams.get('tab');

    // Only process if we're on the connections tab
    if (!userId || tab !== 'connections') return;

    // Helper to clean URL params
    const cleanUrl = (...paramsToRemove: string[]) => {
      const url = new URL(window.location.href);
      for (const p of paramsToRemove) url.searchParams.delete(p);
      router.replace(url.pathname + url.search, { scroll: false });
    };

    // ── BOX callback ──
    const service = searchParams.get('service');
    if (status === 'success' && service === 'box') {
      cleanUrl('status', 'service', 'message');
      setTimeout(() => {
        setBoxSelectorOpen(true);
        toast.success('Box conectado', {
          description: 'Selecciona qué carpetas debe aprender el sistema.',
          duration: 4000,
        });
      }, 500);
      return;
    }

    if (status === 'error' && service === 'box') {
      const errorMsg = searchParams.get('error') || 'Error al conectar Box';
      toast.error('Error de conexión con Box', { description: errorMsg, duration: 8000 });
      cleanUrl('status', 'service', 'error', 'message');
      return;
    }

    // ── NOTION callback ──
    if (status === 'success' && service === 'notion') {
      cleanUrl('status', 'service', 'message');
      setTimeout(() => {
        setNotionSelectorOpen(true);
        toast.success('Notion conectado', {
          description: 'Selecciona qué páginas debe aprender el sistema.',
          duration: 4000,
        });
      }, 500);
      return;
    }

    if (status === 'error' && service === 'notion') {
      const errorMsg = searchParams.get('error') || 'Error al conectar Notion';
      toast.error('Error de conexión con Notion', { description: errorMsg, duration: 8000 });
      cleanUrl('status', 'service', 'error', 'message');
      return;
    }

    // ── DRIVE callback ──
    if (status === 'success' && service === 'drive') {
      cleanUrl('status', 'service', 'message');
      setTimeout(() => {
        setDriveSelectorOpen(true);
        toast.success('Google Drive conectado', {
          description: 'Selecciona qué archivos debe aprender el sistema.',
          duration: 4000,
        });
      }, 500);
      return;
    }

    if (status === 'error' && service === 'drive') {
      const errorMsg = searchParams.get('error') || 'Error al conectar Google Drive';
      toast.error('Error de conexión con Drive', { description: errorMsg, duration: 8000 });
      cleanUrl('status', 'service', 'error', 'message');
      return;
    }

    // ── Generic error callback ──
    if (status === 'error' && message) {
      toast.error('Error de conexión', { description: decodeURIComponent(message), duration: 8000 });
      cleanUrl('status', 'message');
    }
  }, [searchParams, userId, router]);

  // ============================================================================
  // STATUS MAP + INTEGRATIONS
  // ============================================================================

  const statusMap = useMemo(() => ({
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.meta,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    box: statusData.box,
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
    cloudflare: statusData.cloudflare,
    hubspot: statusData.hubspot,
    figma: statusData.figma,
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

  const filteredIntegrations = useMemo(() => {
    return integrationsWithStatus.filter(i => {
      const matchCategory = activeCategory === 'all' || i.category === activeCategory;
      const matchSearch = !searchQuery || 
        i.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        i.description.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCategory && matchSearch;
    });
  }, [integrationsWithStatus, activeCategory, searchQuery]);

  const stats = useMemo(() => {
    const registryStats = IntegrationRegistry.getStats();
    const connectedCount = integrationsWithStatus.filter(i => i.connected === 'connected').length;
    const learningCount = integrationsWithStatus.filter(i => i.loading || connectingId === i.id).length;
    return {
      total: registryStats.total,
      available: registryStats.available,
      learned: connectedCount,
      learning: learningCount,
    };
  }, [integrationsWithStatus, connectingId]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleSetupFieldChange = useCallback((integrationId: string, field: string, value: any) => {
    setSetupFields(prev => ({
      ...prev,
      [integrationId]: { ...(prev[integrationId] || {}), [field]: value },
    }));
    if (field === 'host' || field === 'server') {
      setHostValues(prev => ({ ...prev, [integrationId]: value }));
    }
  }, []);

  const showConnectionError = (integrationId: string, errorMessage: string) => {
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

  /** Open the content selector modal for a given service */
  const openContentSelector = useCallback((serviceId: string) => {
    switch (serviceId) {
      case 'box': setBoxSelectorOpen(true); break;
      case 'notion': setNotionSelectorOpen(true); break;
      case 'drive': setDriveSelectorOpen(true); break;
    }
  }, []);

  const handleConnectIntegration = useCallback(async (integration: IntegrationWithStatus) => {
    if (integration.isComingSoon) return;
    
    // ✅ FIX: Guard against Clerk still loading after OAuth redirect.
    // If isLoaded is false, Clerk is still hydrating — tell user to wait.
    // If isLoaded is true but no userId, session is genuinely missing.
    if (!userId) {
      if (!isLoaded) {
        toast.info('Cargando sesión…', { description: 'Espera un momento e inténtalo de nuevo.' });
      } else {
        toast.error('Sesión requerida', { description: 'Por favor, inicia sesión para conectar integraciones.' });
      }
      return;
    }
    
    setConnectingId(integration.id);

    try {
      // ── Notion (OAuth redirect) ──
      if (integration.id === 'notion') {
        const redirectUri = `${window.location.origin}/api/integrations/notion/callback`;
        window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
        return;
      }

      // ── Drive (OAuth redirect) ──
      if (integration.id === 'drive') {
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        const data = await response.json();
        if (data.authUrl) window.location.href = data.authUrl;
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

      // ── Box (OAuth redirect) ──
      if (integration.id === 'box') {
        const response = await fetch(integration.connectPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        const data = await response.json();
        if (data.authUrl) window.location.href = data.authUrl;
        return;
      }

      // ── DATABASES & CREDENTIAL SERVICES ──
      if (integration.category === 'database' || 
          ['cloudflare', 'hubspot', 'figma'].includes(integration.id)) {
        const allCredentialFields = IntegrationRegistry.getCredentialFields(integration.id);
        const fields = setupFields[integration.id] || {};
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

        const data = await response.json();

        if (!response.ok) {
          showConnectionError(integration.id, data.error || data.message || `Error ${response.status}`);
          setConnectingId(null);
          return;
        }

        if (data.success) {
          setActiveSetup(null);
          setExpandedId(null);
          setSetupFields(prev => ({ ...prev, [integration.id]: {} }));
          setConnectionErrors(prev => { const { [integration.id]: _, ...rest } = prev; return rest; });
          
          if (integration.category === 'database') {
            toast.success(`${integration.name} — Aprendido`, {
              description: 'Descubriendo tablas… Selecciona qué datos debe aprender el sistema.',
              duration: 4000,
            });
            setTableSelectorOpen({
              service: integration.id,
              serviceName: integration.name,
              credentialId: data.credentialId,
            });
          } else {
            toast.success(`${integration.name} — Aprendido`, {
              description: 'Conexión establecida correctamente.',
              duration: 4000,
            });
            statusData.refetch();
          }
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
      if (data.authUrl) window.location.href = data.authUrl;

    } catch (error: any) {
      console.error(`Error connecting ${integration.id}:`, error);
      showConnectionError(integration.id, error.message || 'Error al conectar. Inténtalo de nuevo.');
    } finally {
      setConnectingId(null);
    }
  }, [userId, isLoaded, isSignedIn, isEnterprise, setupFields, statusData]);

  const handleDisconnect = async (integration: IntegrationWithStatus) => {
    // ✅ FIX: Same guard
    if (!userId) {
      if (!isLoaded) {
        toast.info('Cargando sesión…', { description: 'Espera un momento.' });
      } else {
        toast.error('Sesión requerida');
      }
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
      toast.success(`${integration.name} — Olvidado`, {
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

  const handleToggleRow = useCallback((integrationId: string) => {
    setExpandedId(prev => prev === integrationId ? null : integrationId);
  }, []);

  const handleLearnClick = useCallback((integration: IntegrationWithStatus) => {
    const needsSetup = integration.requiresSetup || integration.category === 'database';
    if (needsSetup) {
      setConnectionErrors(prev => { const { [integration.id]: _, ...rest } = prev; return rest; });
      setActiveSetup(integration.id);
      setExpandedId(integration.id);
    } else {
      handleConnectIntegration(integration);
    }
  }, [handleConnectIntegration]);

  // ============================================================================
  // RENDER: Credential fields
  // ============================================================================

  const renderCredentialField = (
    integration: IntegrationWithStatus, 
    field: CredentialField, 
    index: number
  ) => {
    const fieldValue = setupFields[integration.id]?.[field.name] 
      ?? (field.default !== undefined ? field.default : '');

    if (field.type === 'options' && field.options) {
      return (
        <div key={field.name} className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={`${integration.id}-${field.name}`}>
            {field.displayName}
            {field.required && <span className={styles.required}> *</span>}
          </label>
          {field.description && <span className={styles.fieldHint}>{field.description}</span>}
          <select
            id={`${integration.id}-${field.name}`}
            value={fieldValue}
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
          <label className={styles.fieldCheckboxLabel} htmlFor={`${integration.id}-${field.name}`}>
            <input
              id={`${integration.id}-${field.name}`}
              type="checkbox"
              checked={fieldValue === true || fieldValue === 'true'}
              onChange={(e) => handleSetupFieldChange(integration.id, field.name, e.target.checked)}
              className={styles.fieldCheckbox}
            />
            <span>{field.displayName}</span>
          </label>
          {field.description && <span className={styles.fieldHint} style={{ marginLeft: '24px' }}>{field.description}</span>}
        </div>
      );
    }

    return (
      <div key={field.name} className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor={`${integration.id}-${field.name}`}>
          {field.displayName}
          {field.required && <span className={styles.required}> *</span>}
        </label>
        {field.description && <span className={styles.fieldHint}>{field.description}</span>}
        <input
          id={`${integration.id}-${field.name}`}
          type={
            field.typeOptions?.password || field.type === 'password'
              ? 'password' 
              : field.type === 'number' ? 'number' : 'text'
          }
          placeholder={field.placeholder || ''}
          value={fieldValue}
          onChange={(e) => handleSetupFieldChange(
            integration.id, field.name,
            field.type === 'number' ? Number(e.target.value) : e.target.value
          )}
          className={styles.fieldInput}
        />
      </div>
    );
  };

  // ============================================================================
  // RENDER: Expanded panel content
  // ============================================================================

  const renderExpandedContent = (integration: IntegrationWithStatus) => {
    const isConnecting = connectingId === integration.id;
    const isSetupActive = activeSetup === integration.id;
    const isDatabase = integration.category === 'database';
    const isCredentialService = ['cloudflare', 'hubspot', 'figma'].includes(integration.id);
    const currentHost = hostValues[integration.id] || setupFields[integration.id]?.host || setupFields[integration.id]?.server;
    const currentError = connectionErrors[integration.id] || integration.error;
    const errorBadge = currentError ? generateBadgeFromError(currentError, currentHost) : null;
    const preWarning = isSetupActive && currentHost ? generatePreConnectionWarning(currentHost) : null;
    const selectorConfig = CONTENT_SELECTOR_SERVICES[integration.id];

    // Connected state
    if (integration.connected === 'connected') {
      return (
        <div className={styles.expandedBody}>
          <p className={styles.expandedInfoText}>
            La IA ha incorporado los datos de {integration.name} a su base de conocimiento.
            Los flujos inteligentes pueden utilizar esta información.
          </p>
          {/* Content selector button for Box/Notion/Drive */}
          {selectorConfig && (
            <button
              onClick={() => openContentSelector(integration.id)}
              className={styles.tablesBtn}
              style={{ marginBottom: 12 }}
            >
              {selectorConfig.emoji} Gestionar {selectorConfig.label.toLowerCase()}
            </button>
          )}
          <div className={styles.expandedActions}>
            <button onClick={() => handleDisconnect(integration)} className={styles.forgetBtn}>
              Olvidar integración
            </button>
          </div>
        </div>
      );
    }

    // Shopify setup
    if (integration.id === 'shopify' && isSetupActive) {
      return (
        <div className={styles.expandedBody}>
          <div className={styles.fieldsGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>URL de tu tienda</label>
              <input
                type="text"
                placeholder="mi-tienda.myshopify.com"
                value={setupFields['shopify']?.shop || ''}
                onChange={(e) => handleSetupFieldChange('shopify', 'shop', e.target.value)}
                className={styles.fieldInput}
              />
            </div>
          </div>
          <div className={styles.expandedActions}>
            <button onClick={() => handleConnectIntegration(integration)} disabled={isConnecting} className={styles.learnSubmitBtn}>
              <BookIcon size={13} />
              {isConnecting ? 'Aprendiendo…' : 'Guardar y Aprender'}
            </button>
            <button onClick={() => { setActiveSetup(null); setExpandedId(null); }} className={styles.cancelBtn}>Cancelar</button>
          </div>
        </div>
      );
    }

    // Microsoft setup
    if (integration.id === 'microsoft' && isSetupActive) {
      return (
        <div className={styles.expandedBody}>
          <div className={styles.fieldGroup}>
            <label className={styles.fieldCheckboxLabel}>
              <input type="checkbox" checked={isEnterprise} onChange={(e) => setIsEnterprise(e.target.checked)} className={styles.fieldCheckbox} />
              <span>Incluir Microsoft Teams (Enterprise)</span>
            </label>
          </div>
          <div className={styles.expandedActions}>
            <button onClick={() => handleConnectIntegration(integration)} disabled={isConnecting} className={styles.learnSubmitBtn}>
              <BookIcon size={13} />
              {isConnecting ? 'Aprendiendo…' : 'Guardar y Aprender'}
            </button>
            <button onClick={() => { setActiveSetup(null); setExpandedId(null); }} className={styles.cancelBtn}>Cancelar</button>
          </div>
        </div>
      );
    }

    // Database & credential service setup
    if ((isDatabase || isCredentialService) && isSetupActive) {
      const allFields = IntegrationRegistry.getCredentialFields(integration.id);
      const basicFields = getBasicCredentialFields(allFields);

      if (basicFields.length === 0) {
        return (
          <div className={styles.expandedBody}>
            <p className={styles.expandedInfoText}>Configuración no disponible para este servicio.</p>
          </div>
        );
      }

      const help = SERVICE_HELP[integration.id];

      return (
        <div className={styles.expandedBody}>
          {preWarning?.show && (
            <div className={styles.diagnosticWrapper}>
              <DiagnosticBadge type={preWarning.type} message={preWarning.message}
                context={{ service: integration.id, serviceName: integration.name, host: currentHost }}
                showPreConnectionWarning={true} />
            </div>
          )}
          {help && (
            <div className={styles.helpBanner}>
              <span className={styles.helpBannerIcon}>💡</span>
              <span>
                {help.guide}
                {help.settingsUrl && (
                  <> <a href={help.settingsUrl} target="_blank" rel="noopener noreferrer" className={styles.helpLink}>Abrir panel →</a></>
                )}
              </span>
            </div>
          )}
          <div className={styles.fieldsGrid}>
            {basicFields.map((field, index) => renderCredentialField(integration, field, index))}
          </div>
          {errorBadge?.show && (
            <div className={styles.diagnosticWrapper}>
              <DiagnosticBadge type={errorBadge.type} message={errorBadge.message}
                context={{ service: integration.id, serviceName: integration.name, host: currentHost, port: setupFields[integration.id]?.port, errorMessage: currentError || undefined }}
                onRetry={() => { setConnectionErrors(prev => { const { [integration.id]: _, ...rest } = prev; return rest; }); handleConnectIntegration(integration); }} />
            </div>
          )}
          {!errorBadge?.show && currentError && <p className={styles.errorInline}>{currentError}</p>}
          <div className={styles.expandedActions}>
            <button onClick={() => handleConnectIntegration(integration)} disabled={isConnecting} className={styles.learnSubmitBtn}>
              <BookIcon size={13} />
              {isConnecting ? 'Aprendiendo…' : 'Guardar y Aprender'}
            </button>
            <button onClick={() => { setActiveSetup(null); setExpandedId(null); }} className={styles.cancelBtn}>Cancelar</button>
          </div>
          <p className={styles.encryptionNote}>🔒 Conexión cifrada · Solo campos esenciales</p>
        </div>
      );
    }

    // Default info panel
    return (
      <div className={styles.expandedBody}>
        <p className={styles.expandedInfoText}>
          Conecta {integration.name} para que la IA aprenda de tus datos y pueda crear flujos inteligentes.
        </p>
        <div className={styles.expandedTags}>
          {integration.type === 'webhook' && <span className={styles.techTag}>Tiempo real</span>}
          {integration.type === 'polling' && <span className={styles.techTag}>Sincronización</span>}
          <span className={styles.techTag}>OAuth 2.0</span>
          <span className={styles.techTag}>Cifrado E2E</span>
        </div>
        {errorBadge?.show && (
          <div className={styles.diagnosticWrapper}>
            <DiagnosticBadge type={errorBadge.type} message={errorBadge.message}
              context={{ service: integration.id, serviceName: integration.name, host: currentHost, errorMessage: currentError || undefined }}
              onRetry={() => { setConnectionErrors(prev => { const { [integration.id]: _, ...rest } = prev; return rest; }); handleConnectIntegration(integration); }} />
          </div>
        )}
        {!errorBadge?.show && currentError && <p className={styles.errorInline}>{currentError}</p>}
      </div>
    );
  };

  // ============================================================================
  // RENDER: Integration row
  // ============================================================================

  const renderIntegrationRow = (integration: IntegrationWithStatus, index: number) => {
    const isConnecting = connectingId === integration.id;
    const isExpanded = expandedId === integration.id;
    const needsSetup = integration.requiresSetup || integration.category === 'database';
    const isDatabase = integration.category === 'database';
    const isComingSoon = integration.isComingSoon;
    const isConnected = integration.connected === 'connected';

    const rowClasses = [
      styles.integrationRow,
      isExpanded ? styles.integrationRowExpanded : '',
      isConnected ? styles.integrationRowLearned : '',
      isConnecting ? styles.integrationRowLearning : '',
      isComingSoon ? styles.integrationRowComingSoon : '',
    ].filter(Boolean).join(' ');

    return (
      <div key={integration.id} className={rowClasses} style={{ animationDelay: `${index * 0.03}s` }}>
        <LearningProgressBar isConnecting={isConnecting || integration.loading} isConnected={isConnected} />

        <div className={styles.rowMain} onClick={() => !isComingSoon && handleToggleRow(integration.id)}>
          <div className={styles.rowLogo}>
            <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain' }} />
          </div>

          <div className={styles.rowInfo}>
            <div className={styles.rowNameLine}>
              <span className={styles.rowName}>{integration.name}</span>
              {integration.isBeta && <span className={styles.tagBeta}>Beta</span>}
              {integration.isEnterprise && <span className={styles.tagEnterprise}>Enterprise</span>}
              {isComingSoon && <span className={styles.tagComingSoon}>Próximamente</span>}
            </div>
            <span className={styles.rowDescription}>{integration.description}</span>
          </div>

          <StatusPill
            connected={integration.connected}
            loading={integration.loading}
            isConnecting={isConnecting}
            isDatabase={isDatabase}
            serviceId={integration.id}
            credentialId={integration.credentialId}
            onConfigureTables={() => handleConfigureTables(integration)}
            onOpenContentSelector={() => openContentSelector(integration.id)}
          />

          {!isComingSoon && !isConnected && !isConnecting && !integration.loading && (
            <button className={styles.learnBtn} onClick={(e) => { e.stopPropagation(); handleLearnClick(integration); }}>
              <BookIcon size={13} />
              <span>Aprender</span>
            </button>
          )}

          {isConnected && (
            <button className={styles.forgetBtnSmall} onClick={(e) => { e.stopPropagation(); handleDisconnect(integration); }}>
              Olvidar
            </button>
          )}

          {(isConnecting || integration.loading) && (
            <div className={styles.rowSpinner}><Spinner color="green" /></div>
          )}

          {!isComingSoon && (
            <div className={`${styles.rowChevron} ${isExpanded ? styles.rowChevronOpen : ''}`}>
              <ChevronDownIcon />
            </div>
          )}
        </div>

        <div className={`${styles.rowExpanded} ${isExpanded ? styles.rowExpandedOpen : ''}`}>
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

  if (!isLoaded || (isSignedIn && !userId)) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}><Spinner color="blue" /><p>Cargando…</p></div>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}>
          <p className={styles.loginPrompt}>Inicia sesión para gestionar tus integraciones</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
      
      {/* ── HEADER ── */}
      <div className={styles.pageInner}>
        <header className={styles.header}>
          <div className={styles.headerTitle}>
            <BookIcon size={22} />
            <h1>Base de conocimiento</h1>
          </div>
          <p className={styles.headerSubtitle}>
            Conecta tus herramientas y deja que la IA aprenda de tus datos. 
            Cada integración amplía el conocimiento del sistema para crear automatizaciones más inteligentes.
          </p>
        </header>

        {/* ── STATS ── */}
        <div className={styles.statsStrip}>
          <div className={styles.statItem}>
            <span className={styles.statNumber}>{stats.total}</span>
            <span className={styles.statLabel}>Integraciones</span>
          </div>
          <div className={styles.statDivider} />
          <div className={styles.statItem}>
            <span className={`${styles.statNumber} ${styles.statGreen}`}>{stats.learned}</span>
            <span className={styles.statLabel}>Aprendidas</span>
          </div>
          {stats.learning > 0 && (
            <>
              <div className={styles.statDivider} />
              <div className={styles.statItem}>
                <span className={`${styles.statNumber} ${styles.statGreenPulse}`}>{stats.learning}</span>
                <span className={styles.statLabel}>Aprendiendo</span>
              </div>
            </>
          )}
          <div className={styles.statDivider} />
          <div className={styles.statItem}>
            <span className={styles.statNumber}>{stats.available}</span>
            <span className={styles.statLabel}>Disponibles</span>
          </div>
        </div>

        {/* ── SEARCH + FILTERS ── */}
        <div className={styles.toolbar}>
          <div className={styles.searchWrapper}>
            <SearchIcon />
            <input type="text" placeholder="Buscar integración…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className={styles.searchInput} />
          </div>
          <div className={styles.categoryTabs}>
            {Object.entries(CATEGORY_FILTERS).map(([key, label]) => (
              <button key={key} onClick={() => setActiveCategory(key)} className={`${styles.categoryTab} ${activeCategory === key ? styles.categoryTabActive : ''}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* ── INTEGRATION LIST ── */}
        <div className={styles.integrationList}>
          {filteredIntegrations.map((integration, index) => renderIntegrationRow(integration, index))}
          {filteredIntegrations.length === 0 && (
            <div className={styles.emptyState}>No se encontraron integraciones</div>
          )}
        </div>
      </div>

      {/* ── TABLE SELECTOR MODAL (Databases) ── */}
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

      {/* ── BOX FOLDER SELECTOR MODAL ── */}
      {boxSelectorOpen && userId && (
        <BoxFolderSelectorModal
          userId={userId}
          onClose={() => { setBoxSelectorOpen(false); statusData.refetch(); }}
          onSyncStarted={(folderCount, fileCount) => {
            toast.success(`Aprendiendo ${fileCount} archivo${fileCount !== 1 ? 's' : ''} de ${folderCount} carpeta${folderCount !== 1 ? 's' : ''}`, {
              description: 'Los contenidos se han incorporado a la base de conocimiento.',
              duration: 5000,
            });
          }}
        />
      )}

      {/* ── NOTION PAGE SELECTOR MODAL ── */}
      {notionSelectorOpen && userId && (
        <NotionPageSelectorModal
          userId={userId}
          onClose={() => { setNotionSelectorOpen(false); statusData.refetch(); }}
          onSyncStarted={(pageCount) => {
            toast.success(`Aprendiendo ${pageCount} página${pageCount !== 1 ? 's' : ''}`, {
              description: 'Las páginas de Notion se han incorporado a la base de conocimiento.',
              duration: 5000,
            });
          }}
        />
      )}

      {/* ── DRIVE FILE SELECTOR MODAL ── */}
      {driveSelectorOpen && userId && (
        <DriveFileSelectorModal
          userId={userId}
          onClose={() => { setDriveSelectorOpen(false); statusData.refetch(); }}
          onSyncStarted={(fileCount) => {
            toast.success(`Aprendiendo ${fileCount} archivo${fileCount !== 1 ? 's' : ''}`, {
              description: 'Los archivos de Drive se han incorporado a la base de conocimiento.',
              duration: 5000,
            });
          }}
        />
      )}
    </div>
  );
}