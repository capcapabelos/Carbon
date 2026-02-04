// app/dashboard/integraciones/lib/registry.ts
/**
 * Integrations Registry - v4.0
 * 
 * Solo incluye:
 * - 8 integraciones OAuth nativas (Gmail, Slack, Microsoft, Calendar, Drive, Shopify, Meta, Notion)
 * - 6 bases de datos con worker implementado (Oracle, MySQL, PostgreSQL, Supabase, SQL Server, DynamoDB)
 * 
 * Consume CredentialRegistry para campos dinámicos de credenciales.
 * 
 * 🔥 v4.0: Corregido credentialType para MySQL, PostgreSQL, DynamoDB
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
    logo: '/logos/gmail.png',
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
    connectPath: '/api/integrations/notion/auth',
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
    credentialType: 'oracleDb',  // 🔥 Debe coincidir con CredentialRegistry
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
    credentialType: 'mySql',  // 🔥 Corregido: era 'mysqlApi'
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
    credentialType: 'postgres',  // 🔥 Corregido: era 'postgresApi'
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
    credentialType: 'microsoftSql',  // 🔥 Debe coincidir con CredentialRegistry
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
    credentialType: 'aws',  // 🔥 Corregido: era 'dynamoDBApi'
    connectPath: '/api/integrations/dynamodb/connect',
    queueName: 'dynamodb-polling',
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
   * 🔥 Obtiene los campos de credenciales desde CredentialRegistry
   * Intenta múltiples variantes del nombre de credencial
   */
  getCredentialFields(integrationId: string) {
    const integration = this.getById(integrationId);
    if (!integration) return [];
    
    // Intentar obtener campos con el credentialType directo
    let fields = CredentialRegistry.getFieldsForCredential(integration.credentialType);
    
    // Si no encuentra, intentar con variantes comunes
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

  /**
   * Verifica si la credencial existe en CredentialRegistry
   */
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