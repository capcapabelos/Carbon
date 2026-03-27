// app/dashboard/integraciones/lib/registry.ts
/**
 * Integrations Registry - v6.0
 *
 * Incluye:
 * - 3 integraciones OAuth nativas (Microsoft, Calendar, Shopify)
 * - 6 bases de datos con worker implementado (Oracle, MySQL, PostgreSQL, Supabase, SQL Server, DynamoDB)
 * - 1 integración v5.0: HubSpot
 * - 2 integraciones v5.1: Microsoft Excel, Microsoft Azure
 *
 * Consume CredentialRegistry para campos dinámicos de credenciales.
 *
 * 🔥 v6.0: Removed non-tabular sources (Gmail, Slack, Meta, Drive, Notion, Box, Cloudflare, Figma)
 */

import { CredentialRegistry } from '@/lib/nodes/credentials/registry';

// ============================================================================
// TYPES
// ============================================================================

export type IntegrationType = 'webhook' | 'polling' | 'hybrid';
export type IntegrationCategory =
  | 'calendar'
  | 'ecommerce'
  | 'database'
  | 'crm'
  | 'communication'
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
  calendar: '📅 Calendario',
  ecommerce: '🛒 E-commerce',
  database: '🗄️ Bases de Datos',
  crm: '👥 CRM',
  communication: '💬 Comunicación',
  infrastructure: '🔧 Infraestructura',
  spreadsheet: '📊 Spreadsheets',
  other: '📦 Otros',
};

// ============================================================================
// INTEGRATIONS - ONLY PRODUCTION READY
// ============================================================================

export const INTEGRATIONS: IntegrationDefinition[] = [
  // =========================================================================
  // OAUTH NATIVAS (3)
  // =========================================================================

  // COMMUNICATION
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
  // v5.0 INTEGRACIONES (1)
  // =========================================================================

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