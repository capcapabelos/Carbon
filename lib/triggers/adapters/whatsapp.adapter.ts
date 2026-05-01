// lib/triggers/adapters/whatsapp.adapter.ts
//
// Fase 28.5 — informational webhook registration adapter.
//
// WhatsApp Business Cloud webhooks are configured manually in Meta App
// Dashboard > WhatsApp > Configuration (NOT via Graph API). The adapter's
// `registerWebhook` therefore is informational — it validates the
// credential shape (esp. `appSecret` REQUIRED for signature verification),
// returns the registered URL + verify token guidance, and surfaces a
// detailed `meta.note` that the UI can render as next-steps.
//
// Webhook signature verification (CRITICAL — defense against spoofed
// payloads) lives en `lib/handshake/shared/whatsappWebhookGuard.ts:
// verifyMetaSignature`. The webhook receiver layer (out of this adapter's
// scope, en `app/api/webhook/[path]/route.ts` o equivalente) DEBE invocar
// `verifyMetaSignature(rawBody, req.headers['x-hub-signature-256'],
// credentials.appSecret)` BEFORE dispatching el payload al executor.
// Sin esto, cualquier endpoint público acepta inject de mensajes spoofed
// (spam, phishing, OT poisoning).
//
// Subscribed update fields (Fase 28.1 catalog, 10 sub-types):
//   · messages — incoming customer messages + delivery status sub-events
//     (sent/delivered/read/failed/deleted via `value.statuses[]`)
//   · message_template_status_update — Meta approval lifecycle events
//   · message_template_quality_update — quality rating changes per template
//   · template_category_update — category reassignments (UTILITY/MARKETING/etc.)
//   · phone_number_quality_update — sender reputation tier changes
//   · phone_number_name_update — display name changes (rare)
//   · account_review_update — Meta business review status
//   · account_update — WABA-level configuration changes
//   · business_capability_update — feature flag changes
//   · security — 2FA / login security events
//
// Verify token: Meta requires a verify_token (caller-supplied secret) en
// el GET challenge phase del webhook setup. The adapter generates one
// per-registration (UUID-shape) y lo retorna en `meta.verifyToken` —
// the user MUST configure it in Meta App Dashboard alongside the URL.

import type { TriggerAdapter } from '../types';
import { randomUUID } from 'crypto';

const WHATSAPP_DEFAULT_EVENTS: ReadonlyArray<string> = [
  'messages',
];

const WHATSAPP_ALL_EVENTS: ReadonlyArray<string> = [
  'messages',
  'message_template_status_update',
  'message_template_quality_update',
  'template_category_update',
  'phone_number_quality_update',
  'phone_number_name_update',
  'account_review_update',
  'account_update',
  'business_capability_update',
  'security',
];

export const whatsappTriggerAdapter: TriggerAdapter = {
  name: 'WhatsApp Business Cloud',
  mode: 'webhook',
  serviceType: 'whatsapp',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    // Validate credentials shape — accessToken + businessAccountId mandatory
    const accessToken = String(credentials.accessToken || credentials.token || '').trim();
    const wabaId = String(credentials.businessAccountId || credentials.wabaId || '').trim();

    if (!accessToken) {
      return { success: false, error: 'WhatsApp accessToken credential is required' };
    }
    if (!wabaId) {
      return { success: false, error: 'WhatsApp businessAccountId credential is required' };
    }

    // appSecret is REQUIRED for signature verification — surface as warning
    // (NOT an error since user might intentionally skip verification in dev).
    const appSecret = String(credentials.appSecret || '').trim();
    const signatureWarning = appSecret
      ? null
      : 'CRITICAL: appSecret credential is empty. Webhook signature verification will be SKIPPED — ' +
        'anyone with the webhook URL can inject spoofed messages. Configure appSecret before going to production.';

    // Validate + dedupe + sanitize subscribed events
    const requestedEvents = Array.isArray(nodeParams.events) ? nodeParams.events
      : Array.isArray(nodeParams.updates) ? nodeParams.updates
      : WHATSAPP_DEFAULT_EVENTS;
    const validEvents = (requestedEvents as unknown[])
      .map((e) => String(e ?? ''))
      .filter((e) => WHATSAPP_ALL_EVENTS.includes(e as any));

    // Generate per-registration verify token — user copies into Meta dashboard
    const verifyToken = `wa-verify-${randomUUID()}`;

    return {
      success: true,
      externalWebhookId: `whatsapp_${wabaId}_${Date.now()}`,
      registeredUrl: webhookUrl,
      meta: {
        note:
          'WhatsApp webhooks are configured manually in Meta App Dashboard ' +
          '(NOT via Graph API). To activate this trigger:\n' +
          '  1. Go to Meta App Dashboard > WhatsApp > Configuration > Webhook\n' +
          `  2. Set Callback URL to: ${webhookUrl}\n` +
          `  3. Set Verify Token to: ${verifyToken}\n` +
          '  4. Click "Verify and Save" — Meta will GET the URL with the token to confirm reachability\n' +
          `  5. Subscribe to the desired update fields: ${validEvents.length > 0 ? validEvents.join(', ') : '(none — defaulting to "messages")'}\n` +
          '  6. (CRITICAL) Configure App Secret in this credential — required for signature verification',
        events:        validEvents.length > 0 ? validEvents : [...WHATSAPP_DEFAULT_EVENTS],
        verifyToken,
        wabaId,
        signatureWarning,
        signatureScheme: 'X-Hub-Signature-256 (HMAC-SHA256 over raw body with appSecret)',
      },
    };
  },

  async unregisterWebhook() {
    // No API call needed — webhook config lives in Meta App Dashboard,
    // user must remove it manually there. Adapter returns success so the
    // trigger lifecycle (DELETE handshake → DELETE trigger) doesn't error.
    return {
      success: true,
    };
  },
};
