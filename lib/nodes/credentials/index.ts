// lib/nodes/credentials/index.ts
// Punto de entrada del sistema de credenciales
// 🔥 v16.0: +HTTP Request credentials (Bearer, Basic, Header, Query, Digest)

// ============================================================================
// TYPES
// ============================================================================
export * from './types';

// ============================================================================
// LOADER & REGISTRY
// ============================================================================
export { credentialLoader, type CredentialField } from './loader';
export { CredentialRegistry } from './registry';

// ============================================================================
// DISCORD
// ============================================================================
export { 
  DiscordBotApi, 
  discordBotApiCredentials 
} from './discord/DiscordBotApi.credentials';
export { 
  DiscordOAuth2Api, 
  discordOAuth2ApiCredentials 
} from './discord/DiscordOAuth2Api.credentials';
export { 
  DiscordWebhookApi, 
  discordWebhookApiCredentials 
} from './discord/DiscordWebhookApi.credentials';
export { 
  discordCredentials, 
  discordAuthValueMap,
  type DiscordCredentialType 
} from './discord';

// ============================================================================
// GIT
// ============================================================================
export { 
  GitPassword, 
  gitPasswordCredentials 
} from './git/GitPassword.credentials';

// ============================================================================
// GITHUB
// ============================================================================
export { 
  GithubApi, 
  githubApiCredentials 
} from './github/GithubApi.credentials';

// ============================================================================
// GITLAB
// ============================================================================
export { 
  GitlabApi, 
  gitlabApiCredentials 
} from './gitlab/GitlabApi.credentials';

// ============================================================================
// GOOGLE CALENDAR
// ============================================================================
export { 
  GoogleCalendarOAuth2Api, 
  googleCalendarOAuth2ApiCredentials 
} from './googleCalendar/GoogleCalendarOAuth2Api.credentials';

// ============================================================================
// DROPBOX
// ============================================================================
export { 
  DropboxApi, 
  dropboxApiCredentials 
} from './dropbox/DropboxApi.credentials';
export { 
  DropboxOAuth2Api, 
  dropboxOAuth2ApiCredentials 
} from './dropbox/DropboxOAuth2Api.credentials';
export { 
  dropboxCredentials, 
  dropboxAuthValueMap,
  type DropboxCredentialType 
} from './dropbox';

// ============================================================================
// FACEBOOK
// ============================================================================
export { 
  FacebookGraphApi, 
  facebookGraphApiCredentials 
} from './facebook/FacebookGraphApi.credentials';
export { 
  FacebookGraphAppApi, 
  facebookGraphAppApiCredentials 
} from './facebook/FacebookGraphAppApi.credentials';
export { 
  FacebookLeadAdsOAuth2Api, 
  facebookLeadAdsOAuth2ApiCredentials 
} from './facebook/FacebookLeadAdsOAuth2Api.credentials';
export { 
  facebookCredentials, 
  facebookAuthValueMap,
  type FacebookCredentialType 
} from './facebook';

// ============================================================================
// GOOGLE SHEETS
// ============================================================================
export { 
  GoogleSheetsOAuth2Api, 
  googleSheetsOAuth2ApiCredentials 
} from './googleSheets/GoogleSheetsOAuth2Api.credentials';
export { 
  googleSheetsCredentials, 
  googleSheetsAuthValueMap,
  type GoogleSheetsCredentialType 
} from './googleSheets';

// ============================================================================
// TELEGRAM
// ============================================================================
export { 
  TelegramApi, 
  telegramApiCredentials 
} from './telegram/TelegramApi.credentials';
export { 
  telegramCredentials, 
  telegramAuthValueMap,
  type TelegramCredentialType 
} from './telegram';

// ============================================================================
// WHATSAPP
// ============================================================================
export { 
  WhatsAppApi, 
  whatsAppApiCredentials 
} from './whatsapp/WhatsAppApi.credentials';
export { 
  WhatsAppTriggerApi, 
  whatsAppTriggerApiCredentials 
} from './whatsapp/WhatsAppTriggerApi.credentials';
export { 
  whatsappCredentials, 
  whatsappAuthValueMap,
  type WhatsAppCredentialType 
} from './whatsapp';

// ============================================================================
// SUPABASE
// ============================================================================
export { 
  SupabaseApi, 
  supabaseApiCredentials 
} from './supabase/SupabaseApi.credentials';
export { 
  supabaseCredentials, 
  supabaseAuthValueMap,
  type SupabaseCredentialType 
} from './supabase';

// ============================================================================
// YOUTUBE
// ============================================================================
export { 
  YouTubeOAuth2Api, 
  youTubeOAuth2ApiCredentials 
} from './youtube/YouTubeOAuth2Api.credentials';
export { 
  youtubeCredentials, 
  youtubeAuthValueMap,
  type YouTubeCredentialType 
} from './youtube';

// ============================================================================
// NOTION
// ============================================================================
export { 
  NotionApi, 
  notionApiCredentials 
} from './notion/NotionApi.credentials';
export { 
  NotionOAuth2Api, 
  notionOAuth2ApiCredentials 
} from './notion/NotionOAuth2Api.credentials';
export { 
  notionCredentials, 
  notionAuthValueMap,
  type NotionCredentialType 
} from './notion';

// ============================================================================
// AIRTABLE
// ============================================================================
export { 
  AirtableApi, 
  airtableApiCredentials 
} from './airtable/AirtableApi.credentials';
export { 
  AirtableTokenApi, 
  airtableTokenApiCredentials 
} from './airtable/AirtableTokenApi.credentials';
export { 
  AirtableOAuth2Api, 
  airtableOAuth2ApiCredentials 
} from './airtable/AirtableOAuth2Api.credentials';
export { 
  airtableCredentials, 
  airtableAuthValueMap,
  type AirtableCredentialType 
} from './airtable';

// ============================================================================
// GMAIL
// ============================================================================
export { 
  GmailOAuth2Api, 
  gmailOAuth2ApiCredentials 
} from './gmail/GmailOAuth2Api.credentials';
export { 
  gmailCredentials, 
  gmailAuthValueMap,
  type GmailCredentialType 
} from './gmail';

// ============================================================================
// SHOPIFY
// ============================================================================
export { 
  ShopifyApi, 
  shopifyApiCredentials 
} from './shopify/ShopifyApi.credentials';
export { 
  ShopifyAccessTokenApi, 
  shopifyAccessTokenApiCredentials 
} from './shopify/ShopifyAccessTokenApi.credentials';
export { 
  ShopifyOAuth2Api, 
  shopifyOAuth2ApiCredentials 
} from './shopify/ShopifyOAuth2Api.credentials';
export { 
  shopifyCredentials, 
  shopifyAuthValueMap,
  type ShopifyCredentialType 
} from './shopify';

// ============================================================================
// KAFKA
// ============================================================================
export { 
  Kafka, 
  kafkaCredentials 
} from './kafka/Kafka.credentials';
export { 
  allKafkaCredentials, 
  kafkaAuthValueMap,
  type KafkaCredentialType 
} from './kafka';

// ============================================================================
// ORACLE
// ============================================================================
export { 
  OracleDBApi, 
  oracleDBApiCredentials 
} from './oracle/OracleDBApi.credentials';
export { 
  oracleCredentials, 
  oracleAuthValueMap,
  type OracleCredentialType 
} from './oracle';

// ============================================================================
// REDIS
// ============================================================================
export { 
  Redis, 
  redisCredentials,
  redisCredentialsProperties,
} from './redis/Redis.credentials';
export { 
  allRedisCredentials, 
  redisAuthValueMap,
  type RedisCredentialType 
} from './redis';

// ============================================================================
// SLACK
// ============================================================================
export { 
  SlackApi, 
  slackApiCredentials,
  slackApiCredentialsProperties,
} from './slack/SlackApi.credentials';
export { 
  SlackOAuth2Api, 
  slackOAuth2ApiCredentials,
  slackOAuth2ApiCredentialsProperties,
} from './slack/SlackOAuth2Api.credentials';
export { 
  slackCredentials, 
  slackAuthValueMap,
  type SlackCredentialType 
} from './slack';

// ============================================================================
// POSTGRES
// ============================================================================
export { 
  PostgresCredentials, 
  postgresCredentials 
} from './postgres/Postgres.credentials';
export { 
  postgresCredentialTypes,
  postgresAuthValueMap,
  postgresCredentialsArray,
  type PostgresCredentialType 
} from './postgres';

// ============================================================================
// JIRA
// ============================================================================
export { 
  JiraSoftwareCloudApiCredentials, 
  jiraSoftwareCloudApiCredentials 
} from './jira/JiraSoftwareCloudApi.credentials';
export { 
  JiraSoftwareServerApiCredentials, 
  jiraSoftwareServerApiCredentials 
} from './jira/JiraSoftwareServerApi.credentials';
export { 
  JiraSoftwareServerPatApiCredentials, 
  jiraSoftwareServerPatApiCredentials 
} from './jira/JiraSoftwareServerPatApi.credentials';
export { 
  jiraCredentialTypes,
  jiraAuthValueMap,
  jiraCredentialsArray,
  jiraCredentials,
  type JiraCredentialType 
} from './jira';

// ============================================================================
// LINEAR
// ============================================================================
export { 
  LinearApi, 
  linearApiCredentials 
} from './linear/LinearApi.credentials';
export { 
  LinearOAuth2Api, 
  linearOAuth2ApiCredentials 
} from './linear/LinearOAuth2Api.credentials';
export { 
  linearCredentials, 
  linearAuthValueMap,
  type LinearCredentialType 
} from './linear';

// ============================================================================
// MAILCHIMP
// ============================================================================
export { 
  MailchimpApi, 
  mailchimpApiCredentials 
} from './mailchimp/MailchimpApi.credentials';
export { 
  MailchimpOAuth2Api, 
  mailchimpOAuth2ApiCredentials 
} from './mailchimp/MailchimpOAuth2Api.credentials';
export { 
  mailchimpCredentials, 
  mailchimpAuthValueMap,
  type MailchimpCredentialType 
} from './mailchimp';

// ============================================================================
// WOOCOMMERCE
// ============================================================================
export { 
  WooCommerceApi, 
  wooCommerceApiCredentials 
} from './woocommerce/WooCommerceApi.credentials';
export { 
  wooCommerceCredentials, 
  wooCommerceAuthValueMap,
  type WooCommerceCredentialType 
} from './woocommerce';

// ============================================================================
// GOOGLE BIGQUERY
// ============================================================================
export { 
  GoogleBigQueryOAuth2Api, 
  googleBigQueryOAuth2ApiCredentials 
} from './googlebigquery/GoogleBigQueryOAuth2Api.credentials';
export { 
  googleBigQueryCredentials, 
  googleBigQueryAuthValueMap,
  type GoogleBigQueryCredentialType 
} from './googlebigquery';

// ============================================================================
// HTTP AUTH (for Webhook node)
// ============================================================================
export { 
  HttpBasicAuth, 
  httpBasicAuthCredentials,
  httpBasicAuthCredentialsProperties,
} from './webhook/WebhookBasicAuth.credentials';
export { 
  HttpHeaderAuth, 
  httpHeaderAuthCredentials,
  httpHeaderAuthCredentialsProperties,
} from './webhook/WebhookHeaderAuth.credentials';
export { 
  JwtAuth, 
  jwtAuthCredentials,
  jwtAuthCredentialsProperties,
} from './webhook/JwtAuth.credentials';
export { 
  httpAuthCredentials, 
  httpAuthValueMap,
  type HttpAuthCredentialType 
} from './webhook';

// ============================================================================
// NPM
// ============================================================================
export { 
  NpmApi, 
  npmApiCredentials,
  npmApiCredentialsProperties,
} from './npm/NpmApi.credentials';
export { 
  npmCredentials, 
  npmAuthValueMap,
  type NpmCredentialType 
} from './npm';

// ============================================================================
// N8N
// ============================================================================
export { 
  N8nApi, 
  n8nApiCredentials 
} from './n8n/N8nApi.credentials';
export { 
  n8nCredentials, 
  n8nAuthValueMap,
  type N8nCredentialType 
} from './n8n';

// ============================================================================
// MICROSOFT BASE OAuth2
// ============================================================================
export { 
  MicrosoftOAuth2Api, 
  microsoftOAuth2ApiCredentials 
} from './microsoft/MicrosoftOAuth2Api.credentials';
export { 
  microsoftCredentials, 
  microsoftAuthValueMap,
  type MicrosoftCredentialType 
} from './microsoft';

// ============================================================================
// MICROSOFT AZURE
// ============================================================================
export { 
  MicrosoftAzureCosmosDbSharedKeyApi, 
  microsoftAzureCosmosDbSharedKeyApiCredentials 
} from './azure/MicrosoftAzureCosmosDbSharedKeyApi.credentials';
export { 
  MicrosoftAzureMonitorOAuth2Api, 
  microsoftAzureMonitorOAuth2ApiCredentials 
} from './azure/MicrosoftAzureMonitorOAuth2Api.credentials';
export { 
  azureCredentials, 
  azureAuthValueMap,
  type AzureCredentialType 
} from './azure';

// ============================================================================
// MICROSOFT DYNAMICS
// ============================================================================
export { 
  MicrosoftDynamicsOAuth2Api, 
  microsoftDynamicsOAuth2ApiCredentials 
} from './dynamics/MicrosoftDynamicsOAuth2Api.credentials';
export { 
  dynamicsCredentials, 
  dynamicsAuthValueMap,
  type DynamicsCredentialType 
} from './dynamics';

// ============================================================================
// MICROSOFT ENTRA ID
// ============================================================================
export { 
  MicrosoftEntraOAuth2Api, 
  microsoftEntraOAuth2ApiCredentials 
} from './entra/MicrosoftEntraOAuth2Api.credentials';
export { 
  entraCredentials, 
  entraAuthValueMap,
  type EntraCredentialType 
} from './entra';

// ============================================================================
// MICROSOFT EXCEL
// ============================================================================
export { 
  MicrosoftExcelOAuth2Api, 
  microsoftExcelOAuth2ApiCredentials 
} from './excel/MicrosoftExcelOAuth2Api.credentials';
export { 
  excelCredentials, 
  excelAuthValueMap,
  type ExcelCredentialType 
} from './excel';

// ============================================================================
// MICROSOFT GRAPH SECURITY
// ============================================================================
export { 
  MicrosoftGraphSecurityOAuth2Api, 
  microsoftGraphSecurityOAuth2ApiCredentials 
} from './graphSecurity/MicrosoftGraphSecurityOAuth2Api.credentials';
export { 
  graphSecurityCredentials, 
  graphSecurityAuthValueMap,
  type GraphSecurityCredentialType 
} from './graphSecurity';

// ============================================================================
// MICROSOFT ONEDRIVE
// ============================================================================
export { 
  MicrosoftOneDriveOAuth2Api, 
  microsoftOneDriveOAuth2ApiCredentials 
} from './onedrive/MicrosoftOneDriveOAuth2Api.credentials';
export { 
  onedriveCredentials, 
  onedriveAuthValueMap,
  type OneDriveCredentialType 
} from './onedrive';

// ============================================================================
// MICROSOFT OUTLOOK
// ============================================================================
export { 
  MicrosoftOutlookOAuth2Api, 
  microsoftOutlookOAuth2ApiCredentials 
} from './outlook/MicrosoftOutlookOAuth2Api.credentials';
export { 
  outlookCredentials, 
  outlookAuthValueMap,
  type OutlookCredentialType 
} from './outlook';

// ============================================================================
// MICROSOFT SHAREPOINT
// ============================================================================
export { 
  MicrosoftSharePointOAuth2Api, 
  microsoftSharePointOAuth2ApiCredentials 
} from './microsoft-sharepoint/MicrosoftSharePointOAuth2Api.credentials';
export { 
  microsoftSharePointCredentials, 
  microsoftSharePointAuthValueMap,
  type MicrosoftSharePointCredentialType 
} from './microsoft-sharepoint';

// ============================================================================
// MICROSOFT SQL
// ============================================================================
export { 
  MicrosoftSqlCredentials, 
  microsoftSqlCredentials 
} from './microsoft-sql/MicrosoftSql.credentials';
export { 
  microsoftSqlAllCredentials, 
  microsoftSqlAuthValueMap,
  type MicrosoftSqlCredentialType 
} from './microsoft-sql';

// ============================================================================
// MICROSOFT TEAMS
// ============================================================================
export { 
  MicrosoftTeamsOAuth2Api, 
  microsoftTeamsOAuth2ApiCredentials 
} from './microsoft-teams/MicrosoftTeamsOAuth2Api.credentials';
export { 
  microsoftTeamsCredentials, 
  microsoftTeamsAuthValueMap,
  type MicrosoftTeamsCredentialType 
} from './microsoft-teams';

// ============================================================================
// MICROSOFT TO DO
// ============================================================================
export { 
  MicrosoftToDoOAuth2Api, 
  microsoftToDoOAuth2ApiCredentials 
} from './microsoft-todo/MicrosoftToDoOAuth2Api.credentials';
export { 
  microsoftToDoCredentials, 
  microsoftToDoAuthValueMap,
  type MicrosoftToDoCredentialType 
} from './microsoft-todo';

// ============================================================================
// 🆕 MYSQL
// ============================================================================
export { 
  MySql, 
  mySqlCredentials 
} from './mysql/MySql.credentials';
export { 
  mysqlCredentials, 
  mysqlAuthValueMap,
  type MySqlCredentialType 
} from './mysql';

// ============================================================================
// 🆕 AWS
// ============================================================================
export { 
  Aws, 
  awsCredentials 
} from './aws/Aws.credentials';
export { 
  AwsAssumeRole, 
  awsAssumeRoleCredentials 
} from './aws/AwsAssumeRole.credentials';
export { 
  awsAllCredentials, 
  awsAuthValueMap,
  type AwsCredentialType 
} from './aws';

// ============================================================================
// 🆕 BOX
// ============================================================================
export { 
  BoxOAuth2Api, 
  boxOAuth2ApiCredentials 
} from './box/BoxOAuth2Api.credentials';
export { 
  boxCredentials, 
  boxAuthValueMap,
  type BoxCredentialType 
} from './box';

// ============================================================================
// 🆕 CLOUDFLARE
// ============================================================================
export { 
  CloudflareApi, 
  cloudflareApiCredentials 
} from './cloudflare/CloudflareApi.credentials';
export { 
  cloudflareCredentials, 
  cloudflareAuthValueMap,
  type CloudflareCredentialType 
} from './cloudflare';

// ============================================================================
// 🆕 HUBSPOT
// ============================================================================
export { 
  HubspotApi, 
  hubspotApiCredentials 
} from './hubspot/HubspotApi.credentials';
export { 
  HubspotAppToken, 
  hubspotAppTokenCredentials 
} from './hubspot/HubspotAppToken.credentials';
export { 
  hubspotCredentials, 
  hubspotAuthValueMap,
  type HubspotCredentialType 
} from './hubspot';

// ============================================================================
// 🆕 SALESFORCE
// ============================================================================
export { 
  SalesforceOAuth2Api, 
  salesforceOAuth2ApiCredentials 
} from './salesforce/SalesforceOAuth2Api.credentials';
export { 
  SalesforceJwtApi, 
  salesforceJwtApiCredentials 
} from './salesforce/SalesforceJwtApi.credentials';
export { 
  salesforceCredentials, 
  salesforceAuthValueMap,
  type SalesforceCredentialType 
} from './salesforce';

// ============================================================================
// 🆕 QUICKBOOKS
// ============================================================================
export { 
  QuickBooksOAuth2Api, 
  quickBooksOAuth2ApiCredentials 
} from './quickbooks/QuickBooksOAuth2Api.credentials';
export { 
  quickBooksCredentials, 
  quickBooksAuthValueMap,
  type QuickBooksCredentialType 
} from './quickbooks';

// ============================================================================
// 🆕 FIGMA
// ============================================================================
export { 
  FigmaApi, 
  figmaApiCredentials 
} from './figma/FigmaApi.credentials';
export { 
  figmaCredentials, 
  figmaAuthValueMap,
  type FigmaCredentialType 
} from './figma';

// ============================================================================
// 🔥 HTTP REQUEST CREDENTIALS
// ============================================================================
export { 
  HttpBearerAuth, 
  httpBearerAuthCredentials 
} from './http/HttpBearerAuth.credentials';
export { 
  HttpBasicAuth as HttpRequestBasicAuth, 
  httpBasicAuthCredentials as httpRequestBasicAuthCredentials 
} from './http/HttpBasicAuth.credentials';
export { 
  HttpHeaderAuth as HttpRequestHeaderAuth, 
  httpHeaderAuthCredentials as httpRequestHeaderAuthCredentials 
} from './http/HttpHeaderAuth.credentials';
export { 
  HttpQueryAuth, 
  httpQueryAuthCredentials 
} from './http/HttpQueryAuth.credentials';
export { 
  HttpDigestAuth, 
  httpDigestAuthCredentials 
} from './http/HttpDigestAuth.credentials';

// ============================================================================
// 🔥 S3 CREDENTIALS
// ============================================================================
export { 
  S3, 
  s3Credentials, 
  s3CredentialsProperties 
} from './s3/S3.credentials';
export { 
  s3AllCredentials, 
  s3AuthValueMap,
  type S3CredentialType
} from './s3';

// ============================================================================
// HUBSPOT OAUTH2 + DEVELOPER
// ============================================================================
export { HubspotOAuth2Api, hubspotOAuth2ApiCredentials } from './hubspot/HubspotOAuth2Api.credentials';
export { HubspotDeveloperApi } from './hubspot/HubspotDeveloperApi.credentials';

// ============================================================================
// AZURE STORAGE
// ============================================================================
export { AzureStorageSharedKeyApi, azureStorageSharedKeyApiCredentials } from './azurestorage/AzureStorageSharedKeyApi.credentials';
export { AzureStorageOAuth2Api, azureStorageOAuth2ApiCredentials } from './azurestorage/AzureStorageOAuth2Api.credentials';

// ============================================================================
// STRIPE
// ============================================================================
export { StripeApi, stripeApiCredentials } from './stripe/StripeApi.credentials';

// ============================================================================
// MONGODB
// ============================================================================
export { MongoDb, mongoDbCredentials } from './mongodb/MongoDb.credentials';

// ============================================================================
// GOOGLE DRIVE
// ============================================================================
export { GoogleDriveOAuth2Api, googleDriveOAuth2ApiCredentials } from './googledrive/GoogleDriveOAuth2Api.credentials';