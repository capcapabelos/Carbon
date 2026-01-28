// lib/nodes/credentials/testers/index.ts
// Registry central de testers de credenciales
// 🔥 v6.0: +Airtable, Gmail, Shopify, Kafka, Oracle

import type { CredentialTester, TestResult } from './base';

// Importar todos los testers
import { discordTester } from './discord.tester';
import { githubTester } from './github.tester';
import { gitlabTester } from './gitlab.tester';
import { gitTester } from './git.tester';
import { googleCalendarTester } from './googleCalendar.tester';
import { dropboxTester } from './dropbox.tester';
import { facebookTester } from './facebook.tester';
import { googleSheetsTester } from './googleSheets.tester';
import { telegramTester } from './telegram.tester';
import { whatsappTester } from './whatsapp.tester';
import { supabaseTester } from './supabase.tester';
import { youtubeTester } from './youtube.tester';
import { notionTester } from './notion.tester';
import { airtableTester } from './airtable.tester';       // 🔥 NUEVO
import { gmailTester } from './gmail.tester';             // 🔥 NUEVO
import { shopifyTester } from './shopify.tester';         // 🔥 NUEVO
import { kafkaTester } from './kafka.tester';             // 🔥 NUEVO
import { oracleTester } from './oracle.tester';           // 🔥 NUEVO

// ============================================================================
// REGISTRY
// ============================================================================

const testers: CredentialTester[] = [
  discordTester,
  githubTester,
  gitlabTester,
  gitTester,
  googleCalendarTester,
  dropboxTester,
  facebookTester,
  googleSheetsTester,
  telegramTester,
  whatsappTester,
  supabaseTester,
  youtubeTester,
  notionTester,
  airtableTester,     // 🔥 NUEVO
  gmailTester,        // 🔥 NUEVO
  shopifyTester,      // 🔥 NUEVO
  kafkaTester,        // 🔥 NUEVO
  oracleTester,       // 🔥 NUEVO
];

const testersByService: Map<string, CredentialTester> = new Map(
  testers.map(t => [t.service.toLowerCase(), t])
);

const serviceAliases: Record<string, string> = {
  // GitHub
  'github': 'github',
  'githubapi': 'github',
  'n8n-nodes-base.github': 'github',
  
  // GitLab
  'gitlab': 'gitlab',
  'gitlabapi': 'gitlab',
  'n8n-nodes-base.gitlab': 'gitlab',
  
  // Git
  'git': 'git',
  'gitpassword': 'git',
  'n8n-nodes-base.git': 'git',
  
  // Discord
  'discord': 'discord',
  'discordapi': 'discord',
  'discordbotapi': 'discord',
  'n8n-nodes-base.discord': 'discord',
  
  // Google Calendar
  'googlecalendar': 'googlecalendar',
  'googlecalendaroauth2api': 'googlecalendar',
  'n8n-nodes-base.googlecalendar': 'googlecalendar',
  'calendar': 'googlecalendar',
  'gcal': 'googlecalendar',
  
  // Dropbox
  'dropbox': 'dropbox',
  'dropboxapi': 'dropbox',
  'dropboxoauth2api': 'dropbox',
  'n8n-nodes-base.dropbox': 'dropbox',
  
  // Facebook
  'facebook': 'facebook',
  'facebookgraphapi': 'facebook',
  'facebookgraphappapi': 'facebook',
  'facebookleadadsoauth2api': 'facebook',
  'n8n-nodes-base.facebookgraphapi': 'facebook',
  'n8n-nodes-base.facebooktrigger': 'facebook',
  'fb': 'facebook',
  
  // Google Sheets
  'googlesheets': 'googlesheets',
  'googlesheetsapi': 'googlesheets',
  'googlesheettriggeroauth2api': 'googlesheets',
  'googlesheetssoauth2api': 'googlesheets',
  'n8n-nodes-base.googlesheets': 'googlesheets',
  'n8n-nodes-base.googlesheetstrigger': 'googlesheets',
  'sheets': 'googlesheets',
  'gsheets': 'googlesheets',
  
  // Telegram
  'telegram': 'telegram',
  'telegramapi': 'telegram',
  'n8n-nodes-base.telegram': 'telegram',
  'n8n-nodes-base.telegramtrigger': 'telegram',
  'tg': 'telegram',
  
  // WhatsApp
  'whatsapp': 'whatsapp',
  'whatsappapi': 'whatsapp',
  'whatsapptriggerapi': 'whatsapp',
  'n8n-nodes-base.whatsapp': 'whatsapp',
  'n8n-nodes-base.whatsapptrigger': 'whatsapp',
  'wa': 'whatsapp',
  
  // Supabase
  'supabase': 'supabase',
  'supabaseapi': 'supabase',
  'n8n-nodes-base.supabase': 'supabase',
  'supa': 'supabase',
  
  // YouTube
  'youtube': 'youtube',
  'youtubeapi': 'youtube',
  'youtubeoauth2api': 'youtube',
  'n8n-nodes-base.youtube': 'youtube',
  'yt': 'youtube',
  
  // Notion
  'notion': 'notion',
  'notionapi': 'notion',
  'notionoauth2api': 'notion',
  'n8n-nodes-base.notion': 'notion',
  'n8n-nodes-base.notiontrigger': 'notion',
  
  // 🔥 Airtable
  'airtable': 'airtable',
  'airtableapi': 'airtable',
  'airtabletokenapi': 'airtable',
  'airtableoauth2api': 'airtable',
  'n8n-nodes-base.airtable': 'airtable',
  'n8n-nodes-base.airtabletrigger': 'airtable',
  
  // 🔥 Gmail
  'gmail': 'gmail',
  'gmailoauth2': 'gmail',
  'gmailapi': 'gmail',
  'n8n-nodes-base.gmail': 'gmail',
  'n8n-nodes-base.gmailtrigger': 'gmail',
  
  // 🔥 Shopify
  'shopify': 'shopify',
  'shopifyapi': 'shopify',
  'shopifyaccesstokenapi': 'shopify',
  'shopifyoauth2api': 'shopify',
  'n8n-nodes-base.shopify': 'shopify',
  'n8n-nodes-base.shopifytrigger': 'shopify',
  
  // 🔥 Kafka
  'kafka': 'kafka',
  'kafkaapi': 'kafka',
  'n8n-nodes-base.kafka': 'kafka',
  'n8n-nodes-base.kafkatrigger': 'kafka',
  
  // 🔥 Oracle
  'oracle': 'oracle',
  'oracledb': 'oracle',
  'oracledbapi': 'oracle',
  'oraclesql': 'oracle',
  'n8n-nodes-base.oraclesql': 'oracle',
};

// ============================================================================
// PUBLIC API
// ============================================================================

export function getTester(service: string): CredentialTester | undefined {
  const normalized = normalizeServiceName(service);
  return testersByService.get(normalized);
}

export function hasTester(service: string): boolean {
  const normalized = normalizeServiceName(service);
  return testersByService.has(normalized);
}

export async function testCredentials(
  service: string,
  credentialType: string,
  credentials: Record<string, any>
): Promise<TestResult> {
  const tester = getTester(service);
  
  if (!tester) {
    return {
      success: false,
      error: `No tester available for service: ${service}. Supported services: ${getAvailableServices().join(', ')}`,
    };
  }
  
  return tester.test(credentialType, credentials);
}

export function getAvailableServices(): string[] {
  return Array.from(testersByService.keys());
}

export function getAllTesters(): CredentialTester[] {
  return [...testers];
}

export function normalizeServiceName(service: string): string {
  const lower = service.toLowerCase().replace(/[^a-z0-9]/g, '');
  return serviceAliases[lower] || serviceAliases[service.toLowerCase()] || service.toLowerCase();
}

// ============================================================================
// EXPORTS
// ============================================================================

export { BaseTester, type CredentialTester, type TestResult } from './base';

export { discordTester } from './discord.tester';
export { githubTester } from './github.tester';
export { gitlabTester } from './gitlab.tester';
export { gitTester } from './git.tester';
export { googleCalendarTester } from './googleCalendar.tester';
export { dropboxTester } from './dropbox.tester';
export { facebookTester } from './facebook.tester';
export { googleSheetsTester } from './googleSheets.tester';
export { telegramTester } from './telegram.tester';
export { whatsappTester } from './whatsapp.tester';
export { supabaseTester } from './supabase.tester';
export { youtubeTester } from './youtube.tester';
export { notionTester } from './notion.tester';
export { airtableTester } from './airtable.tester';       // 🔥 NUEVO
export { gmailTester } from './gmail.tester';             // 🔥 NUEVO
export { shopifyTester } from './shopify.tester';         // 🔥 NUEVO
export { kafkaTester } from './kafka.tester';             // 🔥 NUEVO
export { oracleTester } from './oracle.tester';           // 🔥 NUEVO