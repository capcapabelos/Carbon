// lib/triggers/adapters/zendesk.adapter.ts
// ============================================================================
// Zendesk Trigger Adapter — 2-step: Target + Trigger registration
// Docs: https://developer.zendesk.com/api-reference/ticketing/targets/targets/
//       https://developer.zendesk.com/api-reference/ticketing/business-rules/triggers/
// ============================================================================

import type { TriggerAdapter } from '../types';

/**
 * Build Zendesk auth header — supports both API Token and OAuth2.
 * API Token: Basic base64(email/token:apiToken)
 * OAuth2:    Bearer accessToken
 */
function buildAuthHeader(credentials: Record<string, any>): string {
  if (credentials.accessToken) {
    return `Bearer ${credentials.accessToken}`;
  }
  const email    = credentials.email || '';
  const apiToken = credentials.apiToken || credentials.apiKey || '';
  return `Basic ${Buffer.from(`${email}/token:${apiToken}`).toString('base64')}`;
}

function getBaseUrl(credentials: Record<string, any>): string {
  const subdomain = credentials.subdomain || '';
  return `https://${subdomain}.zendesk.com`;
}

export const zendeskTriggerAdapter: TriggerAdapter = {
  name: 'Zendesk',
  mode: 'webhook',
  serviceType: 'zendesk',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const subdomain = credentials.subdomain || '';
    if (!subdomain) return { success: false, error: 'Zendesk subdomain is required' };

    const baseUrl = getBaseUrl(credentials);
    const auth    = buildAuthHeader(credentials);
    const headers = {
      'Authorization': auth,
      'Content-Type': 'application/json',
    };

    // Step 1: Create HTTP Target
    const targetRes = await fetch(`${baseUrl}/api/v2/targets.json`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        target: {
          type: 'http_target',
          title: `ChamaAI Workflow - ${nodeParams.workflowName || 'Trigger'}`,
          target_url: webhookUrl,
          method: 'post',
          content_type: 'application/json',
        },
      }),
    });

    if (!targetRes.ok) {
      const err = await targetRes.text();
      return { success: false, error: `Zendesk target creation error ${targetRes.status}: ${err}` };
    }

    const targetData = await targetRes.json();
    const targetId = targetData.target?.id;

    if (!targetId) {
      return { success: false, error: 'Zendesk target created but no ID returned' };
    }

    // Step 2: Create Trigger that sends to the HTTP Target
    const triggerConditions = nodeParams.conditions || {
      all: [{ field: 'update_type', value: 'Create' }],
    };

    const triggerRes = await fetch(`${baseUrl}/api/v2/triggers.json`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        trigger: {
          title: `ChamaAI - ${nodeParams.workflowName || 'Workflow Trigger'}`,
          active: true,
          conditions: triggerConditions,
          actions: [
            {
              field: 'notification_target',
              value: [
                String(targetId),
                // JSON body template for the webhook payload
                '{"ticket_id":"{{ticket.id}}","ticket_title":"{{ticket.title}}","requester_email":"{{ticket.requester.email}}","status":"{{ticket.status}}","priority":"{{ticket.priority}}"}',
              ],
            },
          ],
        },
      }),
    });

    if (!triggerRes.ok) {
      // Cleanup target on trigger creation failure
      await fetch(`${baseUrl}/api/v2/targets/${targetId}.json`, {
        method: 'DELETE',
        headers: { 'Authorization': auth },
      });
      const err = await triggerRes.text();
      return { success: false, error: `Zendesk trigger creation error ${triggerRes.status}: ${err}` };
    }

    const triggerData = await triggerRes.json();
    const triggerId = triggerData.trigger?.id;

    return {
      success: true,
      externalWebhookId: String(targetId),
      registeredUrl: webhookUrl,
      meta: {
        targetId: String(targetId),
        triggerId: String(triggerId),
        subdomain,
      },
    };
  },

  async unregisterWebhook({ credentials, meta }) {
    const subdomain = meta?.subdomain || credentials.subdomain || '';
    if (!subdomain) return { success: true };

    const baseUrl = getBaseUrl({ subdomain });
    const auth    = buildAuthHeader(credentials);
    const headers = { 'Authorization': auth };

    // Step 1: Delete the Zendesk Trigger
    if (meta?.triggerId) {
      await fetch(`${baseUrl}/api/v2/triggers/${meta.triggerId}.json`, {
        method: 'DELETE',
        headers,
      });
    }

    // Step 2: Delete the HTTP Target
    if (meta?.targetId) {
      await fetch(`${baseUrl}/api/v2/targets/${meta.targetId}.json`, {
        method: 'DELETE',
        headers,
      });
    }

    return { success: true };
  },
};
