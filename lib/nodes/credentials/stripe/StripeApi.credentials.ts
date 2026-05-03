// lib/nodes/credentials/stripe/StripeApi.credentials.ts
//
// Fase 21.5 — credential enrichment para handshake paradigm production-grade.
// Pre-21.5 era 58 LOC con secretKey + signatureSecret básico. Esta version
// enriquece con (1) `stripeAccountId` opcional Connect platform mode (`acct_*`
// header), (2) `apiVersion` opcional con default pin `2024-04-10`, (3)
// descriptions ricas para secretKey (sk_live/sk_test/rk_*/no pk_*) y
// signatureSecret (whsec_*, scope trigger only), (4) ICredentialTestRequest
// apunta a `/v1/balance` (lighter preflight vs `/v1/charges?limit=1`).
//
// Notes sobre Stripe credential model:
//   · Bearer token model (NO OAuth) — secret key se mantiene server-side,
//     rotation manual via Stripe Dashboard.
//   · Live vs Test mode inferred del prefix del secret key:
//       sk_live_* / rk_live_*  → live mode (real money)
//       sk_test_* / rk_test_*  → test mode (sandbox sin charges reales)
//   · Restricted keys (rk_*) son scope-limited per-account — útil en
//     least-privilege scenarios. Publishable keys (pk_*) NO permitidas:
//     server-side ops requieren full secret access.
//   · Connect platform mode: si la org actúa como platform que opera
//     "on-behalf-of" connected accounts, el `Stripe-Account: acct_*` header
//     debe propagarse. Multi-tenant fan-out: 1 grant = N accounts via Connect.
//     Opcional — vacío = direct ops (no Connect).
//   · API version pinning: `Stripe-Version: 2024-04-10` header per-call.
//     Account default puede cambiar over time silently — explicit pin = stable
//     contract. Override via `apiVersion` opcional (formato YYYY-MM-DD).
//   · Webhook signature verification (signatureSecret `whsec_*`) usado por
//     webhook trigger adapter (`lib/triggers/adapters/stripe.adapter.ts`),
//     NO por executor. Optional unless using webhook triggers.
//
// Bench LOC: ~135 LOC (target ~120-150, paridad QB 137 LOC).

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class StripeApi implements ICredentialType {
  name = 'stripeApi';
  displayName = 'Stripe API';
  documentationUrl = 'https://stripe.com/docs/api';

  authValue = 'secretKey';

  properties: INodeProperties[] = [
    {
      displayName: 'Secret Key',
      name: 'secretKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description:
        'Stripe API secret key. Format: `sk_live_*` (live mode, real charges) o `sk_test_*` (test mode, sandbox). ' +
        'Restricted keys `rk_live_*` / `rk_test_*` también soportadas (scope-limited per-account, least-privilege). ' +
        'Publishable keys `pk_*` NO permitidas — server-side ops requieren full secret access. ' +
        'Live/test mode se infiere del prefix automáticamente. Rotación manual via Stripe Dashboard.',
    },
    {
      displayName: 'Stripe Account ID',
      name: 'stripeAccountId',
      type: 'string',
      default: '',
      placeholder: 'acct_1AbCdEfGhIjKlMnO',
      description:
        'Optional Connect platform mode: si esta org actúa como platform que opera "on-behalf-of" ' +
        'connected accounts, set `acct_*` para propagarse vía `Stripe-Account` header. Multi-tenant fan-out: ' +
        '1 grant = N accounts via Connect. Vacío = direct ops (no Connect). Requires Stripe Connect platform account.',
    },
    {
      displayName: 'API Version',
      name: 'apiVersion',
      type: 'string',
      default: '2024-04-10',
      placeholder: '2024-04-10',
      description:
        'Stripe API version pinning (formato YYYY-MM-DD). Propagado vía `Stripe-Version` header per-call. ' +
        'Account default puede cambiar over time silently → undefined behavior; pin explícito = stable contract. ' +
        'Default `2024-04-10` matches handshake adapter catálogo (Fase 21.1). Cambiar requiere validar entity ' +
        'schema compatibility.',
    },
    {
      displayName: 'Webhook Signing Secret',
      name: 'signatureSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      placeholder: 'whsec_...',
      description:
        'Optional webhook signature verification secret. Format: `whsec_*`. ' +
        'Usado por webhook trigger adapter (`lib/triggers/adapters/stripe.adapter.ts`) para verificar la ' +
        'autenticidad de eventos Stripe inbound — NO por executor (que usa Bearer secret key). ' +
        'Optional unless using webhook triggers.',
    },
    {
      displayName:
        'We strongly recommend setting up a <a href="https://stripe.com/docs/webhooks" target="_blank">signing secret</a> to ensure the authenticity of webhook events.',
      name: 'notice',
      type: 'notice',
      default: '',
      displayOptions: {
        show: {
          signatureSecret: [''],
        },
      },
    },
  ];

  // Preflight against /v1/balance — más ligero que /v1/charges?limit=1
  // (instant response, sin params, dual purpose: validar key + extraer
  // livemode flag para spoof detection en tester Fase 21.5).
  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.stripe.com/v1',
      url: '/balance',
      method: 'GET',
      headers: {
        Authorization: '=Bearer {{$credentials.secretKey}}',
        'Stripe-Version': '={{$credentials.apiVersion || "2024-04-10"}}',
      },
    },
  };
}

export const stripeApiCredentials = new StripeApi();
