// app/dashboard/integraciones/lib/registry.ts
/**
 * Integrations Registry - v5.1
 * 
 * Incluye:
 * - 8 integraciones OAuth nativas (Gmail, Slack, Microsoft, Calendar, Drive, Shopify, Meta, Notion)
 * - 6 bases de datos con worker implementado (Oracle, MySQL, PostgreSQL, Supabase, SQL Server, DynamoDB)
 * - 4 integraciones v5.0: Box, Cloudflare, HubSpot, Figma
 * - 2 integraciones v5.1: Microsoft Excel, Microsoft Azure
 * 
 * Consume CredentialRegistry para campos dinámicos de credenciales.
 * 
 * 🔥 v5.1: +Microsoft Excel (OAuth2), +Microsoft Azure (OAuth2 + SharedKey)
 */

import { CredentialRegistry } from '@/lib/nodes/credentials/registry';

// ============================================================================
// TYPES
// ============================================================================

export type IntegrationType = 'webhook' | 'polling' | 'hybrid';
export type IntegrationCategory = 
  | 'communication'
  | 'email'
  | 'calendar'
  | 'ecommerce'
  | 'social'
  | 'database'
  | 'crm' 
  | 'cloud_storage'
  | 'productivity'
  | 'design'
  | 'infrastructure'
  | 'spreadsheet'
  | 'other';

export interface IntegrationDefinition {
  id: string;
  name: string;
  description: string;
  logo: string;
  category: IntegrationCategory;
  type: IntegrationType;
  credentialType: string;
  connectPath: string;
  queueName?: string;
  isEnterprise?: boolean;
  isBeta?: boolean;
  isComingSoon?: boolean;
  requiresSetup?: boolean;
}

// ============================================================================
// CATEGORY LABELS
// ============================================================================

export const CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  communication: '💬 Comunicación',
  email: '📧 Email',
  calendar: '📅 Calendario',
  ecommerce: '🛒 E-commerce',
  social: '📱 Redes Sociales',
  crm: '👥 CRM',
  database: '🗄️ Bases de Datos',
  cloud_storage: '☁️ Almacenamiento',
  productivity: '📝 Productividad',
  design: '🎨 Diseño',
  infrastructure: '🔧 Infraestructura',
  spreadsheet: '📊 Spreadsheets',
  other: '📦 Otros',
};

// ============================================================================
// INTEGRATIONS - ONLY PRODUCTION READY
// ============================================================================

export const INTEGRATIONS: IntegrationDefinition[] = [
  // =========================================================================
  // OAUTH NATIVAS (8)
  // =========================================================================
  
  // EMAIL
  {
    id: 'gmail',
    name: 'Gmail',
    description: 'Monitoriza y envía correos electrónicos.',
    logo: '/logos/gmail.svg',
    category: 'email',
    type: 'webhook',
    credentialType: 'gmailOAuth2Api',
    connectPath: '/api/integrations/gmail/connect',
    queueName: 'gmail-webhooks',
  },

  // COMMUNICATION
  {
    id: 'slack',
    name: 'Slack',
    description: 'Mensajes y notificaciones en tiempo real.',
    logo: '/logos/slack.png',
    category: 'communication',
    type: 'webhook',
    credentialType: 'slackOAuth2Api',
    connectPath: '/api/integrations/slack/connect',
    queueName: 'slack-webhooks',
  },
  {
    id: 'microsoft',
    name: 'Microsoft 365',
    description: 'Outlook, Calendario, OneDrive y Teams.',
    logo: '/logos/microsoft.png',
    category: 'communication',
    type: 'webhook',
    credentialType: 'microsoftOAuth2Api',
    connectPath: '/api/integrations/microsoft/connect',
    queueName: 'outlook-webhooks',
  },

  // CALENDAR
  {
    id: 'calendar',
    name: 'Google Calendar',
    description: 'Sincroniza eventos y disponibilidad.',
    logo: '/logos/calendar.png',
    category: 'calendar',
    type: 'webhook',
    credentialType: 'googleCalendarOAuth2Api',
    connectPath: '/api/integrations/calendar/connect',
  },

  // CLOUD STORAGE
  {
    id: 'drive',
    name: 'Google Drive',
    description: 'Accede a documentos y archivos.',
    logo: '/logos/drive.png',
    category: 'cloud_storage',
    type: 'webhook',
    credentialType: 'googleDriveOAuth2Api',
    connectPath: '/api/integrations/drive/connect',
  },

  // ECOMMERCE
  {
    id: 'shopify',
    name: 'Shopify',
    description: 'Órdenes, productos e inventario.',
    logo: '/logos/shopify-white.png',
    category: 'ecommerce',
    type: 'webhook',
    credentialType: 'shopifyOAuth2Api',
    connectPath: '/api/integrations/shopify/connect',
    queueName: 'shopify-webhooks',
    requiresSetup: true,
  },

  // SOCIAL
  {
    id: 'meta',
    name: 'Meta',
    description: 'Facebook Ads, Instagram y WhatsApp Business.',
    logo: '/logos/meta.png',
    category: 'social',
    type: 'webhook',
    credentialType: 'facebookGraphApi',
    connectPath: '/api/integrations/meta/connect',
    queueName: 'meta-webhooks',
  },

  // PRODUCTIVITY
  {
    id: 'notion',
    name: 'Notion',
    description: 'Bases de datos y páginas de Notion.',
    logo: '/logos/notion.png',
    category: 'productivity',
    type: 'polling',
    credentialType: 'notionOAuth2Api',
    connectPath: '/api/integrations/notion/connect',
  },

  // =========================================================================
  // DATABASES CON WORKER (6)
  // =========================================================================
  {
    id: 'oracle',
    name: 'Oracle Database',
    description: 'Conecta tu base de datos Oracle empresarial.',
    logo: '/logos/oracle.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'oracleDBApi',  
    connectPath: '/api/integrations/oracle/connect',
    queueName: 'oracle-polling',
    requiresSetup: true,
  },
  {
    id: 'mysql',
    name: 'MySQL',
    description: 'Conecta tu base de datos MySQL o MariaDB.',
    logo: '/logos/mysql.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'mySql',
    connectPath: '/api/integrations/mysql/connect',
    queueName: 'mysql-polling',
    requiresSetup: true,
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    description: 'Conecta tu base de datos PostgreSQL.',
    logo: '/logos/postgres.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'postgres',
    connectPath: '/api/integrations/postgresql/connect',
    queueName: 'postgresql-polling',
    requiresSetup: true,
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'PostgreSQL con API REST y realtime.',
    logo: '/logos/supabase.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'supabaseApi',
    connectPath: '/api/integrations/supabase/connect',
    queueName: 'supabase-polling',
    requiresSetup: true,
  },
  {
    id: 'sqlserver',
    name: 'SQL Server',
    description: 'Microsoft SQL Server.',
    logo: '/logos/mssql.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'microsoftSql',
    connectPath: '/api/integrations/sqlserver/connect',
    queueName: 'sqlserver-polling',
    requiresSetup: true,
  },
  {
    id: 'dynamodb',
    name: 'Amazon DynamoDB',
    description: 'Base de datos NoSQL de AWS.',
    logo: '/logos/aws-dynamodb.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'aws',
    connectPath: '/api/integrations/dynamodb/connect',
    queueName: 'dynamodb-polling',
    requiresSetup: true,
  },

  // =========================================================================
  // v5.0 INTEGRACIONES (4)
  // =========================================================================

  // CLOUD STORAGE — Box (OAuth2 redirect)
  {
    id: 'box',
    name: 'Box',
    description: 'Almacenamiento empresarial y colaboración de archivos.',
    logo: '/logos/box.png',
    category: 'cloud_storage',
    type: 'polling',
    credentialType: 'boxOAuth2Api',
    connectPath: '/api/integrations/box/connect',
  },

  // INFRASTRUCTURE — Cloudflare (API Token manual)
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    description: 'DNS, Workers, Pages y seguridad web.',
    logo: '/logos/cloudflare.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'cloudflareApi',
    connectPath: '/api/integrations/cloudflare/connect',
    requiresSetup: true,
  },

  // CRM — HubSpot (API Key / App Token manual)
  {
    id: 'hubspot',
    name: 'HubSpot',
    description: 'CRM, contactos, deals y automatización de marketing.',
    logo: '/logos/hubspot.svg',
    category: 'crm',
    type: 'polling',
    credentialType: 'hubspotAppToken',
    connectPath: '/api/integrations/hubspot/connect',
    requiresSetup: true,
  },

  // DESIGN — Figma (Access Token manual)
  {
    id: 'figma',
    name: 'Figma',
    description: 'Diseños, prototipos y assets de UI/UX.',
    logo: '/logos/figma.svg',
    category: 'design',
    type: 'polling',
    credentialType: 'figmaApi',
    connectPath: '/api/integrations/figma/connect',
    requiresSetup: true,
  },

  // =========================================================================
  // 🆕 v5.1 INTEGRACIONES (2)
  // =========================================================================

  // SPREADSHEET — Microsoft Excel (OAuth2, extends microsoftOAuth2Api)
  {
    id: 'excel',
    name: 'Microsoft Excel',
    description: 'Hojas de cálculo, tablas y datos de Excel Online vía Microsoft Graph.',
    logo: '/logos/excel.svg',
    category: 'spreadsheet',
    type: 'polling',
    credentialType: 'microsoftExcelOAuth2Api',
    connectPath: '/api/integrations/excel/connect',
    requiresSetup: true,
  },

  // INFRASTRUCTURE — Microsoft Azure (OAuth2 Monitor + CosmosDB SharedKey)
  {
    id: 'azure',
    name: 'Microsoft Azure',
    description: 'Azure Monitor, Cosmos DB y servicios cloud de Microsoft.',
    logo: '/logos/azure.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'microsoftAzureMonitorOAuth2Api',
    connectPath: '/api/integrations/azure/connect',
    requiresSetup: true,
  },
];

// ============================================================================
// REGISTRY CLASS
// ============================================================================

class IntegrationRegistryClass {
  getAll(): IntegrationDefinition[] {
    return INTEGRATIONS;
  }

  getById(id: string): IntegrationDefinition | undefined {
    return INTEGRATIONS.find(i => i.id === id);
  }

  getByCategory(category: IntegrationCategory): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => i.category === category);
  }

  getAvailable(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => !i.isComingSoon);
  }

  getPollingIntegrations(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => i.type === 'polling' && !i.isComingSoon);
  }

  getWebhookIntegrations(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => i.type === 'webhook' && !i.isComingSoon);
  }

  getDatabaseIntegrations(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => i.category === 'database');
  }

  getOAuthIntegrations(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => i.category !== 'database');
  }

  /**
   * Obtiene los campos de credenciales desde CredentialRegistry
   * Intenta múltiples variantes del nombre de credencial
   */
  getCredentialFields(integrationId: string) {
    const integration = this.getById(integrationId);
    if (!integration) return [];
    
    let fields = CredentialRegistry.getFieldsForCredential(integration.credentialType);
    
    if (fields.length === 0) {
      const variants = [
        integration.credentialType,
        integration.credentialType.toLowerCase(),
        `${integration.id}Api`,
        `${integration.id}Credentials`,
        integration.id,
      ];
      
      for (const variant of variants) {
        fields = CredentialRegistry.getFieldsForCredential(variant);
        if (fields.length > 0) break;
      }
    }
    
    return fields;
  }

  hasCredentialType(integrationId: string): boolean {
    const integration = this.getById(integrationId);
    if (!integration) return false;
    return CredentialRegistry.has(integration.credentialType);
  }

  getGroupedByCategory(): Record<IntegrationCategory, IntegrationDefinition[]> {
    const grouped: Partial<Record<IntegrationCategory, IntegrationDefinition[]>> = {};
    
    for (const integration of INTEGRATIONS) {
      if (!grouped[integration.category]) {
        grouped[integration.category] = [];
      }
      grouped[integration.category]!.push(integration);
    }
    
    return grouped as Record<IntegrationCategory, IntegrationDefinition[]>;
  }

  getStats() {
    const all = INTEGRATIONS;
    return {
      total: all.length,
      available: all.filter(i => !i.isComingSoon).length,
      oauth: all.filter(i => i.category !== 'database').length,
      databases: all.filter(i => i.category === 'database').length,
    };
  }
}

export const IntegrationRegistry = new IntegrationRegistryClass();

// ============================================================================
// HELPERS
// ============================================================================

export const getIntegrationById = (id: string) => IntegrationRegistry.getById(id);
export const getAvailableIntegrations = () => IntegrationRegistry.getAvailable();
export const getDatabaseIntegrations = () => IntegrationRegistry.getDatabaseIntegrations();

export default IntegrationRegistry;