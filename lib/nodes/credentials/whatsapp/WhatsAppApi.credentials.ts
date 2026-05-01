// lib/nodes/credentials/whatsapp/WhatsAppApi.credentials.ts
//
// Fase 28.5 — credential enrichment para handshake paradigm production-grade.
// Pre-28.5 era 48 LOC con accessToken + businessAccountId only (incompleto:
// el executor necesitaba phoneNumberId, el trigger:webhook necesitaba
// appSecret para signature verification, y NO había apiVersion pinning).
// Esta version enriquece con:
//
//   1. `phoneNumberId` REQUIRED — Meta-assigned sender phone ID. Used por
//      executor para URL routing `/{phoneNumberId}/messages`.
//   2. `appSecret` REQUIRED PARA TRIGGER:WEBHOOK — Meta App secret para
//      verificar `X-Hub-Signature-256` HMAC-SHA256 sobre raw body.
//      Crítico — sin esto, cualquier endpoint público puede inyectar
//      mensajes spoofed (Fase 28.2 shared `whatsappWebhookGuard.verifyMetaSignature`).
//   3. `authModel` discriminator — `systemUser` (long-lived, sin refresh)
//      vs `embeddedSignup` (60-day OAuth-refreshable via Fase 27 middleware
//      future). Informational hoy; el OAuth refresh wiring se añadirá
//      cuando `whatsapp` se registre en `lib/oauth/refreshMiddleware.ts:
//      SERVICE_TO_PROVIDER`.
//   4. `apiVersion` opcional pinning — paridad Stripe-Version Fase 21.4
//      pattern. Default v18.0; format-validated `^v\d+\.\d+$`.
//   5. `graphApiBaseUrl` opcional override — Meta sandbox o proxy.
//      Default `https://graph.facebook.com`.
//   6. WABA spoof detection note (Fase 28.1) — `getWABA` valida
//      `response.id === businessAccountId` post-fetch (paridad Telegram
//      bot.id Fase 23.1, Stripe livemode 21.1, Supabase host 22.1).
//   7. Webhook signature CRITICAL note — sin appSecret no hay defense
//      contra spoofed webhook payloads.
//
// Notes sobre WhatsApp Business Cloud credential model:
//   · Auth dual: System User token (Meta App Dashboard > System Users >
//     Generate New Token con whatsapp_business_messaging +
//     whatsapp_business_management permissions) o Embedded Signup OAuth
//     token (Meta-managed onboarding flow, 60-day TTL refreshable).
//   · **CRITICAL**: token = full WABA control + appSecret = full webhook
//     verify capability. NUNCA exponer en cliente/UI/logs. Server-side ONLY.
//   · Per-tier rate limiting: 1k/10k/100k/unlimited messages per 24h
//     based on quality rating. Tier upgrades via Meta Business Manager.
//   · Template-first messaging: Meta 24h customer service window —
//     fuera de eso solo templates pre-aprobados (`message:sendTemplate`).
//   · Webhook config: Meta App Dashboard > WhatsApp > Configuration
//     (NOT via API — `triggers/adapters/whatsapp.adapter.ts` es
//     informational only).
//
// Bench LOC: ~190 LOC (target ~150-200, paridad Telegram 115 + Supabase 125 +
// QB 137 + Stripe 122 — mayor por 6 fields vs Telegram 4).

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class WhatsAppApi implements ICredentialType {
  name = 'whatsAppApi';
  displayName = 'WhatsApp Business Cloud API';
  documentationUrl = 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started';

  authValue = 'accessToken';

  properties: INodeProperties[] = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'EAA-... (from Meta App Dashboard > System Users)',
      description:
        'WhatsApp Business Cloud access token. Two auth models supported:<br>' +
        '<b>System User</b> (recommended for server integrations): Meta App Dashboard > System Users > ' +
        'Generate Token, with `whatsapp_business_messaging` + `whatsapp_business_management` permissions. ' +
        'Long-lived, manual rotation.<br>' +
        '<b>Embedded Signup</b>: Meta-managed onboarding flow, 60-day TTL OAuth-refreshable ' +
        '(future Fase 27 middleware integration when `whatsapp` is added to SERVICE_TO_PROVIDER).<br>' +
        '<b>CRITICAL</b>: token = full WABA control. Server-side ONLY — NUNCA exponer en cliente/UI/logs.',
    },
    {
      displayName: 'Business Account ID',
      name: 'businessAccountId',
      type: 'string',
      default: '',
      required: true,
      placeholder: '123456789012345',
      description:
        'WhatsApp Business Account (WABA) ID — numeric ≤20 digits. Get from Meta Business Manager > ' +
        'WhatsApp Accounts. Subject of WABA spoof detection (Fase 28.1): `getWABA` valida ' +
        '`response.id === businessAccountId` post-fetch — defense contra cross-tenant response intercept ' +
        '(paridad Telegram bot.id Fase 23.1, Stripe livemode 21.1, Supabase host 22.1).',
    },
    {
      displayName: 'Phone Number ID',
      name: 'phoneNumberId',
      type: 'string',
      default: '',
      required: true,
      placeholder: '987654321098765',
      description:
        'Meta-assigned sender phone number ID (NOT the phone number itself — numeric ≤20 digits). ' +
        'Get from Meta Business Manager > WhatsApp > Phone Numbers > [select] > "Phone Number ID". ' +
        'Used por executor para URL routing `/{phoneNumberId}/messages`. Override possible per-message ' +
        'via `params.phoneNumberId` cuando un workspace tiene multiple senders.',
    },
    {
      displayName: 'App Secret (for webhook signature verification)',
      name: 'appSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      placeholder: 'Meta App secret (from App Settings > Basic)',
      description:
        '<b>REQUIRED</b> if using `trigger:webhook`. Meta App secret used to verify ' +
        '`X-Hub-Signature-256` HMAC-SHA256 sobre raw webhook body (Fase 28.2 shared module ' +
        '`whatsappWebhookGuard.verifyMetaSignature`). <b>Without this, anyone with the webhook URL can ' +
        'inject spoofed messages</b> — defense-critical for production. Get it from Meta App Dashboard > ' +
        'App Settings > Basic > App Secret. Server-side ONLY.',
    },
    {
      displayName: 'Auth Model',
      name: 'authModel',
      type: 'options',
      default: 'systemUser',
      options: [
        { name: 'System User (long-lived, manual rotation)', value: 'systemUser' },
        { name: 'Embedded Signup (60-day OAuth refresh — Fase 27 future)', value: 'embeddedSignup' },
      ],
      description:
        'Discriminator informational. <b>System User</b>: Meta App Dashboard > System Users (recommended ' +
        'for server integrations — long-lived). <b>Embedded Signup</b>: Meta-managed onboarding flow ' +
        '(60-day OAuth tokens refreshable via Fase 27 middleware future — currently NO refresh wired; ' +
        'add `whatsapp` to `lib/oauth/refreshMiddleware.ts:SERVICE_TO_PROVIDER` to enable).',
    },
    {
      displayName: 'API Version',
      name: 'apiVersion',
      type: 'string',
      default: 'v18.0',
      placeholder: 'v18.0',
      description:
        'Meta Graph API version pinning (paridad Stripe-Version Fase 21.4 pattern). Default `v18.0` — ' +
        'override only when explicitly testing newer versions. Format-validated `^v\\d+\\.\\d+$`. ' +
        'Pinning prevents silent behavior changes as Meta upgrades the default version.',
    },
    {
      displayName: 'Graph API Base URL',
      name: 'graphApiBaseUrl',
      type: 'string',
      default: 'https://graph.facebook.com',
      placeholder: 'https://graph.facebook.com',
      description:
        'Base URL for Meta Graph API. Default `https://graph.facebook.com` — override solo para ' +
        'Meta sandbox o proxy en setups especializados. Trailing slash stripped automáticamente.',
    },
    {
      displayName:
        'Access tokens + App Secret are equivalent to passwords for the WhatsApp Business Account. ' +
        'Treat them as secrets — never expose in client code, public APIs, or logs. ' +
        'If compromised: rotate the System User token (Meta App Dashboard > System Users > regenerate) ' +
        'or invalidate the Embedded Signup grant. Re-run discoverSchema for all handshakes after rotation.',
      name: 'tokenNotice',
      type: 'notice',
      default: '',
    },
    {
      displayName:
        'Without an App Secret, webhook signatures cannot be verified — anyone with the webhook URL ' +
        'can inject spoofed messages. CRITICAL for production: configure App Secret BEFORE enabling ' +
        'trigger:webhook. Webhook config itself happens in Meta App Dashboard > WhatsApp > Configuration ' +
        '(NOT via API).',
      name: 'webhookNotice',
      type: 'notice',
      default: '',
    },
  ];

  // Preflight against `/{businessAccountId}?fields=name,id,timezone_id,
  // message_template_namespace` — minimal endpoint que devuelve WABA info.
  // Dual purpose: validate token authenticity + WABA spoof detection (`response.id`
  // echo en tester Fase 28.5).
  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.graphApiBaseUrl || "https://graph.facebook.com"}}',
      url:     '=/{{$credentials.apiVersion || "v18.0"}}/{{$credentials.businessAccountId}}?fields=name,id,timezone_id,message_template_namespace',
      method:  'GET',
      headers: {
        'Authorization': '=Bearer {{$credentials.accessToken}}',
        'Content-Type':  'application/json',
      },
    },
  };
}

export const whatsAppApiCredentials = new WhatsAppApi();
