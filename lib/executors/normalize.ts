// lib/executors/normalize.ts
// ============================================================================
// Lightweight node type normalization — SAFE FOR CLIENT-SIDE IMPORTS
//
// This module contains ONLY the normalization logic with ZERO executor imports.
// Use this instead of importing from registry.ts in any client-side code
// (React components, hooks, etc.) to avoid pulling Node.js-only dependencies
// (ioredis, mssql, pg, kafkajs, etc.) into the browser bundle.
//
// The registry.ts re-exports this function for server-side convenience,
// but client code should always import from here directly.
// ============================================================================

import { CREDENTIAL_MAP } from './utils/credential-map';

/**
 * Normalize any node type name to a registry key.
 *
 * Handles:
 *   'n8n-nodes-base.discord'         → 'discord'
 *   'n8n-nodes-base.googleCalendar'  → 'googlecalendar'
 *   '@n8n/n8n-nodes-langchain.agent' → 'agent'
 *   'Discord'                         → 'discord'
 *   'microsoftOneDrive'               → 'microsoftonedrive'
 *   'discordTrigger'                  → 'discord' (fallback)
 */
export function normalizeNodeType(rawName: string): string {
  if (!rawName) return '';

  // Strip package prefixes: 'n8n-nodes-base.xxx' or '@n8n/xxx.yyy'
  let name = rawName;
  if (name.includes('.')) {
    const parts = name.split('.');
    name = parts[parts.length - 1];
  }

  const lower = name.toLowerCase();

  // If exact match exists in credential map, it's a known executor
  if (CREDENTIAL_MAP[lower]) return lower;

  // Fallback: try without 'trigger' suffix
  const withoutTrigger = lower.replace(/trigger$/i, '');
  if (CREDENTIAL_MAP[withoutTrigger]) return withoutTrigger;

  return lower;
}

/**
 * Resolve the canonical serviceType for any node name.
 * Combines normalizeNodeType + resolveCredentialMapping in one call.
 *
 * This is the recommended single function for client-side code
 * that needs to resolve a node name to a credential serviceType.
 *
 * @example
 *   resolveServiceType('n8n-nodes-base.microsoftOutlook') → 'outlook'
 *   resolveServiceType('discord')                          → 'discord'
 *   resolveServiceType('oracleSql')                        → 'oracle'
 */
export function resolveServiceType(rawName: string): string {
  if (!rawName) return '';
  const normalized = normalizeNodeType(rawName);
  const mapping = CREDENTIAL_MAP[normalized];
  return mapping?.serviceType || normalized;
}
