// lib/executors/services/discord.executor.ts
// ============================================================================
// Discord Executor — handles all Discord API operations
// ============================================================================
//
// Pagination model:
//   Discord uses snowflake-ID cursor pagination — no opaque tokens,
//   no IsTruncated flag.  Each paginated endpoint accepts a `limit`
//   (per-op cap) plus a snowflake cursor that is either:
//
//     • `before` → fetch items older than that snowflake
//     • `after`  → fetch items newer than that snowflake
//
//   Two flavors in play here:
//
//     `message:getAll` — response is reverse-chronological (newest
//                        first).  We take the OLDEST snowflake of
//                        each page as the next `before` cursor to
//                        walk backward through history.  Cap 100.
//
//     `member:getAll`  — response is ascending by user ID.  We take
//                        the HIGHEST user ID of each page as the
//                        next `after` cursor to walk forward.
//                        Cap 1000.
//
//   Terminal signal: a page with fewer items than the requested
//   limit means we've reached the end (Discord sends no
//   hasMore/NextToken field).  Also guarded by a 100k-page safety
//   cap against runaway loops.
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';
import { retryFetch } from '../utils/rate-limit';

const DISCORD_API = 'https://discord.com/api/v10';

// Safety net on the page loop — ≈100M messages before bail-out.
const MAX_PAGES = 100_000;

// ============================================================================
// PAGINATION SPEC — per list operation
// ============================================================================

interface DiscordListSpec {
  /** Build the endpoint path (without query string). */
  path: (params: Record<string, any>) => string;
  /** Extract the snowflake cursor from the last item of a page. */
  lastCursor: (item: any) => string | null;
  /** Which Discord query param threads the cursor through. */
  cursorParam: 'before' | 'after';
  /** AWS-imposed per-request max; Discord caps these per endpoint. */
  maxPageSize: number;
  defaultPageSize: number;
}

function getDiscordListSpec(opKey: string): DiscordListSpec | null {
  switch (opKey) {
    case 'message:getAll':
      return {
        path: (p) => `/channels/${p.channelId}/messages`,
        lastCursor: (item) => item?.id ?? null,
        cursorParam: 'before',
        maxPageSize: 100,
        defaultPageSize: 50,
      };
    case 'member:getAll':
      return {
        path: (p) => `/guilds/${p.guildId}/members`,
        lastCursor: (item) => item?.user?.id ?? null,
        cursorParam: 'after',
        maxPageSize: 1000,
        defaultPageSize: 100,
      };
    default:
      return null;
  }
}

/**
 * Shared snowflake-cursor pagination for Discord list endpoints.
 *
 * Terminates when a page arrives with fewer items than the
 * requested limit (Discord's canonical end-of-stream signal) or
 * when the last item yields no extractable cursor.  Honors
 * AbortSignal through native fetch.
 */
async function* paginateDiscord(
  spec: DiscordListSpec,
  params: Record<string, any>,
  credentials: ResolvedCredentials,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(spec.maxPageSize, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const basePath = spec.path(params);

  let cursor: string | null = null;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const qs = new URLSearchParams();
    qs.set('limit', String(clamped));
    if (cursor) qs.set(spec.cursorParam, cursor);

    const res = await retryFetch(`${DISCORD_API}${basePath}?${qs.toString()}`, {
      method: 'GET',
      headers: headers(credentials),
    }, { signal: opts.signal });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Discord API ${res.status}: ${text}`);
    }

    const items: any[] = await res.json();
    // Discord's terminal signal: a short page means no more data.
    const hasMore = items.length >= clamped;

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;

    const last = items[items.length - 1];
    const next = spec.lastCursor(last);
    if (!next) return; // defensive — can't continue without cursor

    cursor = next;
    pageIndex += 1;
  }
}

// ============================================================================
// EXECUTOR
// ============================================================================

export const discordExecutor: ServiceExecutor = {
  name: 'Discord',

  supportedOperations: [
    'message:send',
    'message:get',
    'message:getAll',
    'message:delete',
    'channel:get',
    'channel:getAll',
    'channel:create',
    'channel:delete',
    'guild:getAll',
    'member:get',
    'member:getAll',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // ── Unified list path for paginated ops ─────────────────
    const listSpec = getDiscordListSpec(opKey);
    if (listSpec) {
      try {
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || listSpec.defaultPageSize;
        const pageSize = returnAll
          ? listSpec.maxPageSize
          : Math.min(listSpec.maxPageSize, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateDiscord(listSpec, parameters, credentials, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return {
          success: true,
          data,
          meta: {
            total: data.length,
            truncated: !returnAll && all.length >= requestedLimit,
          },
        };
      } catch (error: any) {
        return { success: false, error: error.message };
      }
    }

    switch (opKey) {
      // ── MESSAGE ────────────────────────────────────────────
      case 'message:send':
      case 'message:sendMessage':
        return await sendMessage(parameters, credentials);

      case 'message:get':
        return await getMessage(parameters, credentials);

      case 'message:delete':
        return await deleteMessage(parameters, credentials);

      // ── CHANNEL ────────────────────────────────────────────
      case 'channel:get':
        return await getChannel(parameters, credentials);

      case 'channel:getAll':
        return await getChannels(parameters, credentials);

      case 'channel:create':
        return await createChannel(parameters, credentials);

      case 'channel:delete':
        return await deleteChannel(parameters, credentials);

      // ── GUILD ──────────────────────────────────────────────
      case 'guild:getAll':
        return await getGuilds(credentials);

      // ── MEMBER ─────────────────────────────────────────────
      case 'member:get':
        return await getMember(parameters, credentials);

      default:
        return { success: false, error: `Discord: unsupported operation "${opKey}"` };
    }
  },

  /**
   * Streaming contract — iterates `message:getAll` and
   * `member:getAll` via Discord's snowflake-cursor pagination.
   * `pageSize` is clamped per-op (100 for messages, 1000 for
   * members).  `total` is always `null` — Discord exposes no count.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const spec = getDiscordListSpec(opKey);
    if (!spec) {
      throw new Error(`Discord streamBatches does not support ${opKey}`);
    }

    for await (const page of paginateDiscord(spec, parameters, credentials, opts.pageSize, { signal: opts.signal })) {
      const batch: StreamBatch = {
        items: page.items,
        pageIndex: page.pageIndex,
        total: null,
        hasMore: page.hasMore,
      };
      yield batch;
    }
  },

  /**
   * Discord exposes no cheap count primitive for messages or
   * members.  Returning `null` tells the wrapper to fall back to
   * heuristics (returnAll / limit) when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const token = credentials.botToken || credentials.token;
      if (!token) return { success: false, error: 'No bot token provided' };

      const res = await retryFetch(`${DISCORD_API}/users/@me`, {
        headers: { Authorization: `Bot ${token}` },
      });

      if (!res.ok) {
        return { success: false, error: `Discord API returned ${res.status}` };
      }

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(credentials: ResolvedCredentials): string {
  return credentials.botToken || credentials.token || credentials.accessToken || '';
}

function headers(credentials: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bot ${getToken(credentials)}`,
    'Content-Type': 'application/json',
  };
}

async function apiCall(
  method: string,
  path: string,
  credentials: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${DISCORD_API}${path}`, {
      method,
      headers: headers(credentials),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (!res.ok) {
      const errText = await res.text();
      let errMsg: string;
      try {
        const errJson = JSON.parse(errText);
        errMsg = errJson.message || errText;
      } catch {
        errMsg = errText;
      }
      return { success: false, error: `Discord API ${res.status}: ${errMsg}` };
    }

    // 204 No Content (e.g. delete)
    if (res.status === 204) {
      return { success: true, data: { deleted: true } };
    }

    const data = await res.json();
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Discord request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const channelId = params.channelId;
  if (!channelId) return { success: false, error: 'channelId is required' };

  const body: any = {};
  if (params.content) body.content = params.content;
  if (params.embeds) body.embeds = typeof params.embeds === 'string' ? JSON.parse(params.embeds) : params.embeds;
  if (params.tts) body.tts = params.tts;

  return apiCall('POST', `/channels/${channelId}/messages`, creds, body);
}

async function getMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { channelId, messageId } = params;
  if (!channelId || !messageId) return { success: false, error: 'channelId and messageId are required' };

  return apiCall('GET', `/channels/${channelId}/messages/${messageId}`, creds);
}

async function deleteMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { channelId, messageId } = params;
  if (!channelId || !messageId) return { success: false, error: 'channelId and messageId are required' };

  return apiCall('DELETE', `/channels/${channelId}/messages/${messageId}`, creds);
}

async function getChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const channelId = params.channelId;
  if (!channelId) return { success: false, error: 'channelId is required' };

  return apiCall('GET', `/channels/${channelId}`, creds);
}

async function getChannels(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const guildId = params.guildId;
  if (!guildId) return { success: false, error: 'guildId is required' };

  return apiCall('GET', `/guilds/${guildId}/channels`, creds);
}

async function createChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const guildId = params.guildId;
  if (!guildId) return { success: false, error: 'guildId is required' };
  if (!params.channelName) return { success: false, error: 'channelName is required' };

  const body: any = { name: params.channelName };
  if (params.channelTopic) body.topic = params.channelTopic;
  if (typeof params.type === 'number') body.type = params.type;

  return apiCall('POST', `/guilds/${guildId}/channels`, creds, body);
}

async function deleteChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const channelId = params.channelId;
  if (!channelId) return { success: false, error: 'channelId is required' };

  return apiCall('DELETE', `/channels/${channelId}`, creds);
}

async function getGuilds(creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return apiCall('GET', '/users/@me/guilds', creds);
}

async function getMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { guildId, userId } = params;
  if (!guildId || !userId) return { success: false, error: 'guildId and userId are required' };

  return apiCall('GET', `/guilds/${guildId}/members/${userId}`, creds);
}
