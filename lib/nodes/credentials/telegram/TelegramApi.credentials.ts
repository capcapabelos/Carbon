// lib/nodes/credentials/telegram/TelegramApi.credentials.ts
//
// Fase 23.5 — credential enrichment para handshake paradigm production-grade.
// Pre-23.5 era 40 LOC con accessToken + baseUrl básico. Esta version enriquece
// con (1) `defaultParseMode` opcional para defaults workflow-level (MarkdownV2
// recommended), (2) `botUsername` opcional informational (echo from getMe
// preflight), (3) descriptions ricas explicando token security crítica
// (BotFather only, server-side, full bot control), (4) ICredentialTestRequest
// apunta a `/getMe` (lighter preflight + dual purpose: validate token + spoof
// detection en tester Fase 23.5 vía bot.id mismatch).
//
// Notes sobre Telegram credential model:
//   · Bot token model (NO OAuth) — token es `<bot_id>:<35+ chars secret>`.
//     bot_id es el numeric ID del bot (asignado por BotFather en setup),
//     secret es base64url-ish 35+ chars. Format-validated via `isValidBotToken`
//     del schema layer.
//   · **CRITICAL**: token = full bot control. Cualquier endpoint Bot API
//     queda accesible. NUNCA exponer en cliente/UI/logs. Server-side ONLY.
//     Compromised token requiere /revoke en BotFather + nuevo token.
//   · Spoof detection: schema layer Fase 23.1 valida `bot.id === extractBot
//     Id(token)` post-getMe — defense contra response intercept o token
//     tampering. Tester Fase 23.5 propaga el error con guidance específico.
//   · Webhook trigger: el bot puede tener UN webhook activo a la vez
//     (límite Bot API). Trigger adapter `telegram.adapter.ts` ya usa
//     setWebhook/deleteWebhook. NO storage adicional aquí.
//   · Self-hosted Bot API server (uncommon): override via `baseUrl`.
//     Default `https://api.telegram.org` — preserved.
//
// Bench LOC: ~115 LOC (target ~120-150, paridad QB 137 / Stripe 122 / Supabase 125).

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class TelegramApi implements ICredentialType {
  name = 'telegramApi';
  displayName = 'Telegram API';
  documentationUrl = 'https://core.telegram.org/bots/api';

  authValue = 'accessToken';

  properties: INodeProperties[] = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: '123456789:AAEhBP0av7E... (from BotFather)',
      description:
        'Bot token from <a href="https://telegram.me/botfather">@BotFather</a>. Format: `<bot_id>:<35+ chars secret>`. ' +
        '**CRITICAL**: token = full bot control (any Bot API endpoint accessible). Server-side ONLY — ' +
        'NUNCA exponer en cliente/UI/logs. Spoof detection valida `response.bot.id === token bot_id prefix` ' +
        'post-getMe (Fase 23.1). Compromised token: /revoke en BotFather + nuevo token (handshakes re-discover obligatorio).',
    },
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string',
      default: 'https://api.telegram.org',
      placeholder: 'https://api.telegram.org',
      description:
        'Base URL for Telegram Bot API. Default `https://api.telegram.org` — override solo para self-hosted ' +
        'Bot API server (uncommon, requires running official Bot API binary). Trailing slash stripped automáticamente.',
    },
    {
      displayName: 'Default Parse Mode',
      name: 'defaultParseMode',
      type: 'options',
      default: '',
      options: [
        { name: 'None (plain text)', value: '' },
        { name: 'MarkdownV2 (strict, recommended)', value: 'MarkdownV2' },
        { name: 'HTML (b/i/u/s/a/code/pre tags)', value: 'HTML' },
        { name: 'Markdown (legacy, deprecated)', value: 'Markdown' },
      ],
      description:
        'Optional default `parse_mode` para sends sin override explícito. Used as workflow-level baseline — ' +
        'MarkdownV2 recommended (strict spec, server rejects unescaped reserved chars `_*[]()~\\`>#+-=|{}.!`). ' +
        'HTML legacy whitelist (b/i/u/s/a/code/pre). Markdown legacy deprecated. Adapter Fase 23.2 auto-escapa text/caption ' +
        'cuando parse_mode set vía shared markup guard.',
    },
    {
      displayName: 'Bot Username (informational)',
      name: 'botUsername',
      type: 'string',
      default: '',
      placeholder: '@your_bot',
      description:
        'Optional bot username (echo) for UI display. Auto-populated post-getMe preflight (Fase 23.1) — NO editar ' +
        'manualmente. Used solo para identification en UI dropdowns / handshake summaries.',
    },
    {
      displayName:
        'Bot tokens are equivalent to passwords for the bot. Treat them as secrets — never expose in client code, ' +
        'public APIs, or logs. If compromised, /revoke immediately in BotFather and re-discover all handshakes.',
      name: 'tokenNotice',
      type: 'notice',
      default: '',
    },
  ];

  // Preflight against `/bot<TOKEN>/getMe` — minimal endpoint que devuelve bot
  // info (id/username/first_name + capability flags). Dual purpose: validate
  // token authenticity + spoof detection (`bot.id` echo en tester Fase 23.5).
  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl || "https://api.telegram.org"}}',
      url: '=/bot{{$credentials.accessToken}}/getMe',
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    },
  };
}

export const telegramApiCredentials = new TelegramApi();
