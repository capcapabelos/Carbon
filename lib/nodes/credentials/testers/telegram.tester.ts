// Tester de credenciales para Telegram
//
// Fase 23.5 — preflight real vía `getMe` del schema layer (Fase 23.1).
// Pre-23.5 era raw fetch al `/getMe` sin friendly-error mapping ni spoof
// detection. Esta implementación añade:
//   · Format validation pre-flight (token shape `<bot_id>:<35+ chars>` vía
//     `isValidBotToken` schema layer, baseUrl URL well-formed).
//   · Real preflight via `getMe` — HTTP `GET /bot<TOKEN>/getMe` con bot info
//     parsing (id/username/first_name/capabilities) + spoof detection
//     delegada (`TelegramBotIdMismatchError` cuando bot.id ≠ token prefix).
//   · Friendly error mapping para 401/403/404/429/5xx + ECONNREFUSED/
//     ETIMEDOUT/ENOTFOUND + bot.id mismatch.
//   · Format-only fallback vía `TELEGRAM_TESTER_FORMAT_ONLY=1` env var
//     (paridad QB Fase 20.6 / Stripe Fase 21.5 / Supabase Fase 22.5).
//
// Returns shape canonical: `TestResult { success, data?, error? }`.
// Success data incluye: message, botId, botName, username, capabilities
// (canJoinGroups/canReadAllGroupMessages/supportsInlineQueries).

import { BaseTester, type TestResult } from './base';
import {
  extractBotId,
  getMe,
  isValidBotToken,
  TelegramApiError,
  TelegramBotIdMismatchError,
  type TelegramBotInfo,
} from '@/lib/services/telegram/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * Bot API devuelve `{ok: false, description, error_code}` que `getMe`
 * (schema layer) wrapea en `TelegramApiError(status, description, errorCode?)`.
 * Aquí mapeamos common codes a guidance accionable.
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  // Bot ID mismatch — check FIRST (cross-tenant spoof detection)
  if (/bot ID mismatch|spoofed response|token tampering/i.test(m)) {
    return 'Bot ID mismatch detected (token prefix vs response.bot.id). Possible spoofed response or token tampering.';
  }

  if (s === 401 || /\b401\b/.test(m) || /unauthor/i.test(m) || /invalid.*token/i.test(m))
    return 'Invalid bot token. Verify with BotFather (/mybots → API Token). Check that token has not been revoked.';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m))
    return 'Forbidden. Bot may have been removed from chat or blocked by user.';
  if (s === 404 || /\b404\b/.test(m) || /not.found/i.test(m))
    return 'Endpoint not found. Verify the Base URL is `https://api.telegram.org` (or your self-hosted Bot API server).';
  if (
    s === 429 || /\b429\b/.test(m) ||
    /rate.?limit/i.test(m) || /too many requests/i.test(m) || /flood/i.test(m)
  )
    return 'Rate limited by Telegram (flood control). Retry with exponential backoff.';
  if (
    s === 500 || s === 502 || s === 503 || s === 504 || /\b50[0-4]\b/.test(m) ||
    /internal server error|service unavailable|bad gateway|gateway timeout/i.test(m)
  )
    return 'Telegram service error. Check status.telegram.org or retry.';
  if (m.includes('ECONNREFUSED'))
    return 'Could not connect to Telegram API (connection refused). Check the Base URL.';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Connection timed out reaching Telegram API.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Telegram API host not found (DNS). Check the Base URL.';
  if (/decrypt|cipher/i.test(m))
    return 'Error decrypting credentials. Re-enter Telegram bot token.';
  if (/format invalid|expected.*<bot_id>/i.test(m))
    return 'Bot token format invalid (expected `<bot_id>:<35+ chars>`).';
  if (/accessToken credential is required/i.test(m))
    return 'Bot token is required.';
  if (/missing result.id/i.test(m))
    return 'Telegram getMe response missing bot info. Possible API misconfiguration.';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error del schema layer.
 * `TelegramApiError` exposes `.status` directly; otros errors se intentan
 * via regex match.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

class TelegramTester extends BaseTester {
  service = 'telegram';
  supportedTypes = ['telegram', 'telegramApi', 'accessToken'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'telegram') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.TELEGRAM_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      const info = await getMe(credentials);
      return this.successResponse(info, credentials);
    } catch (error: any) {
      if (error instanceof TelegramBotIdMismatchError) {
        return {
          success: false,
          error: `Bot ID mismatch: token prefix=${error.tokenBotId} vs response=${error.responseBotId} ` +
                 `(possible spoofed response or token tampering).`,
        };
      }
      const status = error instanceof TelegramApiError ? error.status : extractStatus(error);
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), status),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const accessToken =
      (credentials.accessToken && String(credentials.accessToken).trim()) ||
      (credentials.token && String(credentials.token).trim()) ||
      (credentials.botToken && String(credentials.botToken).trim()) ||
      '';
    if (!accessToken) {
      return 'Bot token es obligatorio. Format: `<bot_id>:<35+ chars secret>` (from BotFather).';
    }
    if (!isValidBotToken(accessToken)) {
      return 'Bot token format invalid. Expected `<bot_id>:<35+ chars secret>`. Get a fresh token from @BotFather.';
    }

    const baseUrl = credentials.baseUrl;
    if (baseUrl && typeof baseUrl === 'string' && baseUrl.trim()) {
      try {
        // eslint-disable-next-line no-new
        new URL(baseUrl.trim());
      } catch {
        return 'Base URL invalid. Expected format: `https://api.telegram.org` (or self-hosted Bot API URL).';
      }
    }

    return null;
  }

  private successResponse(
    info: TelegramBotInfo,
    credentials: Record<string, any>,
  ): TestResult {
    return {
      success: true,
      data: {
        message: `Telegram credentials OK for @${info.username} (bot ID ${info.id}).`,
        botId:    info.id,
        botName:  info.first_name,
        username: info.username,
        capabilities: {
          canJoinGroups:           info.can_join_groups ?? false,
          canReadAllGroupMessages: info.can_read_all_group_messages ?? false,
          supportsInlineQueries:   info.supports_inline_queries ?? false,
        },
        baseUrl: String(credentials.baseUrl || 'https://api.telegram.org'),
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    const token = String(credentials.accessToken ?? credentials.token ?? credentials.botToken ?? '');
    const botId = extractBotId(token);
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note:    'Connection test skipped (TELEGRAM_TESTER_FORMAT_ONLY=1)',
        config: {
          botId:           botId ?? 'unknown',
          baseUrl:         String(credentials.baseUrl || 'https://api.telegram.org'),
          hasAccessToken:  !!token,
          defaultParseMode: credentials.defaultParseMode || null,
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      telegram:       'telegram',
      telegramapi:    'telegram',
      telegrambot:    'telegram',
      accesstoken:    'telegram',
    };
    return typeMap[lower] || lower;
  }
}

export const telegramTester = new TelegramTester();
export default telegramTester;
