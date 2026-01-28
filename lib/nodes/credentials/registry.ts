// lib/nodes/credentials/registry.ts
// Registry que carga credenciales automáticamente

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

// Facebook
import { FacebookGraphApi } from './facebook/FacebookGraphApi.credentials';
import { FacebookGraphAppApi } from './facebook/FacebookGraphAppApi.credentials';
import { FacebookLeadAdsOAuth2Api } from './facebook/FacebookLeadAdsOAuth2Api.credentials';

// Google Sheets
import { GoogleSheetsOAuth2Api } from './googleSheets/GoogleSheetsOAuth2Api.credentials';
import { GoogleSheetsTriggerOAuth2Api } from './googleSheets/GoogleSheetsTriggerOAuth2Api.credentials';

// Telegram
import { TelegramApi } from './telegram/TelegramApi.credentials';

// WhatsApp
import { WhatsAppApi } from './whatsapp/WhatsAppApi.credentials';
import { WhatsAppTriggerApi } from './whatsapp/WhatsAppTriggerApi.credentials';

// Supabase
import { SupabaseApi } from './supabase/SupabaseApi.credentials';

// YouTube
import { YouTubeOAuth2Api } from './youtube/YouTubeOAuth2Api.credentials';

// Notion
import { NotionApi } from './notion/NotionApi.credentials';
import { NotionOAuth2Api } from './notion/NotionOAuth2Api.credentials';

// 🔥 Airtable
import { AirtableApi } from './airtable/AirtableApi.credentials';
import { AirtableTokenApi } from './airtable/AirtableTokenApi.credentials';
import { AirtableOAuth2Api } from './airtable/AirtableOAuth2Api.credentials';

// 🔥 Gmail
import { GmailOAuth2Api } from './gmail/GmailOAuth2Api.credentials';

// 🔥 Shopify
import { ShopifyApi } from './shopify/ShopifyApi.credentials';
import { ShopifyAccessTokenApi } from './shopify/ShopifyAccessTokenApi.credentials';
import { ShopifyOAuth2Api } from './shopify/ShopifyOAuth2Api.credentials';

// 🔥 Kafka
import { Kafka } from './kafka/Kafka.credentials';

// 🔥 Oracle
import { OracleDBApi } from './oracle/OracleDBApi.credentials';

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
  
  // Facebook
  new FacebookGraphApi(),
  new FacebookGraphAppApi(),
  new FacebookLeadAdsOAuth2Api(),
  
  // Google Sheets
  new GoogleSheetsOAuth2Api(),
  new GoogleSheetsTriggerOAuth2Api(),
  
  // Telegram
  new TelegramApi(),
  
  // WhatsApp
  new WhatsAppApi(),
  new WhatsAppTriggerApi(),
  
  // Supabase
  new SupabaseApi(),
  
  // YouTube
  new YouTubeOAuth2Api(),
  
  // Notion
  new NotionApi(),
  new NotionOAuth2Api(),
  
  // 🔥 Airtable
  new AirtableApi(),
  new AirtableTokenApi(),
  new AirtableOAuth2Api(),
  
  // 🔥 Gmail
  new GmailOAuth2Api(),
  
  // 🔥 Shopify
  new ShopifyApi(),
  new ShopifyAccessTokenApi(),
  new ShopifyOAuth2Api(),
  
  // 🔥 Kafka
  new Kafka(),
  
  // 🔥 Oracle
  new OracleDBApi(),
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