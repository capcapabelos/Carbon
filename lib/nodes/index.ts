// lib/nodes/index.ts
// Sistema de definición y registro de nodos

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

// 🔥 Airtable
export { airtableNode, airtableTriggerNode } from './airtable';

// 🔥 Gmail
export { gmailNode, gmailTriggerNode } from './gmail';

// 🔥 Shopify
export { shopifyNode, shopifyTriggerNode } from './shopify';

// 🔥 Kafka
export { kafkaNode, kafkaTriggerNode } from './kafka';

// 🔥 Oracle
export { oracleSqlNode } from './oracle';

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

/**
 * Array con todos los nodos de aplicaciones reales
 */
export const appNodes: INodeTypeDescription[] = [
  // Communication
  discordNode,
  telegramNode,
  telegramTriggerNode,
  whatsappNode,
  whatsappTriggerNode,
  gmailNode,              // 🔥 NUEVO
  gmailTriggerNode,       // 🔥 NUEVO
  
  // Development
  gitNode,
  githubNode,
  gitlabNode,
  kafkaNode,              // 🔥 NUEVO
  kafkaTriggerNode,       // 🔥 NUEVO
  
  // Productivity
  googleCalendarNode,
  notionNode,
  notionTriggerNode,
  
  // Data & Storage
  dropboxNode,
  googleSheetsNode,
  googleSheetsTriggerNode,
  supabaseNode,
  airtableNode,           // 🔥 NUEVO
  airtableTriggerNode,    // 🔥 NUEVO
  oracleSqlNode,          // 🔥 NUEVO
  
  // Marketing & Content
  facebookGraphApiNode,
  facebookTriggerNode,
  youtubeNode,
  
  // Sales
  shopifyNode,            // 🔥 NUEVO
  shopifyTriggerNode,     // 🔥 NUEVO
  
  // Core / Flow
  workflowTriggerNode,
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