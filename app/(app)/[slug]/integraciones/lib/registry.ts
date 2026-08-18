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
  | 'catalog'
  | 'object-storage'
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
   * ⛔ LEGACY — no se ofrece para conexiones NUEVAS, pero la definición se
   * conserva.
   *
   * Decisión del owner (2026-08-07): el catálogo se acotó a lo que **Trino sabía
   * federar nativamente**. Lo que no tenía conector de Trino no es que le faltara
   * configuración: **no existía el conector**.
   *
   * ⚠️ **2026-08-11 · SU MOTIVO YA NO EXISTE.** Trino se demolió el 2026-08-09 y la
   * federación salió del norte con él (`sustrato-04.md` §7). La decisión SIGUE EN
   * PIE —estas fuentes no se ofertan— pero **ya no la sostiene lo que la justificaba**:
   * hoy la vía de entrada es la ingesta a Iceberg, que no depende de conectores de
   * Trino. ⇒ **Pendiente de revisión del owner**: reofertar cuáles, o declarar un
   * motivo nuevo. No se toca el comportamiento hasta que lo decida.
   *
   * ⚠️ **NO se borra la entrada, y el motivo es concreto:** `getById()` se usa en
   * 9 sitios para resolver el nombre y el logo de las conexiones **que ya
   * existen**. Borrarla dejaría a las 6 fuentes legacy ya conectadas sin ficha —
   * romper lo que un cliente tiene conectado no es «suprimir legacy», es perder
   * datos de su vista. Se retira de la OFERTA, no del registro.
   */
  deprecated?: boolean;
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
  catalog: '🗂️ Catálogos de Datos',
  'object-storage': '🪣 Object Storage',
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
    deprecated: true,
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
    deprecated: true,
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
    deprecated: true,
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
    deprecated: true,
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
    category: 'object-storage',
    type: 'polling',
    credentialType: 's3',
    connectPath: '/api/integrations/s3/connect',
    requiresSetup: true,
  },

  // OBJECT STORAGE — Google Cloud Storage. Sin credencial ni ruta /connect
  // todavía (no está en CREDENTIAL_SERVICES del route handler) — mismo
  // estado que Unity Catalog: nace isComingSoon hasta que se cablee.
  {
    id: 'gcs',
    name: 'Google Cloud Storage',
    description: 'Lee y escribe objetos de buckets de Google Cloud Storage como datasets.',
    logo: '/logos/gcpStorage.svg',
    category: 'object-storage',
    type: 'polling',
    credentialType: 'gcs',
    connectPath: '/api/integrations/gcs/connect',
    requiresSetup: true,
    isComingSoon: true,
  },

  // OBJECT STORAGE — Azure Blob/Storage. La credencial (`azureStorageSharedKeyApi`)
  // YA existe en CredentialRegistry — la usan los nodos del canvas
  // (lib/nodes/azure/AzureStorage.node.ts) — pero el route handler de
  // sources (`CREDENTIAL_SERVICES`) no tiene un case para ella todavía, así
  // que nace isComingSoon igual que gcs. El credentialType real se deja
  // puesto para que, en cuanto se cablee el backend, el formulario ya
  // muestre los campos correctos sin tocar el registro otra vez.
  {
    id: 'azurestorage',
    name: 'Azure Storage',
    description: 'Lee y escribe blobs de Azure Storage (Blob/ADLS) como datasets.',
    logo: '/logos/azureStorage.svg',
    category: 'object-storage',
    type: 'polling',
    credentialType: 'azureStorageSharedKeyApi',
    connectPath: '/api/integrations/azurestorage/connect',
    requiresSetup: true,
    isComingSoon: true,
  },

  // CATÁLOGO — Snowflake Open Catalog (Polaris). Reutiliza la entrada/credencial
  // de conexión a Snowflake que ya existía (no hay tarjeta separada) — sólo
  // cambia dónde se ofrece y cómo se etiqueta. ⚠️ La credencial detrás sigue
  // siendo la de warehouse (cuenta/usuario/password), no el flujo OAuth de
  // Polaris propiamente dicho — pendiente de alinear si se cablea el backend
  // real del catálogo.
  {
    id: 'snowflake',
    name: 'Snowflake Open Catalog',
    description: 'Conecta el catálogo REST-Iceberg de Snowflake (Polaris).',
    logo: '/logos/snowflake.svg',
    category: 'catalog',
    type: 'polling',
    credentialType: 'snowflake',
    connectPath: '/api/integrations/snowflake/connect',
    requiresSetup: true,
  },

  // STREAMING — Apache Kafka. No es una base de datos — retirada de la
  // oferta con el recorte a 3 categorías (Catálogos / Object Storage /
  // Bases de datos). `deprecated`, no borrada: conexiones Kafka ya
  // existentes siguen resolviendo nombre/logo vía `getById()`.
  {
    id: 'kafka',
    name: 'Apache Kafka',
    description: 'Ingesta de topics de Apache Kafka como streams de datos.',
    logo: '/logos/kafka.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'kafkaSource',
    connectPath: '/api/integrations/kafka/connect',
    deprecated: true,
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
    deprecated: true,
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
    deprecated: true,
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
    deprecated: true,
    requiresSetup: true,
    isProtocol: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // =========================================================================
  // 🆕 v7.0 — EL CATÁLOGO SE ACOTA A LO QUE TRINO FEDERA NATIVAMENTE
  // =========================================================================
  //
  // Decisión del owner (2026-08-07). El criterio de esta lista dejó de ser «qué
  // sabemos sincronizar» y pasó a ser **«qué sabe federar Trino»**.
  //
  // ⚠️ **2026-08-11 · el criterio caducó con su motor.** Trino se demolió el
  // 2026-08-09; la entrada al catálogo gobernado es hoy la INGESTA a Iceberg, que no
  // sabe de conectores de Trino. La lista se conserva tal cual —cambiarla es decisión
  // de producto, no una limpieza— pero **su criterio hay que reescribirlo**.
  // Ver el comentario de `deprecated?` arriba.
  //
  // ⚠️ TODAS NACEN `isComingSoon` A PROPÓSITO. La tarjeta existe (el catálogo es
  // lo que se está definiendo aquí) pero **no se puede pulsar**, porque su
  // `credentialType` todavía no está en `CredentialRegistry` y el formulario de
  // conexión saldría VACÍO — `getCredentialFields()` devuelve `[]` cuando no
  // resuelve. Enseñar una tarjeta que lleva a un formulario en blanco es peor que
  // no enseñarla. Cablear cada una es: definición de credencial + ruta
  // `/api/integrations/<id>/connect` + quitar esta bandera (una línea).
  //
  // 🎨 Los logos ya están todos en `public/logos/` y cada `logo:` apunta al
  // fichero REAL — ojo, el nombre del fichero no siempre es el `id` (BigQuery
  // es `googlebigquery.svg`, Delta Lake es `delta.svg`, Google Sheets es
  // `googlesheets.svg`). `next/image` con un src que 404 no rompe la página:
  // deja el hueco en silencio, así que un desajuste aquí no se nota hasta que
  // se mira la rejilla.

  // ── Bases de datos ────────────────────────────────────────────────────────
  {
    id: 'mongodb',
    name: 'MongoDB',
    description: 'Colecciones de MongoDB como tablas consultables.',
    logo: '/logos/mongodb.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'mongodb',
    connectPath: '/api/integrations/mongodb/connect',
    requiresSetup: true,
    isComingSoon: true,
    // ⭐ Y es también la vía de Azure Cosmos DB, que expone API de MongoDB —
    // por eso `azure` se deprecia sin perder la capacidad. `[confirmar]` midiéndolo.
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  {
    id: 'mariadb',
    name: 'MariaDB',
    description: 'Conecta tu base de datos MariaDB.',
    logo: '/logos/mariadb.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'mariadb',
    connectPath: '/api/integrations/mariadb/connect',
    requiresSetup: true,
    isComingSoon: true,
    // Trino la trata como conector APARTE de MySQL, aunque hablen el mismo
    // protocolo: sus pushdowns y tipos difieren.
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  {
    id: 'clickhouse',
    name: 'ClickHouse',
    description: 'Base de datos analítica columnar ClickHouse.',
    logo: '/logos/clickhouse.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'clickhouse',
    connectPath: '/api/integrations/clickhouse/connect',
    requiresSetup: true,
    isComingSoon: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  {
    id: 'cassandra',
    name: 'Apache Cassandra',
    description: 'Almacén wide-column distribuido de Apache Cassandra.',
    logo: '/logos/cassandra.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'cassandra',
    connectPath: '/api/integrations/cassandra/connect',
    requiresSetup: true,
    isComingSoon: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  {
    id: 'phoenix',
    name: 'Apache Phoenix (HBase)',
    description: 'Tablas de Apache HBase mediante SQL sobre Apache Phoenix.',
    logo: '/logos/phoenix.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'phoenix',
    connectPath: '/api/integrations/phoenix/connect',
    requiresSetup: true,
    isComingSoon: true,
    // ⭐ Es la ÚNICA vía nativa de Trino a HBase, y por eso `hbase` se deprecia
    // sin perder la capacidad: cambia el camino, no el destino.
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // ── Almacenes analíticos ──────────────────────────────────────────────────
  {
    id: 'bigquery',
    name: 'Google BigQuery',
    description: 'Consulta tu data warehouse de BigQuery sin moverlo.',
    logo: '/logos/googlebigquery.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'googlebigquery',
    connectPath: '/api/integrations/bigquery/connect',
    requiresSetup: true,
    isComingSoon: true,
  },
  {
    id: 'redshift',
    name: 'Amazon Redshift',
    description: 'Consulta tu data warehouse de Redshift sin moverlo.',
    logo: '/logos/redshift.svg',
    category: 'database',
    type: 'polling',
    credentialType: 'redshift',
    connectPath: '/api/integrations/redshift/connect',
    requiresSetup: true,
    isComingSoon: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },

  // ── Formatos de lakehouse ─────────────────────────────────────────────────
  {
    id: 'deltalake',
    name: 'Delta Lake',
    description: 'Tablas Delta Lake sobre S3, ADLS o GCS — incluidas las de Databricks.',
    logo: '/logos/delta.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'deltalake',
    connectPath: '/api/integrations/deltalake/connect',
    deprecated: true,
    requiresSetup: true,
    isComingSoon: true,
    // ⭐ Estratégicamente el más importante de la lista: es cómo el catálogo
    // gobierna el patrimonio que el cliente YA tiene en Databricks, sin migrarlo
    // y sin pedirle permiso a Databricks. Es la cuña cross-estate, literal.
    // ⚠️ 2026-08-17: no es una base de datos (es un formato de tabla sobre object
    // storage) — retirada de la oferta con el recorte a 3 categorías. Dado el
    // comentario ⭐ de arriba, revisar con el owner si merece quedarse en
    // Catálogos de datos en vez de fuera de la oferta.
  },
  {
    id: 'iceberg',
    name: 'Iceberg REST Catalog',
    description: 'Tablas Iceberg de un catálogo REST, Glue o Hive externo.',
    logo: '/logos/iceberg.svg',
    category: 'catalog',
    type: 'polling',
    credentialType: 'icebergrest',
    connectPath: '/api/integrations/iceberg/connect',
    requiresSetup: true,
    isComingSoon: true,
    // ⚠️ Es el catálogo Iceberg de OTRO (Glue, Polaris, Unity, otro Lakekeeper).
    // NO confundir con nuestro warehouse, que ya entra por `/api/iceberg`.
  },
  {
    id: 'hive',
    name: 'Hive Metastore',
    description: 'Catálogo de tablas de un Hive Metastore sobre HDFS o almacén de objetos.',
    logo: '/logos/hive.webp',
    category: 'catalog',
    type: 'polling',
    credentialType: 'hivemetastore',
    connectPath: '/api/integrations/hive/connect',
    requiresSetup: true,
    isComingSoon: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  {
    id: 'unitycatalog',
    name: 'Databricks Unity Catalog',
    description: 'Catálogo de datos y gobierno de Databricks — expone tablas Delta e Iceberg vía su API REST.',
    logo: '/logos/databricks.svg',
    category: 'catalog',
    type: 'polling',
    credentialType: 'unitycatalog',
    connectPath: '/api/integrations/unitycatalog/connect',
    requiresSetup: true,
    isComingSoon: true,
  },

  // ── Búsqueda y hojas de cálculo ───────────────────────────────────────────
  // No es una base de datos — retirado de la oferta con el recorte a 3
  // categorías.
  {
    id: 'elasticsearch',
    name: 'Elasticsearch',
    description: 'Índices de Elasticsearch u OpenSearch como tablas.',
    logo: '/logos/elasticsearch.svg',
    category: 'infrastructure',
    type: 'polling',
    credentialType: 'elasticsearch',
    connectPath: '/api/integrations/elasticsearch/connect',
    deprecated: true,
    requiresSetup: true,
    isComingSoon: true,
    supportedEgressPolicyTypes: ['direct_connection', 'agent_proxy'],
  },
  // No es una base de datos — retirado de la oferta con el recorte a 3
  // categorías.
  {
    id: 'googlesheets',
    name: 'Google Sheets',
    description: 'Hojas de cálculo de Google como tablas consultables.',
    logo: '/logos/googlesheets.svg',
    category: 'spreadsheet',
    type: 'polling',
    credentialType: 'googlesheets',
    connectPath: '/api/integrations/googlesheets/connect',
    deprecated: true,
    requiresSetup: true,
    isComingSoon: true,
    // ⚠️ Es la ÚNICA fuente ofimática con conector nativo de Trino. Excel/M365,
    // Drive, Gmail y PDF **no lo tienen** — ésos necesitan la otra puerta (EL que
    // los aterrice como tablas), que todavía no existe.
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

  /**
   * Lo que se OFRECE para conectar algo nuevo. Es lo que alimenta la rejilla de
   * tarjetas de «nueva fuente».
   *
   * ⚠️ Distinto de `getAll()` a propósito, y la diferencia importa: `getAll()`
   * sigue devolviéndolo TODO porque `getById()` tiene que poder resolver el nombre
   * y el logo de las conexiones **que ya existen** — incluidas las de tipos
   * retirados. Retirar de la oferta ≠ borrar del registro.
   */
  getOfferable(): IntegrationDefinition[] {
    return INTEGRATIONS.filter(i => !i.deprecated);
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