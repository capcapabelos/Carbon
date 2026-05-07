// lib/triggers/registry.ts
// ============================================================================
// Trigger Adapter Registry — maps trigger node names to their adapters
// ============================================================================

import type { TriggerAdapter } from './types';

// Webhook adapters
import { githubTriggerAdapter } from './adapters/github.adapter';
// (removed v6.0: shopifyTriggerAdapter — Shopify no longer in stack)
import { telegramTriggerAdapter } from './adapters/telegram.adapter';
import { stripeTriggerAdapter } from './adapters/stripe.adapter';
import { linearTriggerAdapter } from './adapters/linear.adapter';

import { hubspotTriggerAdapter } from './adapters/hubspot.adapter';
import { jiraTriggerAdapter } from './adapters/jira.adapter';
import { mailchimpTriggerAdapter } from './adapters/mailchimp.adapter';
import { woocommerceTriggerAdapter } from './adapters/woocommerce.adapter';
import { whatsappTriggerAdapter } from './adapters/whatsapp.adapter';
import { teamsTriggerAdapter } from './adapters/teams.adapter';

// CRM Webhook adapters
import { activeCampaignTriggerAdapter } from './adapters/activecampaign.adapter';
import { affinityTriggerAdapter } from './adapters/affinity.adapter';
import { copperTriggerAdapter } from './adapters/copper.adapter';
import { zendeskTriggerAdapter } from './adapters/zendesk.adapter';

// Polling adapters
import { googleSheetsTriggerAdapter } from './adapters/googlesheets.adapter';
import { airtableTriggerAdapter } from './adapters/airtable.adapter';
import { salesforceTriggerAdapter } from './adapters/salesforce.adapter';
import { onedriveTriggerAdapter } from './adapters/onedrive.adapter';
import { outlookTriggerAdapter } from './adapters/outlook.adapter';
import { postgresTriggerAdapter } from './adapters/postgres.adapter';

// ============================================================================
// REGISTRY MAP
// ============================================================================

const adapterMap = new Map<string, TriggerAdapter>([
  // ═══════════════════════════════════════════════════════════════════════════
  // WEBHOOK-BASED TRIGGERS
  // ═══════════════════════════════════════════════════════════════════════════
  ['githubtrigger', githubTriggerAdapter],
  // (removed v6.0: shopifytrigger)
  ['telegramtrigger', telegramTriggerAdapter],
  ['stripetrigger', stripeTriggerAdapter],
  ['lineartrigger', linearTriggerAdapter],
  ['hubspottrigger', hubspotTriggerAdapter],
  ['jiratrigger', jiraTriggerAdapter],
  ['mailchimptrigger', mailchimpTriggerAdapter],
  ['woocommercetrigger', woocommerceTriggerAdapter],
  ['whatsapptrigger', whatsappTriggerAdapter],
  ['teamstrigger', teamsTriggerAdapter],
  ['microsoftteamstrigger', teamsTriggerAdapter],

  // ═══════════════════════════════════════════════════════════════════════════
  // CRM WEBHOOK TRIGGERS
  // ═══════════════════════════════════════════════════════════════════════════
  ['activecampaigntrigger', activeCampaignTriggerAdapter],
  ['affinitytrigger', affinityTriggerAdapter],
  ['coppertrigger', copperTriggerAdapter],
  ['zendesktrigger', zendeskTriggerAdapter],

  // ═══════════════════════════════════════════════════════════════════════════
  // POLLING-BASED TRIGGERS
  // ═══════════════════════════════════════════════════════════════════════════
  ['googlesheetstrigger', googleSheetsTriggerAdapter],
  ['airtabletrigger', airtableTriggerAdapter],
  ['salesforcetrigger', salesforceTriggerAdapter],
  ['onedrivetrigger', onedriveTriggerAdapter],
  ['outlooktrigger', outlookTriggerAdapter],
  ['postgrestrigger', postgresTriggerAdapter],
]);

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Normalize a trigger node name to a registry key
 */
function normalizeKey(nodeName: string): string {
  let key = nodeName;
  if (key.includes('.')) {
    key = key.split('.').pop()!;
  }
  return key.toLowerCase();
}

/**
 * Get a trigger adapter for a node name.
 * Returns undefined if no adapter registered.
 */
export function getTriggerAdapter(nodeName: string): TriggerAdapter | undefined {
  const key = normalizeKey(nodeName);
  return adapterMap.get(key);
}

/**
 * Check if a trigger adapter exists for a node
 */
export function hasTriggerAdapter(nodeName: string): boolean {
  return adapterMap.has(normalizeKey(nodeName));
}

/**
 * Determine the trigger type from a node name
 */
export function classifyTrigger(nodeName: string): 'schedule' | 'webhook' | 'polling' | 'manual' | 'generic-webhook' | 'unknown' {
  const key = normalizeKey(nodeName);

  if (key.includes('schedule') || key.includes('cron')) return 'schedule';
  if (key.includes('manual') || key === 'whenclic') return 'manual';
  if (key === 'webhook') return 'generic-webhook';

  const adapter = adapterMap.get(key);
  if (adapter) return adapter.mode;

  // Unknown trigger — check if the name suggests it's a third-party trigger
  if (key.includes('trigger')) return 'webhook'; // default assumption for service triggers

  return 'unknown';
}

/**
 * List all registered trigger adapters
 */
export function listTriggerAdapters(): string[] {
  return Array.from(new Set(
    Array.from(adapterMap.entries())
      .map(([_, adapter]) => adapter.name)
  ));
}

/**
 * Register a new adapter at runtime
 */
export function registerTriggerAdapter(key: string, adapter: TriggerAdapter): void {
  adapterMap.set(key.toLowerCase(), adapter);
}
