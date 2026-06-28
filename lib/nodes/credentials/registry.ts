// lib/nodes/credentials/registry.ts
// Registry que carga credenciales automáticamente
// 🔥 v16.0: +HTTP Request credentials (Bearer, Basic, Header, Query, Digest)

import { credentialLoader, type CredentialField } from './loader';
import type { ICredentialType } from './types';

// ============================================================================
// IMPORT CLASES
// ============================================================================

// Discord
import { DiscordBotApi } from './discord/DiscordBotApi.credentials';
import { DiscordOAuth2Api } from './discord/DiscordOAuth2Api.credentials';
import { DiscordWebhookApi } from './discord/DiscordWebhookApi.credentials';

// Git
import { GitPassword } from './git/GitPassword.credentials';

// GitHub
import { GithubApi } from './github/GithubApi.credentials';

// GitLab
import { GitlabApi } from './gitlab/GitlabApi.credentials';

// Google Calendar
import { GoogleCalendarOAuth2Api } from './googleCalendar/GoogleCalendarOAuth2Api.credentials';

// Dropbox
import { DropboxApi } from './dropbox/DropboxApi.credentials';
import { DropboxOAuth2Api } from './dropbox/DropboxOAuth2Api.credentials';

// Google Sheets
import { GoogleSheetsOAuth2Api } from './googleSheets/GoogleSheetsOAuth2Api.credentials';

// Telegram
import { TelegramApi } from './telegram/TelegramApi.credentials';

// WhatsApp
import { WhatsAppApi } from './whatsapp/WhatsAppApi.credentials';
import { WhatsAppTriggerApi } from './whatsapp/WhatsAppTriggerApi.credentials';

// Supabase
import { SupabaseApi } from './supabase/SupabaseApi.credentials';

// YouTube
import { YouTubeOAuth2Api } from './youtube/YouTubeOAuth2Api.credentials';

// Airtable
import { AirtableApi } from './airtable/AirtableApi.credentials';
import { AirtableTokenApi } from './airtable/AirtableTokenApi.credentials';
import { AirtableOAuth2Api } from './airtable/AirtableOAuth2Api.credentials';

// Shopify
import { ShopifyApi } from './shopify/ShopifyApi.credentials';
import { ShopifyAccessTokenApi } from './shopify/ShopifyAccessTokenApi.credentials';
import { ShopifyOAuth2Api } from './shopify/ShopifyOAuth2Api.credentials';

// Kafka (legacy n8n credential for the canvas node)
import { Kafka } from './kafka/Kafka.credentials';
// Kafka SOURCE credential (Foundry-style, independent)
import { KafkaSource } from './kafka/KafkaSource.credentials';

// Oracle
import { OracleDBApi } from './oracle/OracleDBApi.credentials';

// Redis
import { Redis } from './redis/Redis.credentials';

// Postgres
import { PostgresCredentials } from './postgres/Postgres.credentials';

// Apache HBase (cdata JDBC)
import { ApacheHBase } from './hbase/ApacheHBase.credentials';

// Snowflake (data warehouse)
import { Snowflake } from './snowflake/Snowflake.credentials';

// Jira
import { JiraSoftwareCloudApiCredentials } from './jira/JiraSoftwareCloudApi.credentials';
import { JiraSoftwareServerApiCredentials } from './jira/JiraSoftwareServerApi.credentials';
import { JiraSoftwareServerPatApiCredentials } from './jira/JiraSoftwareServerPatApi.credentials';

// Linear
import { LinearApi } from './linear/LinearApi.credentials';
import { LinearOAuth2Api } from './linear/LinearOAuth2Api.credentials';

// Mailchimp
import { MailchimpApi } from './mailchimp/MailchimpApi.credentials';
import { MailchimpOAuth2Api } from './mailchimp/MailchimpOAuth2Api.credentials';

// WooCommerce
import { WooCommerceApi } from './woocommerce/WooCommerceApi.credentials';

// Google BigQuery
import { GoogleBigQueryOAuth2Api } from './googlebigquery/GoogleBigQueryOAuth2Api.credentials';

// HTTP Auth (for Webhook)
import { HttpBasicAuth } from './webhook/WebhookBasicAuth.credentials';
import { HttpHeaderAuth } from './webhook/WebhookHeaderAuth.credentials';
import { JwtAuth } from './webhook/JwtAuth.credentials';

// NPM
import { NpmApi } from './npm/NpmApi.credentials';

// n8n
import { N8nApi } from './n8n/N8nApi.credentials';

// Microsoft Base OAuth2
import { MicrosoftOAuth2Api } from './microsoft/MicrosoftOAuth2Api.credentials';

// Microsoft Azure
import { MicrosoftAzureCosmosDbSharedKeyApi } from './azure/MicrosoftAzureCosmosDbSharedKeyApi.credentials';
import { MicrosoftAzureMonitorOAuth2Api } from './azure/MicrosoftAzureMonitorOAuth2Api.credentials';

// Microsoft Dynamics
import { MicrosoftDynamicsOAuth2Api } from './dynamics/MicrosoftDynamicsOAuth2Api.credentials';

// Microsoft Entra ID
import { MicrosoftEntraOAuth2Api } from './entra/MicrosoftEntraOAuth2Api.credentials';

// Microsoft Excel
import { MicrosoftExcelOAuth2Api } from './excel/MicrosoftExcelOAuth2Api.credentials';

// Microsoft Graph Security
import { MicrosoftGraphSecurityOAuth2Api } from './graphSecurity/MicrosoftGraphSecurityOAuth2Api.credentials';

// Microsoft OneDrive
import { MicrosoftOneDriveOAuth2Api } from './onedrive/MicrosoftOneDriveOAuth2Api.credentials';

// Microsoft Outlook
import { MicrosoftOutlookOAuth2Api } from './outlook/MicrosoftOutlookOAuth2Api.credentials';

// Microsoft SharePoint
import { MicrosoftSharePointOAuth2Api } from './microsoft-sharepoint/MicrosoftSharePointOAuth2Api.credentials';

// Microsoft SQL
import { MicrosoftSqlCredentials } from './microsoft-sql/MicrosoftSql.credentials';

// Microsoft Teams
import { MicrosoftTeamsOAuth2Api } from './microsoft-teams/MicrosoftTeamsOAuth2Api.credentials';

// Microsoft To Do
import { MicrosoftToDoOAuth2Api } from './microsoft-todo/MicrosoftToDoOAuth2Api.credentials';

// 🆕 MySQL
import { MySql } from './mysql/MySql.credentials';

// 🆕 AWS
import { Aws } from './aws/Aws.credentials';
import { AwsAssumeRole } from './aws/AwsAssumeRole.credentials';

// 🆕 HubSpot
import { HubspotApi } from './hubspot/HubspotApi.credentials';
import { HubspotAppToken } from './hubspot/HubspotAppToken.credentials';

// 🆕 Salesforce
import { SalesforceOAuth2Api } from './salesforce/SalesforceOAuth2Api.credentials';
import { SalesforceJwtApi } from './salesforce/SalesforceJwtApi.credentials';

// 🆕 QuickBooks
import { QuickBooksOAuth2Api } from './quickbooks/QuickBooksOAuth2Api.credentials';

// 🔥 HTTP Request credentials
import { HttpBearerAuth } from './http/HttpBearerAuth.credentials';
import { HttpBasicAuth as HttpRequestBasicAuth } from './http/HttpBasicAuth.credentials';
import { HttpHeaderAuth as HttpRequestHeaderAuth } from './http/HttpHeaderAuth.credentials';
import { HttpQueryAuth } from './http/HttpQueryAuth.credentials';
import { HttpDigestAuth } from './http/HttpDigestAuth.credentials';

// 🔥 S3 credentials
import { S3 } from './s3/S3.credentials';

// 🔥 HubSpot OAuth2 + Developer (were missing from registry)
import { HubspotOAuth2Api } from './hubspot/HubspotOAuth2Api.credentials';
import { HubspotDeveloperApi } from './hubspot/HubspotDeveloperApi.credentials';

// 🔥 Azure Storage (were missing — credential-map referenced non-existent types)
import { AzureStorageSharedKeyApi } from './azurestorage/AzureStorageSharedKeyApi.credentials';
import { AzureStorageOAuth2Api } from './azurestorage/AzureStorageOAuth2Api.credentials';

// 🔥 Stripe
import { StripeApi } from './stripe/StripeApi.credentials';

// 🔥 MongoDB
import { MongoDb } from './mongodb/MongoDb.credentials';

// 🔥 Cortex
import { CortexApi } from './cortex/CortexApi.credentials';

// =========================================================================
// CRM SERVICES
// =========================================================================

// ActiveCampaign
import { ActiveCampaignApi } from './activeCampaign/ActiveCampaignApi.credentials';

// Affinity
import { AffinityApi } from './affinity/AffinityApi.credentials';

// AgileCRM
import { AgileCrmApi } from './agileCrm/AgileCrmApi.credentials';

// Copper
import { CopperApi } from './copper/CopperApi.credentials';

// Freshdesk
import { FreshdeskApi } from './freshdesk/FreshdeskApi.credentials';

// Monday.com (2 tipos: API Key + OAuth2)
import { MondayComApi } from './mondayCom/MondayComApi.credentials';
import { MondayComOAuth2Api } from './mondayCom/MondayComOAuth2Api.credentials';

// Salesmate
import { SalesmateApi } from './salesmate/SalesmateApi.credentials';

// Zendesk (2 tipos: API Token + OAuth2)
import { ZendeskApi } from './zendesk/ZendeskApi.credentials';
import { ZendeskOAuth2Api } from './zendesk/ZendeskOAuth2Api.credentials';

// ============================================================================
// REGISTRO AUTOMÁTICO
// ============================================================================

const ALL_CREDENTIALS: ICredentialType[] = [
  // Discord
  new DiscordBotApi(),
  new DiscordOAuth2Api(),
  new DiscordWebhookApi(),
  
  // Git
  new GitPassword(),
  
  // GitHub
  new GithubApi(),
  
  // GitLab
  new GitlabApi(),
  
  // Google Calendar
  new GoogleCalendarOAuth2Api(),
  
  // Dropbox
  new DropboxApi(),
  new DropboxOAuth2Api(),
  
  // Google Sheets
  new GoogleSheetsOAuth2Api(),
  
  // Telegram
  new TelegramApi(),
  
  // WhatsApp
  new WhatsAppApi(),
  new WhatsAppTriggerApi(),
  
  // Supabase (PostgreSQL direct connection)
  new SupabaseApi(),
  
  // YouTube
  new YouTubeOAuth2Api(),
  
  // Airtable
  new AirtableApi(),
  new AirtableTokenApi(),
  new AirtableOAuth2Api(),
  
  // Shopify
  new ShopifyApi(),
  new ShopifyAccessTokenApi(),
  new ShopifyOAuth2Api(),
  
  // Kafka (legacy n8n — canvas node)
  new Kafka(),
  // Kafka SOURCE (Foundry-style)
  new KafkaSource(),
  
  // ── Databases ──
  
  // Oracle
  new OracleDBApi(),
  
  // Redis
  new Redis(),
  
  // Postgres
  new PostgresCredentials(),
  
  // 🆕 MySQL
  new MySql(),

  // 🆕 Apache HBase (cdata JDBC)
  new ApacheHBase(),

  // 🆕 Snowflake (data warehouse)
  new Snowflake(),

  // Jira (3 tipos)
  new JiraSoftwareCloudApiCredentials(),
  new JiraSoftwareServerApiCredentials(),
  new JiraSoftwareServerPatApiCredentials(),
  
  // Linear (2 tipos)
  new LinearApi(),
  new LinearOAuth2Api(),
  
  // Mailchimp (2 tipos)
  new MailchimpApi(),
  new MailchimpOAuth2Api(),
  
  // WooCommerce
  new WooCommerceApi(),
  
  
  // Google BigQuery
  new GoogleBigQueryOAuth2Api(),
  
  // HTTP Auth (3 tipos - for Webhook)
  new HttpBasicAuth(),
  new HttpHeaderAuth(),
  new JwtAuth(),
  
  // NPM
  new NpmApi(),
  
  // n8n
  new N8nApi(),
  
  // Microsoft Base OAuth2 (base para todos los demás)
  new MicrosoftOAuth2Api(),
  
  // Microsoft Azure (2 tipos)
  new MicrosoftAzureCosmosDbSharedKeyApi(),
  new MicrosoftAzureMonitorOAuth2Api(),
  
  // Microsoft Dynamics
  new MicrosoftDynamicsOAuth2Api(),
  
  // Microsoft Entra ID
  new MicrosoftEntraOAuth2Api(),
  
  // Microsoft Excel
  new MicrosoftExcelOAuth2Api(),
  
  // Microsoft Graph Security
  new MicrosoftGraphSecurityOAuth2Api(),
  
  // Microsoft OneDrive
  new MicrosoftOneDriveOAuth2Api(),
  
  // Microsoft Outlook
  new MicrosoftOutlookOAuth2Api(),
  
  // Microsoft SharePoint
  new MicrosoftSharePointOAuth2Api(),
  
  // Microsoft SQL
  new MicrosoftSqlCredentials(),
  
  // Microsoft Teams
  new MicrosoftTeamsOAuth2Api(),
  
  // Microsoft To Do
  new MicrosoftToDoOAuth2Api(),
  
  // 🆕 AWS (2 tipos)
  new Aws(),
  new AwsAssumeRole(),
  
  // 🆕 HubSpot (2 tipos - API Key + App Token)
  new HubspotApi(),
  new HubspotAppToken(),
  
  // 🆕 Salesforce (2 tipos - OAuth2 + JWT)
  new SalesforceOAuth2Api(),
  new SalesforceJwtApi(),
  
  // 🆕 QuickBooks (1 tipo - OAuth2)
  new QuickBooksOAuth2Api(),
  
  // 🔥 HTTP Request (5 tipos - Bearer, Basic, Header, Query, Digest)
  new HttpBearerAuth(),
  new HttpRequestBasicAuth(),
  new HttpRequestHeaderAuth(),
  new HttpQueryAuth(),
  new HttpDigestAuth(),
  
  // 🔥 S3 (1 tipo - S3 compatible endpoints)
  new S3(),

  // 🔥 HubSpot OAuth2 + Developer
  new HubspotOAuth2Api(),
  new HubspotDeveloperApi(),

  // 🔥 Azure Storage
  new AzureStorageSharedKeyApi(),
  new AzureStorageOAuth2Api(),

  // 🔥 Stripe
  new StripeApi(),

  // 🔥 MongoDB
  new MongoDb(),

  // 🔥 Cortex
  new CortexApi(),

  // =========================================================================
  // CRM SERVICES
  // =========================================================================

  // ActiveCampaign (1 tipo — API Key)
  new ActiveCampaignApi(),

  // Affinity (1 tipo — API Key)
  new AffinityApi(),

  // AgileCRM (1 tipo — API Key + Email)
  new AgileCrmApi(),

  // Copper (1 tipo — API Key + Email)
  new CopperApi(),

  // Freshdesk (1 tipo — API Key)
  new FreshdeskApi(),

  // Monday.com (2 tipos — API Key + OAuth2)
  new MondayComApi(),
  new MondayComOAuth2Api(),

  // Salesmate (1 tipo — Session Token)
  new SalesmateApi(),

  // Zendesk (2 tipos — API Token + OAuth2)
  new ZendeskApi(),
  new ZendeskOAuth2Api(),

];

credentialLoader.registerMany(ALL_CREDENTIALS);

// ============================================================================
// CREDENTIAL REGISTRY CLASS
// ============================================================================

class CredentialRegistryClass {
  getAll(): ICredentialType[] {
    return credentialLoader.getAll();
  }

  getByName(name: string): ICredentialType | undefined {
    return credentialLoader.get(name);
  }

  has(name: string): boolean {
    return credentialLoader.has(name);
  }

  getByService(service: string): ICredentialType[] {
    return credentialLoader.getByService(service);
  }

  getFieldsForCredential(name: string): CredentialField[] {
    return credentialLoader.getFieldsForCredential(name);
  }

  getFieldsForService(service: string): Record<string, CredentialField[]> {
    return credentialLoader.getFieldsForService(service);
  }

  getAuthType(credentialName: string): string {
    return credentialLoader.getAuthType(credentialName);
  }

  getDocumentationUrl(credentialName: string): string | undefined {
    return credentialLoader.getDocumentationUrl(credentialName);
  }

  register(credential: ICredentialType): void {
    credentialLoader.register(credential);
  }

  getServices(): string[] {
    return credentialLoader.getServices();
  }

  getStats() {
    return credentialLoader.getStats();
  }

  resolveCredentialName(service: string, authValue?: string): string {
    return credentialLoader.resolveByAuthValue(service, authValue);
  }

  getAuthValue(credentialName: string): string | undefined {
    return credentialLoader.getAuthValue(credentialName);
  }
}

export const CredentialRegistry = new CredentialRegistryClass();
export { credentialLoader };
export type { CredentialField };
