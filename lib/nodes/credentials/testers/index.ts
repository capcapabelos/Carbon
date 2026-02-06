// lib/nodes/credentials/testers/index.ts
// Registry central de testers de credenciales
// 🔥 v15.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma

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
import { airtableTester } from './airtable.tester';
import { gmailTester } from './gmail.tester';
import { shopifyTester } from './shopify.tester';
import { kafkaTester } from './kafka.tester';
import { oracleTester } from './oracle.tester';
import { redisTester } from './redis.tester';
import { slackTester } from './slack.tester';
import { postgresTester } from './postgres.tester';
import { jiraTester } from './jira.tester';
import { linearTester } from './linear.tester';
import { mailchimpTester } from './mailchimp.tester';
import { wooCommerceTester } from './woocommerce.tester';
import { googleBigQueryTester } from './googlebigquery.tester';
import { npmTester } from './npm.tester';
// Code testers v11
import { codeTester } from './code.tester';
import { langchainCodeTester } from './langchainCode.tester';
// Microsoft testers v12
import { azureTester } from './azure.tester';
import { dynamicsTester } from './dynamics.tester';
import { entraTester } from './entra.tester';
import { excelTester } from './excel.tester';
import { graphSecurityTester } from './graphSecurity.tester';
import { onedriveTester } from './onedrive.tester';
import { outlookTester } from './outlook.tester';
// Microsoft testers v13
import { microsoftSharePointTester } from './microsoftSharePoint.tester';
import { microsoftSqlTester } from './microsoftSql.tester';
import { microsoftTeamsTester } from './microsoftTeams.tester';
import { microsoftToDoTester } from './microsoftToDo.tester';
// n8n tester v13
import { n8nTester } from './n8n.tester';
// MySQL & AWS testers v14
import { mysqlTester } from './mysql.tester';
import { awsTester } from './aws.tester';
// 🆕 Box, Cloudflare, HubSpot, Salesforce, QuickBooks, Figma testers v15
import { boxTester } from './box.tester';
import { cloudflareTester } from './cloudflare.tester';
import { hubspotTester } from './hubspot.tester';
import { salesforceTester } from './salesforce.tester';
import { quickbooksTester } from './quickbooks.tester';
import { figmaTester } from './figma.tester';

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
  airtableTester,
  gmailTester,
  shopifyTester,
  kafkaTester,
  oracleTester,
  redisTester,
  slackTester,
  postgresTester,
  jiraTester,
  linearTester,
  mailchimpTester,
  wooCommerceTester,
  googleBigQueryTester,
  npmTester,
  // Code testers v11
  codeTester,
  langchainCodeTester,
  // Microsoft testers v12
  azureTester,
  dynamicsTester,
  entraTester,
  excelTester,
  graphSecurityTester,
  onedriveTester,
  outlookTester,
  // Microsoft testers v13
  microsoftSharePointTester,
  microsoftSqlTester,
  microsoftTeamsTester,
  microsoftToDoTester,
  // n8n tester v13
  n8nTester,
  // MySQL & AWS testers v14
  mysqlTester,
  awsTester,
  // 🆕 Box, Cloudflare, HubSpot, Salesforce, QuickBooks, Figma testers v15
  boxTester,
  cloudflareTester,
  hubspotTester,
  salesforceTester,
  quickbooksTester,
  figmaTester,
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
  
  // Airtable
  'airtable': 'airtable',
  'airtableapi': 'airtable',
  'airtabletokenapi': 'airtable',
  'airtableoauth2api': 'airtable',
  'n8n-nodes-base.airtable': 'airtable',
  'n8n-nodes-base.airtabletrigger': 'airtable',
  
  // Gmail
  'gmail': 'gmail',
  'gmailoauth2': 'gmail',
  'gmailapi': 'gmail',
  'n8n-nodes-base.gmail': 'gmail',
  'n8n-nodes-base.gmailtrigger': 'gmail',
  
  // Shopify
  'shopify': 'shopify',
  'shopifyapi': 'shopify',
  'shopifyaccesstokenapi': 'shopify',
  'shopifyoauth2api': 'shopify',
  'n8n-nodes-base.shopify': 'shopify',
  'n8n-nodes-base.shopifytrigger': 'shopify',
  
  // Kafka
  'kafka': 'kafka',
  'kafkaapi': 'kafka',
  'n8n-nodes-base.kafka': 'kafka',
  'n8n-nodes-base.kafkatrigger': 'kafka',
  
  // Oracle
  'oracle': 'oracle',
  'oracledb': 'oracle',
  'oracledbapi': 'oracle',
  'oraclesql': 'oracle',
  'n8n-nodes-base.oraclesql': 'oracle',
  
  // Redis
  'redis': 'redis',
  'redisapi': 'redis',
  'n8n-nodes-base.redis': 'redis',
  'n8n-nodes-base.redistrigger': 'redis',
  
  // Slack
  'slack': 'slack',
  'slackapi': 'slack',
  'slackoauth2api': 'slack',
  'n8n-nodes-base.slack': 'slack',
  'n8n-nodes-base.slacktrigger': 'slack',
  
  // Postgres
  'postgres': 'postgres',
  'postgresql': 'postgres',
  'postgresapi': 'postgres',
  'n8n-nodes-base.postgres': 'postgres',
  'n8n-nodes-base.postgrestrigger': 'postgres',
  'pg': 'postgres',
  
  // Jira
  'jira': 'jira',
  'jirasoftwarecloudapi': 'jira',
  'jirasoftwareserverapi': 'jira',
  'jirasoftwareserverpatapi': 'jira',
  'n8n-nodes-base.jira': 'jira',
  'n8n-nodes-base.jiratrigger': 'jira',
  'atlassian': 'jira',
  
  // Linear
  'linear': 'linear',
  'linearapi': 'linear',
  'linearoauth2api': 'linear',
  'n8n-nodes-base.linear': 'linear',
  'n8n-nodes-base.lineartrigger': 'linear',
  
  // Mailchimp
  'mailchimp': 'mailchimp',
  'mailchimpapi': 'mailchimp',
  'mailchimpoauth2api': 'mailchimp',
  'n8n-nodes-base.mailchimp': 'mailchimp',
  'n8n-nodes-base.mailchimptrigger': 'mailchimp',
  'mc': 'mailchimp',
  
  // WooCommerce
  'woocommerce': 'woocommerce',
  'woocommerceapi': 'woocommerce',
  'n8n-nodes-base.woocommerce': 'woocommerce',
  'n8n-nodes-base.woocommercetrigger': 'woocommerce',
  'woo': 'woocommerce',
  
  // Google BigQuery
  'googlebigquery': 'googlebigquery',
  'googlebigqueryoauth2api': 'googlebigquery',
  'n8n-nodes-base.googlebigquery': 'googlebigquery',
  'bigquery': 'googlebigquery',
  'bq': 'googlebigquery',
  
  // NPM
  'npm': 'npm',
  'npmapi': 'npm',
  'n8n-nodes-base.npm': 'npm',
  'npmregistry': 'npm',
  
  // Code (no credentials, environment test)
  'code': 'code',
  'n8n-nodes-base.code': 'code',
  'javascript': 'code',
  'js': 'code',
  'python': 'code',
  'pythonnative': 'code',
  'customcode': 'code',
  'script': 'code',
  
  // LangChain Code (no credentials, environment test)
  'langchaincode': 'langchaincode',
  'langchain': 'langchaincode',
  'n8n-nodes-langchain.code': 'langchaincode',
  'aicode': 'langchaincode',
  'lccode': 'langchaincode',
  
  // Microsoft Azure
  'azure': 'azure',
  'azurestorage': 'azure',
  'microsoftazure': 'azure',
  'microsoftazurecosmosdbsharedkeyapi': 'azure',
  'microsoftazuremonitoroauth2api': 'azure',
  'cosmosdb': 'azure',
  'azurecosmosdb': 'azure',
  'azuremonitor': 'azure',
  'n8n-nodes-base.microsoftazure': 'azure',
  
  // Microsoft Dynamics CRM
  'dynamics': 'dynamics',
  'microsoftdynamics': 'dynamics',
  'microsoftdynamicsoauth2api': 'dynamics',
  'dynamics365': 'dynamics',
  'dynamicscrm': 'dynamics',
  'd365': 'dynamics',
  'n8n-nodes-base.microsoftdynamics': 'dynamics',
  'n8n-nodes-base.microsoftdynamicscrm': 'dynamics',
  
  // Microsoft Entra ID (Azure AD)
  'entra': 'entra',
  'microsoftentra': 'entra',
  'microsoftentraoauth2api': 'entra',
  'azuread': 'entra',
  'azureactivedirectory': 'entra',
  'entraid': 'entra',
  'n8n-nodes-base.microsoftentra': 'entra',
  
  // Microsoft Excel 365
  'excel': 'excel',
  'microsoftexcel': 'excel',
  'microsoftexceloauth2api': 'excel',
  'excel365': 'excel',
  'excelonline': 'excel',
  'n8n-nodes-base.microsoftexcel': 'excel',
  
  // Microsoft Graph Security
  'graphsecurity': 'graphsecurity',
  'microsoftgraphsecurity': 'graphsecurity',
  'microsoftgraphsecurityoauth2api': 'graphsecurity',
  'msgraphsecurity': 'graphsecurity',
  'securitygraph': 'graphsecurity',
  'n8n-nodes-base.microsoftgraphsecurity': 'graphsecurity',
  
  // Microsoft OneDrive
  'onedrive': 'onedrive',
  'microsoftonedrive': 'onedrive',
  'microsoftonedriveoauth2api': 'onedrive',
  'onedriveforbusiness': 'onedrive',
  'n8n-nodes-base.microsoftonedrive': 'onedrive',
  'n8n-nodes-base.microsoftonedrivetrigger': 'onedrive',
  
  // Microsoft Outlook
  'outlook': 'outlook',
  'microsoftoutlook': 'outlook',
  'microsoftoutlookoauth2api': 'outlook',
  'outlook365': 'outlook',
  'office365mail': 'outlook',
  'o365mail': 'outlook',
  'n8n-nodes-base.microsoftoutlook': 'outlook',
  'n8n-nodes-base.microsoftoutlooktrigger': 'outlook',
  
  // Microsoft SharePoint
  'microsoftsharepoint': 'microsoftsharepoint',
  'sharepoint': 'microsoftsharepoint',
  'microsoftsharepointoauth2api': 'microsoftsharepoint',
  'sharepointonline': 'microsoftsharepoint',
  'spo': 'microsoftsharepoint',
  'n8n-nodes-base.microsoftsharepoint': 'microsoftsharepoint',
  
  // Microsoft SQL
  'microsoftsql': 'microsoftsql',
  'mssql': 'microsoftsql',
  'sqlserver': 'microsoftsql',
  'microsoftsqlserver': 'microsoftsql',
  'n8n-nodes-base.microsoftsql': 'microsoftsql',
  
  // Microsoft Teams
  'microsoftteams': 'microsoftteams',
  'teams': 'microsoftteams',
  'microsoftteamsoauth2api': 'microsoftteams',
  'msteams': 'microsoftteams',
  'n8n-nodes-base.microsoftteams': 'microsoftteams',
  'n8n-nodes-base.microsoftteamstrigger': 'microsoftteams',
  
  // Microsoft To Do
  'microsofttodo': 'microsofttodo',
  'todo': 'microsofttodo',
  'microsofttodooauth2api': 'microsofttodo',
  'mstodo': 'microsofttodo',
  'n8n-nodes-base.microsofttodo': 'microsofttodo',
  
  // n8n
  'n8n': 'n8n',
  'n8napi': 'n8n',
  'n8n-nodes-base.n8n': 'n8n',
  
  // MySQL
  'mysql': 'mysql',
  'mysqlapi': 'mysql',
  'mysqlcredentials': 'mysql',
  'n8n-nodes-base.mysql': 'mysql',
  'mariadb': 'mysql', // Compatible
  
  // AWS
  'aws': 'aws',
  'awsapi': 'aws',
  'awsiam': 'aws',
  'awsassumerole': 'aws',
  'amazonwebservices': 'aws',
  // DynamoDB
  'dynamodb': 'aws',
  'awsdynamodb': 'aws',
  'n8n-nodes-base.awsdynamodb': 'aws',
  // S3
  's3': 'aws',
  'awss3': 'aws',
  'n8n-nodes-base.awss3': 'aws',
  // Lambda
  'lambda': 'aws',
  'awslambda': 'aws',
  'n8n-nodes-base.awslambda': 'aws',
  // SQS
  'sqs': 'aws',
  'awssqs': 'aws',
  'n8n-nodes-base.awssqs': 'aws',
  // SNS
  'sns': 'aws',
  'awssns': 'aws',
  'n8n-nodes-base.awssns': 'aws',
  // SES
  'ses': 'aws',
  'awsses': 'aws',
  'n8n-nodes-base.awsses': 'aws',
  // Rekognition
  'rekognition': 'aws',
  'awsrekognition': 'aws',
  'n8n-nodes-base.awsrekognition': 'aws',
  // Textract
  'textract': 'aws',
  'awstextract': 'aws',
  'n8n-nodes-base.awstextract': 'aws',
  // Transcribe
  'transcribe': 'aws',
  'awstranscribe': 'aws',
  'n8n-nodes-base.awstranscribe': 'aws',
  // Comprehend
  'comprehend': 'aws',
  'awscomprehend': 'aws',
  'n8n-nodes-base.awscomprehend': 'aws',
  
  // 🆕 Box
  'box': 'box',
  'boxapi': 'box',
  'boxoauth2api': 'box',
  'n8n-nodes-base.box': 'box',
  'n8n-nodes-base.boxtrigger': 'box',
  
  // 🆕 Cloudflare
  'cloudflare': 'cloudflare',
  'cloudflareapi': 'cloudflare',
  'cloudflareapikey': 'cloudflare',
  'cloudflareapitoken': 'cloudflare',
  'cloudflareapikeyapi': 'cloudflare',
  'n8n-nodes-base.cloudflare': 'cloudflare',
  'cf': 'cloudflare',
  
  // 🆕 HubSpot
  'hubspot': 'hubspot',
  'hubspotapi': 'hubspot',
  'hubspotapptoken': 'hubspot',
  'hubspotoauth2api': 'hubspot',
  'hubspotdeveloperapi': 'hubspot',
  'n8n-nodes-base.hubspot': 'hubspot',
  'n8n-nodes-base.hubspottrigger': 'hubspot',
  'hs': 'hubspot',
  
  // 🆕 Salesforce
  'salesforce': 'salesforce',
  'salesforceapi': 'salesforce',
  'salesforceoauth2api': 'salesforce',
  'salesforcejwtapi': 'salesforce',
  'n8n-nodes-base.salesforce': 'salesforce',
  'sfdc': 'salesforce',
  'sf': 'salesforce',
  
  // 🆕 QuickBooks
  'quickbooks': 'quickbooks',
  'quickbooksapi': 'quickbooks',
  'quickbooksoauth2api': 'quickbooks',
  'quickbooksonline': 'quickbooks',
  'n8n-nodes-base.quickbooks': 'quickbooks',
  'qbo': 'quickbooks',
  'qb': 'quickbooks',
  'intuit': 'quickbooks',
  
  // 🆕 Figma
  'figma': 'figma',
  'figmaapi': 'figma',
  'figmaoauth2api': 'figma',
  'n8n-nodes-base.figma': 'figma',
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
export { airtableTester } from './airtable.tester';
export { gmailTester } from './gmail.tester';
export { shopifyTester } from './shopify.tester';
export { kafkaTester } from './kafka.tester';
export { oracleTester } from './oracle.tester';
export { redisTester } from './redis.tester';
export { slackTester } from './slack.tester';
export { postgresTester } from './postgres.tester';
export { jiraTester } from './jira.tester';
export { linearTester } from './linear.tester';
export { mailchimpTester } from './mailchimp.tester';
export { wooCommerceTester } from './woocommerce.tester';
export { googleBigQueryTester } from './googlebigquery.tester';
export { npmTester } from './npm.tester';
// Code testers v11
export { codeTester } from './code.tester';
export { langchainCodeTester } from './langchainCode.tester';
// Microsoft testers v12
export { azureTester } from './azure.tester';
export { dynamicsTester } from './dynamics.tester';
export { entraTester } from './entra.tester';
export { excelTester } from './excel.tester';
export { graphSecurityTester } from './graphSecurity.tester';
export { onedriveTester } from './onedrive.tester';
export { outlookTester } from './outlook.tester';
// Microsoft testers v13
export { microsoftSharePointTester } from './microsoftSharePoint.tester';
export { microsoftSqlTester } from './microsoftSql.tester';
export { microsoftTeamsTester } from './microsoftTeams.tester';
export { microsoftToDoTester } from './microsoftToDo.tester';
// n8n tester v13
export { n8nTester } from './n8n.tester';
// MySQL & AWS testers v14
export { mysqlTester } from './mysql.tester';
export { awsTester } from './aws.tester';
// 🆕 Box, Cloudflare, HubSpot, Salesforce, QuickBooks, Figma testers v15
export { boxTester } from './box.tester';
export { cloudflareTester } from './cloudflare.tester';
export { hubspotTester } from './hubspot.tester';
export { salesforceTester } from './salesforce.tester';
export { quickbooksTester } from './quickbooks.tester';
export { figmaTester } from './figma.tester';