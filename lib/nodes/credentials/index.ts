// lib/nodes/credentials/index.ts
// Punto de entrada del sistema de credenciales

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
  GoogleSheetsTriggerOAuth2Api, 
  googleSheetsTriggerOAuth2ApiCredentials 
} from './googleSheets/GoogleSheetsTriggerOAuth2Api.credentials';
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
// 🔥 AIRTABLE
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
// 🔥 GMAIL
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
// 🔥 SHOPIFY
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
// 🔥 KAFKA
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
// 🔥 ORACLE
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