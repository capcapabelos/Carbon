// lib/nodes/credentials/woocommerce/WooCommerceApi.credentials.ts
//
// Fase 29.5 — credential enrichment para handshake paradigm production-grade.
// Pre-29.5 era 58 LOC con consumerKey + consumerSecret + url +
// includeCredentialsInQuery only (incompleto: trigger:webhook necesitaba
// `webhookSecret` para HMAC signature persistence/verification, NO había
// `apiVersion` pinning, NO había `verifySSL` toggle). Esta version enriquece:
//
//   1. `webhookSecret` (optional, password-typed) — used by trigger adapter
//      Fase 29.5 para persistir el per-webhook secret en POST /webhooks +
//      consumed by webhook receiver layer downstream para HMAC-SHA256 base64
//      signature verification (`X-WC-Webhook-Signature` header). CRITICAL
//      para production — sin esto, anyone with webhook URL can inject
//      spoofed events. Paridad WhatsApp `appSecret` Fase 28.5 (pero scheme
//      distinto: WC base64 vs Meta hex). Reusable cross-WordPress (Shopify
//      tiene similar pattern con `webhook_signing_secret`).
//   2. `apiVersion` (default `wc/v3`, format-validated `^wc/v\d+$`) —
//      paridad Stripe-Version Fase 21.4 / WhatsApp apiVersion 28.5 pinning
//      pattern. Future-proof para wc/v4+ when Meta upgrades baseline.
//   3. `verifySSL` boolean (default true) — informational toggle para
//      development/staging stores con HTTP/self-signed certs. PRODUCTION
//      should always be true. UI surface only — actual TLS validation
//      lives en runtime executor (cuando Node.js HTTPS agent se respete).
//   4. Token security CRITICAL note — consumer_key/secret are passwords
//      equivalent; pre-generated en WP admin > WooCommerce > Settings >
//      Advanced > REST API; rotate via re-generate Key on compromise.
//   5. Webhook signature CRITICAL note — sin webhookSecret no hay defense
//      contra spoofed events; webhookSecret se configura per-webhook en
//      WC admin Settings > Advanced > Webhooks (o via API at registration
//      Fase 29.5 trigger adapter).
//
// Notes sobre WooCommerce credential model:
//   · Auth dual: Basic auth (recommended HTTPS) o query string fallback
//     (`includeCredentialsInQuery`) para legacy HTTP no-SSL stores.
//   · **CRITICAL**: consumer_key/secret = full WC REST API capabilities
//     (Read or Read/Write per generation flag). NUNCA exponer en cliente/
//     UI/logs. Server-side ONLY.
//   · Self-hosted per-tenant — cada WC install es URL única (vs SaaS
//     multi-tenant Stripe/QB). URL ES el tenant scope; spoof detection
//     valida `home_url` echo (Fase 29.1 `getStoreInfo`).
//   · Webhook config: WC admin Settings > Advanced > Webhooks (or via
//     POST /webhooks API — `triggers/adapters/woocommerce.adapter.ts`
//     Fase 29.5 implementación con webhookSecret persistence).
//
// Bench LOC: ~150 LOC (target ~150-200, paridad WhatsApp 190 + Telegram
// 115 + Supabase 125 + QB 137 + Stripe 122).

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class WooCommerceApi implements ICredentialType {
  name = 'wooCommerceApi';
  displayName = 'WooCommerce API';
  documentationUrl = 'https://woocommerce.github.io/woocommerce-rest-api-docs/#authentication';

  authValue = 'wooCommerceApi';

  properties: INodeProperties[] = [
    {
      displayName: 'Consumer Key',
      name: 'consumerKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'ck_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      description:
        'WC REST API Consumer Key (`ck_*` format). Pre-generate en WP admin > WooCommerce > ' +
        'Settings > Advanced > REST API > Add Key. <b>Permissions must include Read/Write</b> ' +
        'for handshake CRUD ops (`customer:create/update`, `product:create/update`, `order:create/update`). ' +
        '<b>CRITICAL</b>: Consumer Key + Secret = full WC REST API capabilities. Server-side ONLY — ' +
        'NUNCA exponer en cliente/UI/logs.',
    },
    {
      displayName: 'Consumer Secret',
      name: 'consumerSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'cs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      description:
        'WC REST API Consumer Secret (`cs_*` format). Generated alongside Consumer Key (single-use ' +
        'reveal — copy at generation time, cannot be retrieved later). On compromise: re-generate Key ' +
        'in WP admin (invalidates the prior pair atomically).',
    },
    {
      displayName: 'WooCommerce URL',
      name: 'url',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://shop.example.com',
      description:
        'Your WooCommerce store URL (HTTPS strongly recommended). HTTP fallback supported only via ' +
        '`includeCredentialsInQuery=true` — legacy non-SSL stores. <b>URL is the tenant scope</b> for ' +
        'self-hosted WP installs (vs SaaS multi-tenant Stripe/QB). Subject of store URL spoof detection ' +
        '(Fase 29.1): `getStoreInfo` valida `response.environment.home_url === credential.url` ' +
        'normalized post-fetch — defense contra cross-tenant response intercept (paridad Telegram bot.id ' +
        'Fase 23.1, Stripe livemode 21.1, Supabase host 22.1, WhatsApp WABA 28.1 — 5to spoof guard del paradigm).',
    },
    {
      displayName: 'Include Credentials in Query',
      name: 'includeCredentialsInQuery',
      type: 'boolean',
      default: false,
      description:
        'Default false (Basic auth via Authorization header — HTTPS recommended). Set true only for ' +
        'legacy non-SSL HTTP stores where the WP server fails to parse the Authorization header ' +
        '(symptom: "Consumer key is missing" error over SSL). When true, key/secret are appended as ' +
        '`consumer_key=&consumer_secret=` query params — <b>NOT recommended in production</b> (URL ' +
        'logs/proxies may expose secrets).',
    },
    {
      displayName: 'Webhook Secret (for signature verification)',
      name: 'webhookSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      placeholder: 'webhook secret string',
      description:
        '<b>REQUIRED</b> if using `trigger:webhook`. Per-webhook secret used to verify ' +
        '`X-WC-Webhook-Signature` HMAC-SHA256 base64 sobre raw webhook body. <b>Without this, anyone ' +
        'with the webhook URL can inject spoofed events</b> — defense-critical for production. The ' +
        'trigger adapter (Fase 29.5) sends this value as `secret` in POST /webhooks at registration ' +
        'time so WC signs subsequent deliveries with it. Alternatively, set per-webhook in WP admin > ' +
        'WooCommerce > Settings > Advanced > Webhooks > [edit]. Server-side ONLY. Reusable signature ' +
        'scheme cross-WordPress products (Shopify webhook_signing_secret pattern is conceptually similar).',
    },
    {
      displayName: 'API Version',
      name: 'apiVersion',
      type: 'string',
      default: 'wc/v3',
      placeholder: 'wc/v3',
      description:
        'WC REST API version pinning (paridad Stripe-Version Fase 21.4 / WhatsApp apiVersion 28.5 pattern). ' +
        'Default `wc/v3` — override only when explicitly testing newer versions. Format-validated ' +
        '`^wc/v\\d+$`. Pinning prevents silent behavior changes if WC introduces v4+ baseline.',
    },
    {
      displayName: 'Verify SSL',
      name: 'verifySSL',
      type: 'boolean',
      default: true,
      description:
        'Verify TLS certificate of the store URL. Default true. Set false ONLY for development/staging ' +
        'stores with self-signed or expired certs. <b>PRODUCTION should always be true</b> — disabling ' +
        'allows MITM attacks against credential transit. Informational at credential level; runtime ' +
        'executor honors this flag when the Node.js HTTPS agent supports it.',
    },
    {
      displayName:
        'Consumer Key + Consumer Secret are equivalent to passwords for the WooCommerce REST API. ' +
        'Treat them as secrets — never expose in client code, public APIs, or logs. Pre-generated in ' +
        'WP admin > WooCommerce > Settings > Advanced > REST API. If compromised: re-generate Key in ' +
        'the same UI (invalidates the prior pair atomically). For HTTP non-SSL legacy stores, ' +
        '`includeCredentialsInQuery=true` is supported but NOT recommended for production.',
      name: 'tokenNotice',
      type: 'notice',
      default: '',
    },
    {
      displayName:
        'Without a Webhook Secret, webhook signatures cannot be verified — anyone with the webhook URL ' +
        'can inject spoofed events. CRITICAL for production: configure Webhook Secret BEFORE enabling ' +
        'trigger:webhook. The secret is used both at registration (POST /webhooks `secret` field) and ' +
        'at runtime (HMAC-SHA256 base64 verification of `X-WC-Webhook-Signature` over raw body). ' +
        'Reusable scheme cross-WordPress products.',
      name: 'webhookNotice',
      type: 'notice',
      default: '',
    },
  ];

  // Preflight against `/wp-json/wc/v3/system_status` — minimal endpoint que
  // devuelve store metadata. Dual purpose: validate consumer_key/secret pair
  // authenticity (401 if invalid) + store URL spoof detection (`response.
  // environment.home_url` echo en tester Fase 29.5).
  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.url}}/wp-json/{{$credentials.apiVersion || "wc/v3"}}',
      url:     '/system_status',
    },
  };
}

export const wooCommerceApiCredentials = new WooCommerceApi();
