// lib/canvas/helper/credentials.ts
// Helper centralizado para obtener credenciales del usuario desde la DB
// Usado por los API handlers del orquestador
//
// 🔥 v17.0: Alineado a credential-map.ts como fuente de verdad.
//   Todos los serviceType aquí deben coincidir con CREDENTIAL_MAP[key].serviceType
//   El credential-map es la ÚNICA fuente de verdad para el mapping executor→credentials.

import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ============================================================================
// TYPES
// ============================================================================

export interface UserCredentials {
  // Common OAuth2
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  
  // Discord specific
  botToken?: string;
  webhookUri?: string;
  
  // Facebook specific
  appSecret?: string;
  
  // Git specific
  username?: string;
  password?: string;
  
  // Dropbox specific
  accessType?: string;
  
  // Notion specific
  apiKey?: string;
  
  // Shopify specific
  shopSubdomain?: string;
  appSecretKey?: string;
  
  // Kafka specific
  brokers?: string;
  ssl?: boolean;
  authentication?: boolean;
  saslMechanism?: string;
  
  // Oracle specific
  user?: string;
  connectionString?: string;
  privilege?: number;
  
  // Redis specific
  host?: string;
  port?: number;
  database?: string;
  disableTlsVerification?: boolean;
  
  // Slack specific
  signatureSecret?: string;
  
  // Postgres specific
  maxConnections?: number;
  allowUnauthorizedCerts?: boolean;
  sshTunnel?: boolean;
  sshHost?: string;
  sshPort?: number;
  sshUser?: string;
  sshAuthenticateWith?: string;
  sshPassword?: string;
  sshPrivateKey?: string;
  sshPassphrase?: string;
  
  // Jira specific
  email?: string;
  apiToken?: string;
  domain?: string;
  personalAccessToken?: string;
  
  // WooCommerce specific
  consumerKey?: string;
  consumerSecret?: string;
  url?: string;
  includeCredentialsInQuery?: boolean;
  
  // Google BigQuery specific
  projectId?: string;
  
  // NPM specific
  registryUrl?: string;
  
  // n8n specific
  baseUrl?: string;
  
  // Microsoft common fields
  tenantId?: string;
  scope?: string;
  graphApiBaseUrl?: string;
  
  // Microsoft Azure specific
  accountName?: string;
  accountKey?: string;
  subscriptionId?: string;
  resourceGroup?: string;
  
  // Microsoft Dynamics specific
  subdomain?: string;
  region?: string;
  
  // Microsoft Entra specific
  customScopes?: string;
  
  // Microsoft Outlook specific
  useShared?: boolean;
  userPrincipalName?: string;
  
  // Microsoft SQL specific
  server?: string;
  tls?: boolean;
  connectTimeout?: number;
  requestTimeout?: number;
  tdsVersion?: string;
  
  // Microsoft Teams specific
  enabledScopes?: string;
  
  // MySQL specific
  caCertificate?: string;
  clientPrivateKey?: string;
  clientCertificate?: string;
  
  // AWS specific
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  temporaryCredentials?: boolean;
  roleArn?: string;
  externalId?: string;
  roleSessionName?: string;
  stsAccessKeyId?: string;
  stsSecretAccessKey?: string;
  stsSessionToken?: string;
  useSystemCredentialsForRole?: boolean;
  dynamoDbEndpoint?: string;
  s3Endpoint?: string;
  sesEndpoint?: string;
  snsEndpoint?: string;
  sqsEndpoint?: string;
  lambdaEndpoint?: string;
  stsEndpoint?: string;
  
  // HubSpot specific
  appToken?: string;
  
  // Salesforce specific
  environment?: string;
  privateKey?: string;
  
  // QuickBooks specific
  companyId?: string;
  quickBooksEnvironment?: string;
  
  // S3 specific (S3-compatible endpoints)
  endpoint?: string;
  forcePathStyle?: boolean;
  ignoreSSLIssues?: boolean;
  
  // HTTP Request specific
  headerName?: string;
  headerValue?: string;
  queryName?: string;
  queryValue?: string;
  
  // Catch-all for any other fields
  [key: string]: any;
}

// ============================================================================
// CORE FUNCTIONS
// ============================================================================

/**
 * Obtiene las credenciales del usuario para un servicio específico desde la DB
 * 
 * @param userId - ID del usuario
 * @param serviceType - Tipo de servicio — DEBE coincidir con CREDENTIAL_MAP[key].serviceType
 * @param credentialType - Tipo de credencial (opcional)
 * @returns Credenciales del usuario o null si no existen
 */
export async function getUserCredentials(
  userId: string,
  serviceType: string,
  credentialType?: string
): Promise<UserCredentials | null> {
  try {
    const svc = serviceType.toLowerCase();

    // A user can now have several credentials of the same (service_type,
    // credential_type) — e.g. two Postgres sources created from Data
    // Gateway. This helper has no notion of "which instance" (the canvas
    // node only stores a credential_type, not a credentialId), so both
    // queries below order by most-recently-updated and warn when more than
    // one row matches, instead of picking silently at random. Full fix =
    // thread an explicit credentialId from the canvas node through here
    // (tracked separately, not done yet).

    // 1. Try exact match first (serviceType + credentialType)
    if (credentialType) {
      const { data } = await supabase
        .from('user_credentials')
        .select('id, encrypted_data')
        .eq('created_by', userId)
        .eq('service_type', svc)
        .eq('credential_type', credentialType)
        .order('updated_at', { ascending: false })
        .limit(2);

      if (data && data.length > 0) {
        if (data.length > 1) {
          console.warn(`[Credentials] Ambiguous resolution for ${svc}/${credentialType}: ${data.length}+ matching credentials, using most recently updated (id=${data[0].id})`);
        }
        if (data[0].encrypted_data) {
          return data[0].encrypted_data as UserCredentials;
        }
      }
    }

    // 2. Fallback: any credential for this service (handles type mismatches)
    const { data } = await supabase
      .from('user_credentials')
      .select('id, encrypted_data')
      .eq('created_by', userId)
      .eq('service_type', svc)
      .order('updated_at', { ascending: false })
      .limit(2);

    if (data && data.length > 0) {
      if (data.length > 1) {
        console.warn(`[Credentials] Ambiguous resolution for ${svc} (fallback): ${data.length}+ matching credentials, using most recently updated (id=${data[0].id})`);
      }
      if (data[0].encrypted_data) {
        return data[0].encrypted_data as UserCredentials;
      }
    }

    console.warn(`[Credentials] No credentials found for ${serviceType}/${credentialType || 'any'}`);
    return null;
  } catch (error) {
    console.error('[Credentials] Error fetching credentials:', error);
    return null;
  }
}

/**
 * Valida que las credenciales tengan los campos requeridos
 */
export function validateCredentials(
  credentials: UserCredentials | null,
  requiredFields: string[]
): { valid: boolean; missing: string[] } {
  if (!credentials) {
    return { valid: false, missing: requiredFields };
  }

  const missing = requiredFields.filter(field => {
    const value = credentials[field];
    return value === undefined || value === null || value === '';
  });
  
  return { valid: missing.length === 0, missing };
}

// ============================================================================
// CONVENIENCE FUNCTIONS
//
// ⚠️  IMPORTANT: The serviceType passed to getUserCredentials() here MUST match
//     the serviceType in CREDENTIAL_MAP (lib/executors/utils/credential-map.ts).
//     That file is the SINGLE SOURCE OF TRUTH for all service type mappings.
//
//     Mapping reference (credential-map serviceType → this file):
//       discord       → 'discord'
//       slack         → 'slack'
//       telegram      → 'telegram'
//       whatsapp      → 'whatsapp'
//       github        → 'github'
//       gitlab        → 'gitlab'
//       git           → 'git'
//       gmail         → 'gmail'
//       googlecalendar → 'googlecalendar'
//       googlesheets  → 'googlesheets'
//       googlebigquery → 'googlebigquery'
//       youtube       → 'youtube'
//       entra         → 'entra'           (NOT 'microsoftentra')
//       excel         → 'excel'           (NOT 'microsoftexcel')
//       dynamics      → 'dynamics'        (NOT 'microsoftdynamics')
//       graphsecurity → 'graphsecurity'   (NOT 'microsoftgraphsecurity')
//       onedrive      → 'onedrive'        (NOT 'microsoftonedrive')
//       outlook       → 'outlook'         (NOT 'microsoftoutlook')
//       microsoftsharepoint → 'microsoftsharepoint'
//       microsoftsql  → 'microsoftsql'
//       microsoftteams → 'microsoftteams'
//       microsofttodo → 'microsofttodo'
//       oracle        → 'oracle'          (NOT 'oraclesql')
//       azurestorage  → 'azurestorage'    (NOT 'azure')
// ============================================================================

// ── Social / Messaging ──

export async function getDiscordCredentials(
  userId: string, 
  type: 'bot_token' | 'oauth2' | 'webhook' = 'bot_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'discord', type);
}

export async function getSlackCredentials(
  userId: string,
  type: 'accessToken' | 'oauth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'slack', type);
}

export async function getTelegramCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'telegram', 'accessToken');
}

export async function getWhatsAppCredentials(
  userId: string,
  type: 'accessToken' | 'oAuth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'whatsapp', type);
}

// ── Git / Code ──

export async function getGitHubCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'github', type);
}

export async function getGitLabCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gitlab', type);
}

export async function getGitCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'git', 'git_password');
}

// ── Google ──

export async function getGmailCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gmail', 'oauth2');
}

export async function getGoogleCalendarCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlecalendar', 'oauth2');
}

export async function getGoogleSheetsCredentials(
  userId: string, 
  type: 'oauth2' | 'trigger_oauth2' = 'oauth2'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlesheets', type);
}

export async function getGoogleBigQueryCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlebigquery', 'googleBigQueryOAuth2Api');
}

export async function getYouTubeCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'youtube', 'oauth2');
}

// ── Microsoft ──
// serviceType values aligned to CREDENTIAL_MAP

/** Microsoft Entra ID — credential-map serviceType: 'entra' */
export async function getMicrosoftEntraCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'entra', 'microsoftEntraOAuth2Api');
}

/** Microsoft Excel 365 — credential-map serviceType: 'excel' */
export async function getMicrosoftExcelCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'excel', 'microsoftExcelOAuth2Api');
}

/** Microsoft Dynamics CRM — credential-map serviceType: 'dynamics' */
export async function getMicrosoftDynamicsCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'dynamics', 'microsoftDynamicsOAuth2Api');
}

/** Microsoft Graph Security — credential-map serviceType: 'graphsecurity' */
export async function getMicrosoftGraphSecurityCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'graphsecurity', 'microsoftGraphSecurityOAuth2Api');
}

/** Microsoft OneDrive — credential-map serviceType: 'onedrive' */
export async function getMicrosoftOneDriveCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'onedrive', 'microsoftOneDriveOAuth2Api');
}

/** Microsoft Outlook — credential-map serviceType: 'outlook' */
export async function getMicrosoftOutlookCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'outlook', 'microsoftOutlookOAuth2Api');
}

/** Microsoft SharePoint — credential-map serviceType: 'microsoftsharepoint' */
export async function getMicrosoftSharePointCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'microsoftsharepoint', 'microsoftSharePointOAuth2Api');
}

/** Microsoft SQL Server — credential-map serviceType: 'microsoftsql' */
export async function getMicrosoftSqlCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'microsoftsql', 'microsoftSql');
}

/** Microsoft Teams — credential-map serviceType: 'microsoftteams' */
export async function getMicrosoftTeamsCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'microsoftteams', 'microsoftTeamsOAuth2Api');
}

/** Microsoft To Do — credential-map serviceType: 'microsofttodo' */
export async function getMicrosoftToDoCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'microsofttodo', 'microsoftToDoOAuth2Api');
}

// ── Microsoft Azure ──

/** Azure Storage — credential-map serviceType: 'azurestorage' */
export async function getAzureStorageCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'azurestorage', 'azureStorageSharedKeyApi');
}

/** Microsoft Azure (Monitor/CosmosDB) — credential-map serviceType: 'azure' */
export async function getMicrosoftAzureCredentials(
  userId: string,
  type: 'cosmosDbSharedKey' | 'monitorOAuth2' = 'monitorOAuth2'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    cosmosDbSharedKey: 'microsoftAzureCosmosDbSharedKeyApi',
    monitorOAuth2: 'microsoftAzureMonitorOAuth2Api',
  };
  return getUserCredentials(userId, 'azure', credentialTypeMap[type]);
}

// ── AWS ──

export async function getAwsCredentials(
  userId: string,
  type: 'iam' | 'assumeRole' = 'iam'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    iam: 'aws',
    assumeRole: 'awsAssumeRole',
  };
  return getUserCredentials(userId, 'aws', credentialTypeMap[type]);
}

// ── CRM / Productivity ──

export async function getAirtableCredentials(
  userId: string,
  type: 'access_token' | 'oauth2' | 'api_key' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'airtable', type);
}

export async function getHubspotCredentials(
  userId: string,
  type: 'apiKey' | 'appToken' | 'oauth2' = 'apiKey'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    apiKey: 'hubspotApi',
    appToken: 'hubspotAppToken',
    oauth2: 'hubspotOAuth2Api',
  };
  return getUserCredentials(userId, 'hubspot', credentialTypeMap[type]);
}

export async function getJiraCredentials(
  userId: string,
  type: 'cloud' | 'server' | 'serverPat' = 'cloud'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    cloud: 'jiraSoftwareCloudApi',
    server: 'jiraSoftwareServerApi',
    serverPat: 'jiraSoftwareServerPatApi',
  };
  return getUserCredentials(userId, 'jira', credentialTypeMap[type]);
}

export async function getSalesforceCredentials(
  userId: string,
  type: 'oauth2' | 'jwt' = 'oauth2'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    oauth2: 'salesforceOAuth2Api',
    jwt: 'salesforceJwtApi',
  };
  return getUserCredentials(userId, 'salesforce', credentialTypeMap[type]);
}

export async function getLinearCredentials(
  userId: string,
  type: 'apiToken' | 'oauth2' = 'apiToken'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    apiToken: 'linearApi',
    oauth2: 'linearOAuth2Api',
  };
  return getUserCredentials(userId, 'linear', credentialTypeMap[type]);
}

export async function getNotionCredentials(
  userId: string,
  type: 'apiKey' | 'oauth2' = 'apiKey'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'notion', type);
}

// ── E-Commerce ──

export async function getShopifyCredentials(
  userId: string,
  type: 'accessToken' | 'apiKey' | 'oauth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'shopify', type);
}

export async function getWooCommerceCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'woocommerce', 'wooCommerceApi');
}

export async function getQuickBooksCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'quickbooks', 'quickBooksOAuth2Api');
}

// ── Databases ──

export async function getMySqlCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'mysql', 'mySql');
}

export async function getPostgresCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'postgres', 'postgres');
}

/** Oracle — credential-map serviceType: 'oracle' */
export async function getOracleCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'oracle', 'oracleDBApi');
}

export async function getRedisCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'redis', 'redis');
}

export async function getSupabaseCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'supabase', 'serviceRole');
}

// ── Streaming / Queues ──

export async function getKafkaCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'kafka', 'kafka');
}

// ── Email / Marketing ──

export async function getMailchimpCredentials(
  userId: string,
  type: 'apiKey' | 'oauth2' = 'apiKey'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    apiKey: 'mailchimpApi',
    oauth2: 'mailchimpOAuth2Api',
  };
  return getUserCredentials(userId, 'mailchimp', credentialTypeMap[type]);
}

// ── Design ──

export async function getFigmaCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'figma', 'figmaApi');
}

// ── Cloud Storage ──

export async function getDropboxCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'dropbox', type);
}

export async function getBoxCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'box', 'boxOAuth2Api');
}

export async function getS3Credentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 's3', 's3');
}

// ── Facebook ──

export async function getFacebookCredentials(
  userId: string, 
  type: 'access_token' | 'app_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'facebook', type);
}

// ── Infrastructure ──

export async function getCloudflareCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'cloudflare', 'cloudflareApi');
}

// ── Developer Tools ──

export async function getNpmCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'npm', 'npmApi');
}

export async function getN8nCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'n8n', 'n8nApi');
}

// ── HTTP Request ──

export async function getHttpRequestCredentials(
  userId: string,
  type: 'bearer' | 'basic' | 'header' | 'query' | 'digest' = 'bearer'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    bearer: 'httpBearerAuth',
    basic: 'httpBasicAuth',
    header: 'httpHeaderAuth',
    query: 'httpQueryAuth',
    digest: 'httpDigestAuth',
  };
  return getUserCredentials(userId, 'http', credentialTypeMap[type]);
}
