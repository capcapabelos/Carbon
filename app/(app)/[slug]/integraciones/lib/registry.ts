// app/dashboard/integraciones/lib/registry.ts
/**
 * Integrations Registry - v6.1
 *
 * 8 sources, todos tabulares / con esquema:
 * - 5 bases de datos: Oracle, MySQL, PostgreSQL, SQL Server, DynamoDB
 * - 1 CRM: HubSpot
 * - 1 spreadsheet: Microsoft Excel
 * - 1 document store: Azure Cosmos DB
 *
 * Consume CredentialRegistry para campos dinámicos de credenciales.
 *
 * 🔥 v6.0: Removed non-tabular sources (Gmail, Slack, Meta, Drive, Notion, Box, Cloudflare, Figma)
 * 🔥 v6.1: Removed Microsoft 365 (inactivo) — era el único source webhook; el stack queda full-polling.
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

/**
 * Network Egress Policy connection types (Foundry-style), mirrors the
 * `connection_type` CHECK constraint on the `egress_policies` table
 * (supabase/migrations/20261252_egress_policies.sql). Kept as a plain
 * string union here (no import from components/) to avoid registry.ts
 * depending on UI code.
 */
export type EgressConnectionType = 'direct_connection' | 'agent_proxy' | 'private_link' | 'bucket_endpoint';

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
  /** Renders under the "Protocol sources" section instead of the main grid. */
  isProtocol?: boolean;
  /**
   * Which Network Egress Policy types are realistic for THIS source, shown
   * as enabled options in Step 3's "Policies" card (the rest render
   * disabled — "próximamente"). Omit for the default: every source is at
   * least reachable via 'direct_connection'.
   *
   * 'agent_proxy' is added only to sources that are commonly self-hosted /
   * on-prem in practice (the classic case an Agent Proxy solves — Foundry
   * can't reach a private network directly). 'private_link' / 'bucket_endpoint'
   * aren't enabled anywhere yet: they need real vendor-specific VPC
   * infrastructure we haven't built, unlike agent_proxy which is a pure
   * governance/traceability tag today (see NetworkConnectivityCard.tsx).
   */
  supportedEgressPolicyTypes?: EgressConnectionType[];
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
  // (removed v6.0: Google Calendar, Shopify — no longer in the sources stack.
  //  removed v6.1: Microsoft 365 — inactivo.
  //  Canvas/orchestrator nodes for these services live in lib/nodes/* and are
  //  unaffected by this removal.)

  // =========================================================================
  // DATABASES CON WORKER (5)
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
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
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
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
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
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  // (removed v6.0: Supabase — users with a Supabase project should connect
  //  via the PostgreSQL source using direct database credentials.)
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
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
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

  // INFRASTRUCTURE — Azure Cosmos DB (SharedKey-based document store sync)
  {
    id: 'azure',
    name: 'Azure Cosmos DB',
    description: 'Sincroniza containers de Azure Cosmos DB como datasets.',
    logo: '/logos/cosmos.png',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'microsoftAzureCosmosDbSharedKeyApi',
    connectPath: '/api/integrations/azure/connect',
    requiresSetup: true,
  },

  // =========================================================================
  // 🆕 v6.2 SOURCES (4) — catálogo activo, backend pendiente de cablear
  // =========================================================================

  // OBJECT STORAGE — Amazon S3
  {
    id: 's3',
    name: 'Amazon S3',
    description: 'Lee y escribe objetos de buckets de Amazon S3 como datasets.',
    logo: '/logos/s3.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 's3',
    connectPath: '/api/integrations/s3/connect',
    requiresSetup: true,
  },

  // DATA WAREHOUSE — Snowflake
  {
    id: 'snowflake',
    name: 'Snowflake',
    description: 'Conecta tu data warehouse de Snowflake.',
    logo: '/logos/snowflake.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'snowflake',
    connectPath: '/api/integrations/snowflake/connect',
    requiresSetup: true,
  },

  // STREAMING — Apache Kafka
  {
    id: 'kafka',
    name: 'Apache Kafka',
    description: 'Ingesta de topics de Apache Kafka como streams de datos.',
    logo: '/logos/kafka.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'kafkaSource',
    connectPath: '/api/integrations/kafka/connect',
    requiresSetup: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // WIDE-COLUMN STORE — Apache HBase
  {
    id: 'hbase',
    name: 'Apache HBase',
    description: 'Conecta tablas de Apache HBase sobre Hadoop.',
    logo: '/logos/apache-hbase.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'hbase',
    connectPath: '/api/integrations/hbase/connect',
    requiresSetup: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // =========================================================================
  // 🆕 v6.2 PROTOCOL SOURCES (2) — tipos de conexión genéricos por protocolo
  // =========================================================================

  // JDBC — driver genérico (cualquier base de datos con un .jar de driver)
  {
    id: 'jdbc',
    name: 'JDBC',
    description: 'Conecta a cualquier tipo de base de datos con tu propio driver JDBC (.jar).',
    logo: '/logos/jdbc-data-sync.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'jdbc',
    connectPath: '/api/integrations/jdbc/connect',
    queueName: 'jdbc-polling',
    requiresSetup: true,
    isProtocol: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // REST API — peticiones a endpoints REST arbitrarios
  {
    id: 'restapi',
    name: 'REST API',
    description: 'Envía peticiones a endpoints REST desde Node.',
    logo: '/logos/restapi.svg',
    category: 'other',
    type: 'polling',
    credentialType: 'restApi',
    connectPath: '/api/integrations/restapi/connect',
    requiresSetup: true,
    isProtocol: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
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

  /** Which Egress Policy connection types are realistic for this source — see IntegrationDefinition.supportedEgressPolicyTypes. */
  getSupportedEgressPolicyTypes(integrationId: string): EgressConnectionType[] {
    return this.getById(integrationId)?.supportedEgressPolicyTypes ?? ['direct_connection'];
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