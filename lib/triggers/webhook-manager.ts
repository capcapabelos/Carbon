// lib/triggers/webhook-manager.ts
// ============================================================================
// Webhook Manager — orchestrates webhook registration/deregistration
// with external services using the adapter pattern
// ============================================================================

import { getTriggerAdapter } from './registry';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import type { ActivatedTriggerMeta, WebhookRegistrationResult } from './types';

/**
 * Get the base URL for webhook callbacks.
 * In production this is the Vercel/deployed URL.
 * In development it would need ngrok or similar.
 */
function getWebhookBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return 'http://localhost:3000';
}

// ============================================================================
// ACTIVATE WEBHOOK TRIGGER
// ============================================================================

export async function activateWebhookTrigger(
  workflowId: string,
  userId: string,
  workspaceId: string,
  triggerNode: any,
): Promise<{
  success: boolean;
  triggerMeta?: ActivatedTriggerMeta;
  error?: string;
}> {
  // workspaceId is accepted for symmetry with other trigger activators and
  // future workspace-aware credential / webhook routing. Currently the
  // webhook receiver dispatches by `path` and per-workflow lookup, so no
  // direct use here yet.
  void workspaceId;

  const nodeName = triggerNode.data?.nodeName || '';
  const adapter = getTriggerAdapter(nodeName);

  if (!adapter || !adapter.registerWebhook) {
    return {
      success: false,
      error: `No webhook adapter found for trigger: ${nodeName}`,
    };
  }

  // Get user credentials for this service
  const credentials = await getUserCredentials(userId, adapter.serviceType);
  if (!credentials) {
    return {
      success: false,
      error: `No credentials found for ${adapter.name}. Please configure your ${adapter.name} credentials first.`,
    };
  }

  // Build webhook URL — use the workflow's webhook path or generate one
  const nodeParams = triggerNode.data?.parameters || triggerNode.data?.params || {};
  const webhookPath = nodeParams.path || `trigger_${workflowId}_${Date.now()}`;
  const baseUrl = getWebhookBaseUrl();
  const webhookUrl = `${baseUrl}/api/webhook/${webhookPath}`;

  // Register with external service
  const result: WebhookRegistrationResult = await adapter.registerWebhook({
    webhookUrl,
    credentials,
    nodeParams,
  });

  if (!result.success) {
    return { success: false, error: result.error };
  }

  // Build activation metadata
  const triggerMeta: ActivatedTriggerMeta = {
    triggerType: 'webhook',
    serviceType: adapter.serviceType,
    adapterName: adapter.name,
    externalWebhookId: result.externalWebhookId,
    webhookPath,
    meta: {
      ...result.meta,
      // Store node params for deregistration context
      ...nodeParams,
    },
    activatedAt: new Date().toISOString(),
  };

  return { success: true, triggerMeta };
}

// ============================================================================
// DEACTIVATE WEBHOOK TRIGGER
// ============================================================================

export async function deactivateWebhookTrigger(
  userId: string,
  workspaceId: string,
  triggerMeta: ActivatedTriggerMeta,
): Promise<{ success: boolean; error?: string }> {
  void workspaceId; // reserved for future workspace-aware credential routing
  const adapter = getTriggerAdapter(triggerMeta.adapterName);

  if (!adapter || !adapter.unregisterWebhook) {
    // No adapter or no unregister method — just mark as deactivated
    return { success: true };
  }

  const credentials = await getUserCredentials(userId, adapter.serviceType);
  if (!credentials) {
    // Can't unregister without credentials, but still mark as deactivated locally
    return { success: true };
  }

  const result = await adapter.unregisterWebhook({
    externalWebhookId: triggerMeta.externalWebhookId || '',
    credentials,
    meta: triggerMeta.meta,
  });

  return result;
}
