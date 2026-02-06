// lib/nodes/index.ts
// Sistema de definición y registro de nodos
// 🔥 v15.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

// ============================================================================
// TYPES (re-export para compatibilidad)
// ============================================================================
export type {
  INodeTypeDescription,
  INodeProperties as INodeProperty,
  INodePropertyOptions as INodePropertyOption,
  INodePropertyTypeOptions,
  INodeCredentialDescription,
  INodeInputConfiguration,
  INodeOutputConfiguration,
  TriggerPanelDefinition as ITriggerPanelConfig,
  IDisplayOptions,
  NodePropertyTypes as NodePropertyType,
  NodeConnectionType as ConnectionType,
} from '@/lib/ai/tools/n8n/types';

// ============================================================================
// TYPE GUARDS (re-export)
// ============================================================================
export {
  isTriggerNode,
  isExpressionString,
  getCurrentNodeVersion,
} from '@/lib/ai/tools/n8n/types';

// ============================================================================
// REGISTRY (re-export)
// ============================================================================
export { NodeRegistry, NodeRegistry as NodeDefinitionRegistry } from '@/lib/ai/tools/n8n/registry';

// ============================================================================
// APP NODES - NODOS REALES DE APLICACIONES
// ============================================================================

// Discord
export { discordNode } from './discord';

// Git
export { gitNode } from './git/Git.node';

// GitHub
export { githubNode } from './github/Github.node';

// GitLab
export { gitlabNode } from './gitlab/Gitlab.node';

// Google Calendar
export { googleCalendarNode } from './googleCalendar/GoogleCalendar.node';

// Dropbox
export { dropboxNode } from './dropbox/Dropbox.node';

// Facebook
export { facebookGraphApiNode, facebookTriggerNode } from './facebook';

// Google Sheets
export { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';

// Telegram
export { telegramNode, telegramTriggerNode } from './telegram';

// WhatsApp
export { whatsappNode, whatsappTriggerNode } from './whatsapp';

// Supabase
export { supabaseNode } from './supabase';

// YouTube
export { youtubeNode } from './youtube';

// Notion
export { notionNode, notionTriggerNode } from './notion';

// Workflow Trigger
export { workflowTriggerNode } from './workflowTrigger';

// Airtable
export { airtableNode, airtableTriggerNode } from './airtable';

// Gmail
export { gmailNode, gmailTriggerNode } from './gmail';

// Shopify
export { shopifyNode, shopifyTriggerNode } from './shopify';

// Kafka
export { kafkaNode, kafkaTriggerNode } from './kafka';

// Oracle
export { oracleSqlNode } from './oracle';

// Redis
export { redisNode, redisTriggerNode } from './redis';

// Slack
export { slackNode, slackTriggerNode } from './slack';

// Manual Trigger
export { manualTriggerNode } from './manualTrigger';

// Postgres
export { postgresNode, postgresTriggerNode } from './postgres';

// Jira
export { jiraNode, jiraTriggerNode } from './jira';

// Schedule Trigger
export { scheduleTriggerNode } from './scheduleTrigger';

// Linear
export { linearNode, linearTriggerNode } from './linear';

// Mailchimp
export { mailchimpNode, mailchimpTriggerNode } from './mailchimp';

// Cron
export { cronNode } from './cron';

// WooCommerce
export { wooCommerceNode, wooCommerceTriggerNode } from './woocommerce';

// Google BigQuery
export { googleBigQueryNode } from './googlebigquery';

// Webhook
export { webhookNode } from './webhook';

// Set (Edit Fields)
export { setNode } from './set';

// NPM
export { npmNode } from './npm';

// Function (legacy)
export { functionNode } from './function';

// Function Item (legacy)
export { functionItemNode } from './functionItem';

// n8n
export { n8nNode } from './n8n';

// Microsoft Azure
export { azureStorageNode } from './azure';

// Microsoft Dynamics CRM
export { microsoftDynamicsCrmNode } from './dynamics';

// Microsoft Entra ID (Azure AD)
export { microsoftEntraNode } from './entra';

// Microsoft Excel 365
export { microsoftExcelNode } from './excel';

// Microsoft Graph Security
export { microsoftGraphSecurityNode } from './graphSecurity';

// Microsoft OneDrive
export { microsoftOneDriveNode, microsoftOneDriveTriggerNode } from './onedrive';

// Microsoft Outlook
export { microsoftOutlookNode, microsoftOutlookTriggerNode } from './outlook';

// Microsoft SharePoint
export { microsoftSharePointNode } from './microsoft-sharepoint';

// Microsoft SQL
export { microsoftSqlNode } from './microsoft-sql';

// Microsoft Teams
export { microsoftTeamsNode, microsoftTeamsTriggerNode } from './microsoft-teams';

// Microsoft To Do
export { microsoftToDoNode } from './microsoft-todo';

// 🆕 Code (JavaScript/Python)
export { codeNode } from './code';

// 🆕 LangChain Code
export { langChainCodeNode } from './langchain-code';

// 🆕 MySQL
export { mySqlNode } from './mysql';

// 🆕 AWS DynamoDB
export { awsDynamoDbNode } from './dynamodb';

// 🆕 Box
export { boxNode, boxTriggerNode } from './box';

// 🆕 Cloudflare
export { cloudflareNode } from './cloudflare';

// 🆕 HubSpot
export { hubspotNode, hubspotTriggerNode } from './hubspot';

// 🆕 Salesforce
export { salesforceNode, salesforceTriggerNode } from './salesforce';

// 🆕 QuickBooks
export { quickBooksNode } from './quickbooks';

// 🆕 Figma
export { figmaTriggerNode } from './figma';

// ============================================================================
// CREDENTIALS
// ============================================================================
export * from './credentials';

// ============================================================================
// APP NODES ARRAY (para importar en NodeRegistry)
// ============================================================================

import { discordNode } from './discord';
import { gitNode } from './git/Git.node';
import { githubNode } from './github/Github.node';
import { gitlabNode } from './gitlab/Gitlab.node';
import { googleCalendarNode } from './googleCalendar/GoogleCalendar.node';
import { dropboxNode } from './dropbox/Dropbox.node';
import { facebookGraphApiNode, facebookTriggerNode } from './facebook';
import { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';
import { telegramNode, telegramTriggerNode } from './telegram';
import { whatsappNode, whatsappTriggerNode } from './whatsapp';
import { supabaseNode } from './supabase';
import { youtubeNode } from './youtube';
import { notionNode, notionTriggerNode } from './notion';
import { workflowTriggerNode } from './workflowTrigger';
import { airtableNode, airtableTriggerNode } from './airtable';
import { gmailNode, gmailTriggerNode } from './gmail';
import { shopifyNode, shopifyTriggerNode } from './shopify';
import { kafkaNode, kafkaTriggerNode } from './kafka';
import { oracleSqlNode } from './oracle';
import { redisNode, redisTriggerNode } from './redis';
import { slackNode, slackTriggerNode } from './slack';
import { manualTriggerNode } from './manualTrigger';
import { postgresNode, postgresTriggerNode } from './postgres';
import { jiraNode, jiraTriggerNode } from './jira';
import { scheduleTriggerNode } from './scheduleTrigger';
import { linearNode, linearTriggerNode } from './linear';
import { mailchimpNode, mailchimpTriggerNode } from './mailchimp';
import { cronNode } from './cron';
import { wooCommerceNode, wooCommerceTriggerNode } from './woocommerce';
import { googleBigQueryNode } from './googlebigquery';
import { webhookNode } from './webhook';
import { setNode } from './set';
import { npmNode } from './npm';
import { functionNode } from './function';
import { functionItemNode } from './functionItem';
import { n8nNode } from './n8n';
// Microsoft imports
import { azureStorageNode } from './azure';
import { microsoftDynamicsCrmNode } from './dynamics';
import { microsoftEntraNode } from './entra';
import { microsoftExcelNode } from './excel';
import { microsoftGraphSecurityNode } from './graphSecurity';
import { microsoftOneDriveNode, microsoftOneDriveTriggerNode } from './onedrive';
import { microsoftOutlookNode, microsoftOutlookTriggerNode } from './outlook';
import { microsoftSharePointNode } from './microsoft-sharepoint';
import { microsoftSqlNode } from './microsoft-sql';
import { microsoftTeamsNode, microsoftTeamsTriggerNode } from './microsoft-teams';
import { microsoftToDoNode } from './microsoft-todo';
// 🆕 Code nodes imports v13
import { codeNode } from './code';
import { langChainCodeNode } from './langchain-code';
// 🆕 MySQL & AWS DynamoDB imports v14
import { mySqlNode } from './mysql';
import { awsDynamoDbNode } from './dynamodb';
// 🆕 Box, Cloudflare, HubSpot, Salesforce, QuickBooks, Figma imports v15
import { boxNode, boxTriggerNode } from './box';
import { cloudflareNode } from './cloudflare';
import { hubspotNode, hubspotTriggerNode } from './hubspot';
import { salesforceNode, salesforceTriggerNode } from './salesforce';
import { quickBooksNode } from './quickbooks';
import { figmaTriggerNode } from './figma';

/**
 * Array con todos los nodos de aplicaciones reales
 * Total: 81 nodos (+9 Box, Cloudflare, HubSpot, Salesforce, QuickBooks, Figma v15)
 */
export const appNodes: INodeTypeDescription[] = [
  // Communication (12)
  discordNode,
  telegramNode,
  telegramTriggerNode,
  whatsappNode,
  whatsappTriggerNode,
  gmailNode,
  gmailTriggerNode,
  slackNode,
  slackTriggerNode,
  microsoftTeamsNode,
  microsoftTeamsTriggerNode,
  
  // Development (15) - 🆕 +2 Code nodes
  gitNode,
  githubNode,
  gitlabNode,
  kafkaNode,
  kafkaTriggerNode,
  postgresNode,
  postgresTriggerNode,
  jiraNode,
  jiraTriggerNode,
  npmNode,
  functionNode,
  functionItemNode,
  n8nNode,
  codeNode,
  langChainCodeNode,
  
  // Productivity (14) - 🆕 +1 Figma
  googleCalendarNode,
  notionNode,
  notionTriggerNode,
  linearNode,
  linearTriggerNode,
  microsoftExcelNode,
  microsoftOutlookNode,
  microsoftOutlookTriggerNode,
  microsoftEntraNode,
  microsoftDynamicsCrmNode,
  microsoftGraphSecurityNode,
  microsoftToDoNode,
  figmaTriggerNode,            // 🆕 NUEVO
  
  // Data & Storage (20) - 🆕 +2 Box, Cloudflare
  dropboxNode,
  googleSheetsNode,
  googleSheetsTriggerNode,
  supabaseNode,
  airtableNode,
  airtableTriggerNode,
  oracleSqlNode,
  redisNode,
  redisTriggerNode,
  googleBigQueryNode,
  azureStorageNode,
  microsoftOneDriveNode,
  microsoftOneDriveTriggerNode,
  microsoftSharePointNode,
  microsoftSqlNode,
  mySqlNode,
  awsDynamoDbNode,
  boxNode,                     // 🆕 NUEVO
  boxTriggerNode,              // 🆕 NUEVO
  cloudflareNode,              // 🆕 NUEVO
  
  // Marketing & Content (5)
  facebookGraphApiNode,
  facebookTriggerNode,
  youtubeNode,
  mailchimpNode,
  mailchimpTriggerNode,
  
  // Sales & CRM (10) - 🆕 +6 HubSpot, Salesforce, QuickBooks
  shopifyNode,
  shopifyTriggerNode,
  wooCommerceNode,
  wooCommerceTriggerNode,
  hubspotNode,                 // 🆕 NUEVO
  hubspotTriggerNode,          // 🆕 NUEVO
  salesforceNode,              // 🆕 NUEVO
  salesforceTriggerNode,       // 🆕 NUEVO
  quickBooksNode,              // 🆕 NUEVO
  
  // Core Nodes (6)
  workflowTriggerNode,
  manualTriggerNode,
  scheduleTriggerNode,
  cronNode,
  webhookNode,
  setNode,
];

/**
 * Mapa de nodos por nombre
 */
export const appNodesByName: Record<string, INodeTypeDescription> = Object.fromEntries(
  appNodes.map(node => [node.name, node])
);

/**
 * Lista de nombres de nodos de apps
 */
export const appNodeNames = appNodes.map(node => node.name);

/**
 * Verificar si un nodo es de una app real
 */
export function isAppNode(nodeName: string): boolean {
  return appNodeNames.includes(nodeName);
}

/**
 * Obtener un nodo de app por nombre
 */
export function getAppNode(nodeName: string): INodeTypeDescription | undefined {
  return appNodesByName[nodeName];
}

// ============================================================================
// ESTADÍSTICAS
// ============================================================================

export const appNodesStats = {
  total: appNodes.length,
  withCredentials: appNodes.filter(n => n.credentials && n.credentials.length > 0).length,
  byCategory: appNodes.reduce((acc, node) => {
    const category = node.codex?.categories?.[0] || 'other';
    acc[category] = (acc[category] || 0) + 1;
    return acc;
  }, {} as Record<string, number>),
};