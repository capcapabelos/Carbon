// lib/triggers/adapters/woocommerce.adapter.ts
//
// Fase 29.5 — programmatic webhook registration adapter (functional via API).
//
// WooCommerce supports per-store webhook registration via POST /wp-json/wc/v3/
// webhooks (vs WhatsApp manual Meta App Dashboard config). El adapter
// performs:
//
//   1. Validate `creds.url`/`consumerKey`/`consumerSecret` shape.
//   2. Validate `creds.webhookSecret` is non-empty (warn if absent —
//      signature verification will be impossible).
//   3. Validate `nodeParams.topic` against WC `WEBHOOK_TOPICS` schema (12
//      known topics — paridad Fase 29.1 catalog).
//   4. POST /webhooks con `secret` field cuando webhookSecret provided.
//      WC sets the per-webhook secret server-side from this value, then
//      signs deliveries con HMAC-SHA256 base64 (`X-WC-Webhook-Signature`
//      header sobre raw body).
//   5. Return `externalWebhookId` (WC webhook record id) + meta echo
//      (storeUrl, signatureScheme, signatureWarning, webhookSecret echo
//      for downstream receiver layer — never logged).
//
// Webhook signature verification (CRITICAL — defense against spoofed
// payloads) lives en webhook receiver layer downstream (out of this
// adapter's scope). Reusable shared module (`lib/handshake/shared/
// hmacSignatureGuard.ts` Fase 29.2 parametrized verifier) provides
// per-service thin wrapper `verifyWooCommerceSignature(rawBody,
// signatureHeader, webhookSecret)` con sha256+base64 scheme — distinto
// a Meta hex prefix `sha256=...`.
//
// Webhook topics (Fase 29.1 catalog, 12 known):
//   · customer.created/updated/deleted
//   · product.created/updated/deleted
//   · order.created/updated/deleted
//   · coupon.created/updated/deleted
//
// Default topic when nodeParams.topic absent: 'order.created' (most common
// e-commerce trigger).

import type { TriggerAdapter } from '../types';
import { WEBHOOK_TOPICS } from '@/lib/services/woocommerce/schema';

const DEFAULT_TOPIC = 'order.created';

export const woocommerceTriggerAdapter: TriggerAdapter = {
  name: 'WooCommerce',
  mode: 'webhook',
  serviceType: 'woocommerce',

  async registerWebhook({ webhookUrl, credentials, nodeParams }) {
    const storeUrl = String(credentials.url || '').trim().replace(/\/+$/, '');
    const consumerKey = String(credentials.consumerKey || '').trim();
    const consumerSecret = String(credentials.consumerSecret || '').trim();
    const webhookSecret = String(credentials.webhookSecret || '').trim();

    if (!storeUrl) {
      return { success: false, error: 'WooCommerce store URL credential is required' };
    }
    if (!consumerKey || !consumerSecret) {
      return { success: false, error: 'WooCommerce consumerKey and consumerSecret credentials are required' };
    }

    const requestedTopic = String(nodeParams.topic || DEFAULT_TOPIC).trim().toLowerCase();
    if (!(WEBHOOK_TOPICS as ReadonlyArray<string>).includes(requestedTopic)) {
      return {
        success: false,
        error: `Unknown WooCommerce webhook topic '${requestedTopic}'. ` +
               `Supported: ${WEBHOOK_TOPICS.join(', ')}.`,
      };
    }

    const signatureWarning = webhookSecret
      ? null
      : 'CRITICAL: webhookSecret credential is empty. WC will sign deliveries with a server-generated ' +
        'secret that we cannot recover — signature verification will be impossible. Configure ' +
        'webhookSecret BEFORE going to production.';

    let endpoint = `${storeUrl}/wp-json/wc/v3/webhooks`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (credentials.includeCredentialsInQuery) {
      endpoint += `?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
    } else {
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      headers['Authorization'] = `Basic ${basicAuth}`;
    }

    const body: Record<string, unknown> = {
      name: `StorelyAI ${requestedTopic}`,
      topic: requestedTopic,
      delivery_url: webhookUrl,
      status: 'active',
    };
    if (webhookSecret) {
      body.secret = webhookSecret;
    }

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    } catch (err: any) {
      return {
        success: false,
        error: `WooCommerce webhook registration failed (network): ${err?.message ?? 'unknown error'}`,
      };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        success: false,
        error: `WooCommerce API error ${res.status} on POST /webhooks: ${errText.slice(0, 500)}`,
      };
    }

    const data = await res.json().catch(() => ({}));
    if (!data?.id) {
      return {
        success: false,
        error: 'WooCommerce webhook registration response missing `id` field',
      };
    }

    return {
      success: true,
      externalWebhookId: String(data.id),
      registeredUrl: webhookUrl,
      meta: {
        storeUrl,
        topic: requestedTopic,
        signatureScheme: 'X-WC-Webhook-Signature (HMAC-SHA256 base64 of body with webhookSecret)',
        signatureWarning,
        webhookSecret: webhookSecret || null,
      },
    };
  },

  async unregisterWebhook({ externalWebhookId, credentials, meta }) {
    const storeUrl = String((meta?.storeUrl as string) || credentials.url || '').trim().replace(/\/+$/, '');
    const consumerKey = String(credentials.consumerKey || '').trim();
    const consumerSecret = String(credentials.consumerSecret || '').trim();

    if (!storeUrl) return { success: true };
    if (!externalWebhookId) return { success: true };

    let endpoint = `${storeUrl}/wp-json/wc/v3/webhooks/${externalWebhookId}?force=true`;
    const headers: Record<string, string> = {};

    if (credentials.includeCredentialsInQuery) {
      endpoint += `&consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
    } else {
      const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      headers['Authorization'] = `Basic ${basicAuth}`;
    }

    try {
      const res = await fetch(endpoint, { method: 'DELETE', headers });
      return { success: res.ok || res.status === 404 };
    } catch {
      return { success: true };
    }
  },
};
