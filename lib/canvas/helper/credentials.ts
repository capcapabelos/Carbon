// lib/canvas/helper/credentials.ts
// Helper centralizado para obtener credenciales del usuario desde la DB
// Usado por los API handlers del orquestador
// 🔥 v15.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma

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
  
  // Linear specific
  // uses apiKey (already defined)
  
  // WooCommerce specific
  consumerKey?: string;
  consumerSecret?: string;
  url?: string;
  includeCredentialsInQuery?: boolean;
  
  // Google BigQuery specific
  // uses OAuth2 (clientId, clientSecret already defined)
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
  // database already defined
  // user already defined
  // password already defined
  // port already defined
  tls?: boolean;
  connectTimeout?: number;
  requestTimeout?: number;
  tdsVersion?: string;
  
  // Microsoft Teams specific
  enabledScopes?: string;
  
  // 🆕 MySQL specific
  // host already defined
  // port already defined
  // database already defined
  // user already defined
  // password already defined
  caCertificate?: string;
  clientPrivateKey?: string;
  clientCertificate?: string;
  
  // 🆕 AWS specific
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
  // Custom endpoints
  dynamoDbEndpoint?: string;
  s3Endpoint?: string;
  sesEndpoint?: string;
  snsEndpoint?: string;
  sqsEndpoint?: string;
  lambdaEndpoint?: string;
  stsEndpoint?: string;
  
  // 🆕 Box specific
  // uses OAuth2 (accessToken, refreshToken, clientId, clientSecret already defined)
  
    // 🆕 Cloudflare specific
  // apiToken already defined above
  
  // 🆕 HubSpot specific
  // apiKey already defined
  appToken?: string;
  
  // 🆕 Salesforce specific
  environment?: string;  // 'production' | 'sandbox'
  privateKey?: string;   // PEM format for JWT auth
  // clientId already defined
  // username already defined
  
  // 🆕 QuickBooks specific
  // uses OAuth2 (accessToken, refreshToken, clientId, clientSecret already defined)
  companyId?: string;
  quickBooksEnvironment?: string;  // 'production' | 'sandbox'
  
  // 🆕 Figma specific
  // accessToken already defined (personal access token)
  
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
 * @param serviceType - Tipo de servicio (discord, dropbox, facebook, googlesheets, etc.)
 * @param credentialType - Tipo de credencial (bot_token, oauth2, access_token, etc.) - opcional
 * @returns Credenciales del usuario o null si no existen
 * 
 * @example
 * const creds = await getUserCredentials(userId, 'dropbox', 'access_token');
 * const creds = await getUserCredentials(userId, 'discord', 'bot_token');
 */
export async function getUserCredentials(
  userId: string,
  serviceType: string,
  credentialType?: string
): Promise<UserCredentials | null> {
  try {
    let query = supabase
      .from('user_credentials')
      .select('encrypted_data')
      .eq('user_id', userId)
      .eq('service_type', serviceType.toLowerCase());

    if (credentialType) {
      query = query.eq('credential_type', credentialType);
    }

    const { data, error } = await query.single();

    if (error || !data) {
      console.warn(`[Credentials] No credentials found for ${serviceType}/${credentialType || 'any'}:`, error?.message);
      return null;
    }

    // TODO: Desencriptar en producción
    return data.encrypted_data as UserCredentials;
  } catch (error) {
    console.error('[Credentials] Error fetching credentials:', error);
    return null;
  }
}

/**
 * Valida que las credenciales tengan los campos requeridos
 * 
 * @param credentials - Credenciales a validar
 * @param requiredFields - Campos que deben existir
 * @returns Objeto con valid (boolean) y missing (array de campos faltantes)
 * 
 * @example
 * const validation = validateCredentials(creds, ['accessToken']);
 * if (!validation.valid) {
 *   return error with validation.missing
 * }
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
// CONVENIENCE FUNCTIONS (Por servicio)
// ============================================================================

// Discord
export async function getDiscordCredentials(
  userId: string, 
  type: 'bot_token' | 'oauth2' | 'webhook' = 'bot_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'discord', type);
}

// Dropbox
export async function getDropboxCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'dropbox', type);
}

// Facebook
export async function getFacebookCredentials(
  userId: string, 
  type: 'access_token' | 'app_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'facebook', type);
}

// Google Sheets
export async function getGoogleSheetsCredentials(
  userId: string, 
  type: 'oauth2' | 'trigger_oauth2' = 'oauth2'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlesheets', type);
}

// Google Calendar
export async function getGoogleCalendarCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlecalendar', 'oauth2');
}

// GitHub
export async function getGitHubCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'github', type);
}

// GitLab
export async function getGitLabCredentials(
  userId: string, 
  type: 'access_token' | 'oauth2' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gitlab', type);
}

// Git
export async function getGitCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'git', 'git_password');
}

// Telegram
export async function getTelegramCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'telegram', 'accessToken');
}

// WhatsApp
export async function getWhatsAppCredentials(
  userId: string,
  type: 'accessToken' | 'oAuth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'whatsapp', type);
}

// Supabase
export async function getSupabaseCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'supabase', 'serviceRole');
}

// YouTube
export async function getYouTubeCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'youtube', 'oauth2');
}

// Notion
export async function getNotionCredentials(
  userId: string,
  type: 'apiKey' | 'oauth2' = 'apiKey'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'notion', type);
}

// ============================================================================
// AIRTABLE
// ============================================================================

/**
 * Obtiene credenciales de Airtable
 * @param type - 'access_token' para Personal Access Token (recomendado), 
 *               'oauth2' para OAuth2,
 *               'api_key' para API Key (deprecado)
 */
export async function getAirtableCredentials(
  userId: string,
  type: 'access_token' | 'oauth2' | 'api_key' = 'access_token'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'airtable', type);
}

// ============================================================================
// GMAIL
// ============================================================================

/**
 * Obtiene credenciales de Gmail (OAuth2)
 */
export async function getGmailCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'gmail', 'oauth2');
}

// ============================================================================
// SHOPIFY
// ============================================================================

/**
 * Obtiene credenciales de Shopify
 * @param type - 'accessToken' para Access Token API,
 *               'apiKey' para API Key (legacy),
 *               'oauth2' para OAuth2
 */
export async function getShopifyCredentials(
  userId: string,
  type: 'accessToken' | 'apiKey' | 'oauth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'shopify', type);
}

// ============================================================================
// KAFKA
// ============================================================================

/**
 * Obtiene credenciales de Kafka
 */
export async function getKafkaCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'kafka', 'kafka');
}

// ============================================================================
// ORACLE
// ============================================================================

/**
 * Obtiene credenciales de Oracle Database
 */
export async function getOracleCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'oracle', 'oracleDBApi');
}

// ============================================================================
// REDIS
// ============================================================================

/**
 * Obtiene credenciales de Redis
 */
export async function getRedisCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'redis', 'redis');
}

// ============================================================================
// SLACK
// ============================================================================

/**
 * Obtiene credenciales de Slack
 * @param type - 'accessToken' para Bot/User token,
 *               'oauth2' para OAuth2
 */
export async function getSlackCredentials(
  userId: string,
  type: 'accessToken' | 'oauth2' = 'accessToken'
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'slack', type);
}

// ============================================================================
// POSTGRES
// ============================================================================

/**
 * Obtiene credenciales de Postgres
 */
export async function getPostgresCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'postgres', 'postgres');
}

// ============================================================================
// JIRA
// ============================================================================

/**
 * Obtiene credenciales de Jira
 * @param type - 'cloud' para Jira Cloud (email + API token),
 *               'server' para Jira Server (email + password),
 *               'serverPat' para Jira Server con PAT
 */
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

// ============================================================================
// LINEAR
// ============================================================================

/**
 * Obtiene credenciales de Linear
 * @param type - 'apiToken' para API Key,
 *               'oauth2' para OAuth2
 */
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

// ============================================================================
// MAILCHIMP
// ============================================================================

/**
 * Obtiene credenciales de Mailchimp
 * @param type - 'apiKey' para API Key,
 *               'oauth2' para OAuth2
 */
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

// ============================================================================
// WOOCOMMERCE
// ============================================================================

/**
 * Obtiene credenciales de WooCommerce
 */
export async function getWooCommerceCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'woocommerce', 'wooCommerceApi');
}

// ============================================================================
// GOOGLE BIGQUERY
// ============================================================================

/**
 * Obtiene credenciales de Google BigQuery (OAuth2)
 */
export async function getGoogleBigQueryCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'googlebigquery', 'googleBigQueryOAuth2Api');
}

// ============================================================================
// NPM
// ============================================================================

/**
 * Obtiene credenciales de NPM Registry
 */
export async function getNpmCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'npm', 'npmApi');
}

// ============================================================================
// N8N
// ============================================================================

/**
 * Obtiene credenciales de n8n API
 */
export async function getN8nCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'n8n', 'n8nApi');
}

// ============================================================================
// MICROSOFT AZURE
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Azure
 * @param type - 'cosmosDbSharedKey' para CosmosDB con Shared Key,
 *               'monitorOAuth2' para Azure Monitor con OAuth2
 */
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

// ============================================================================
// MICROSOFT DYNAMICS CRM
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Dynamics CRM (OAuth2)
 */
export async function getMicrosoftDynamicsCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'dynamics', 'microsoftDynamicsOAuth2Api');
}

// ============================================================================
// MICROSOFT ENTRA ID (Azure AD)
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Entra ID (OAuth2)
 */
export async function getMicrosoftEntraCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'entra', 'microsoftEntraOAuth2Api');
}

// ============================================================================
// MICROSOFT EXCEL 365
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Excel 365 (OAuth2)
 */
export async function getMicrosoftExcelCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'excel', 'microsoftExcelOAuth2Api');
}

// ============================================================================
// MICROSOFT GRAPH SECURITY
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Graph Security (OAuth2)
 */
export async function getMicrosoftGraphSecurityCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'graphsecurity', 'microsoftGraphSecurityOAuth2Api');
}

// ============================================================================
// MICROSOFT ONEDRIVE
// ============================================================================

/**
 * Obtiene credenciales de Microsoft OneDrive (OAuth2)
 */
export async function getMicrosoftOneDriveCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'onedrive', 'microsoftOneDriveOAuth2Api');
}

// ============================================================================
// MICROSOFT OUTLOOK
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Outlook (OAuth2)
 */
export async function getMicrosoftOutlookCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'outlook', 'microsoftOutlookOAuth2Api');
}

// ============================================================================
// MICROSOFT SHAREPOINT
// ============================================================================

/**
 * Obtiene credenciales de Microsoft SharePoint (OAuth2)
 */
export async function getMicrosoftSharePointCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'sharepoint', 'microsoftSharePointOAuth2Api');
}

// ============================================================================
// MICROSOFT SQL
// ============================================================================

/**
 * Obtiene credenciales de Microsoft SQL Server
 */
export async function getMicrosoftSqlCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'mssql', 'microsoftSql');
}

// ============================================================================
// MICROSOFT TEAMS
// ============================================================================

/**
 * Obtiene credenciales de Microsoft Teams (OAuth2)
 */
export async function getMicrosoftTeamsCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'teams', 'microsoftTeamsOAuth2Api');
}

// ============================================================================
// MICROSOFT TO DO
// ============================================================================

/**
 * Obtiene credenciales de Microsoft To Do (OAuth2)
 */
export async function getMicrosoftToDoCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'todo', 'microsoftToDoOAuth2Api');
}

// ============================================================================
// 🆕 MYSQL
// ============================================================================

/**
 * Obtiene credenciales de MySQL
 */
export async function getMySqlCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'mysql', 'mySql');
}

// ============================================================================
// 🆕 AWS
// ============================================================================

/**
 * Obtiene credenciales de AWS
 * @param type - 'iam' para IAM credentials (Access Key ID + Secret),
 *               'assumeRole' para Assume Role via STS
 */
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

// ============================================================================
// 🆕 BOX
// ============================================================================

/**
 * Obtiene credenciales de Box (OAuth2)
 */
export async function getBoxCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'box', 'boxOAuth2Api');
}

// ============================================================================
// 🆕 CLOUDFLARE
// ============================================================================

/**
 * Obtiene credenciales de Cloudflare (API Token)
 */
export async function getCloudflareCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'cloudflare', 'cloudflareApi');
}

// ============================================================================
// 🆕 HUBSPOT
// ============================================================================

/**
 * Obtiene credenciales de HubSpot
 * @param type - 'apiKey' para API Key (legacy/private apps),
 *               'appToken' para App Token (developer apps)
 */
export async function getHubspotCredentials(
  userId: string,
  type: 'apiKey' | 'appToken' = 'apiKey'
): Promise<UserCredentials | null> {
  const credentialTypeMap = {
    apiKey: 'hubspotApi',
    appToken: 'hubspotAppToken',
  };
  return getUserCredentials(userId, 'hubspot', credentialTypeMap[type]);
}

// ============================================================================
// 🆕 SALESFORCE
// ============================================================================

/**
 * Obtiene credenciales de Salesforce
 * @param type - 'oauth2' para OAuth2 (PKCE),
 *               'jwt' para JWT Bearer Token
 */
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

// ============================================================================
// 🆕 QUICKBOOKS
// ============================================================================

/**
 * Obtiene credenciales de QuickBooks (OAuth2)
 */
export async function getQuickBooksCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'quickbooks', 'quickBooksOAuth2Api');
}

// ============================================================================
// 🆕 FIGMA
// ============================================================================

/**
 * Obtiene credenciales de Figma (Personal Access Token)
 */
export async function getFigmaCredentials(
  userId: string
): Promise<UserCredentials | null> {
  return getUserCredentials(userId, 'figma', 'figmaApi');
}