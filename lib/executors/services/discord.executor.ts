// lib/executors/services/discord.executor.ts
// ============================================================================
// Discord Executor — handles all Discord API operations
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const DISCORD_API = 'https://discord.com/api/v10';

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
    'guild:getAll',
    'member:getAll',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'message:send':
      case 'message:sendMessage':
        return await sendMessage(parameters, credentials);

      case 'message:get':
      case 'message:getAll':
        return await getMessages(parameters, credentials);

      case 'message:delete':
        return await deleteMessage(parameters, credentials);

      case 'channel:get':
      case 'channel:getAll':
        return await getChannels(parameters, credentials);

      case 'guild:getAll':
        return await getGuilds(credentials);

      case 'member:getAll':
        return await getMembers(parameters, credentials);

      default:
        return { success: false, error: `Discord: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const token = credentials.botToken || credentials.token;
      if (!token) return { success: false, error: 'No bot token provided' };

      const res = await fetch(`${DISCORD_API}/users/@me`, {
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
  body?: any
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${DISCORD_API}${path}`, {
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

async function getMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const channelId = params.channelId;
  if (!channelId) return { success: false, error: 'channelId is required' };

  const limit = params.limit || 50;
  return apiCall('GET', `/channels/${channelId}/messages?limit=${limit}`, creds);
}

async function deleteMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { channelId, messageId } = params;
  if (!channelId || !messageId) return { success: false, error: 'channelId and messageId are required' };

  return apiCall('DELETE', `/channels/${channelId}/messages/${messageId}`, creds);
}

async function getChannels(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const guildId = params.guildId;
  if (!guildId) return { success: false, error: 'guildId is required' };

  return apiCall('GET', `/guilds/${guildId}/channels`, creds);
}

async function getGuilds(creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return apiCall('GET', '/users/@me/guilds', creds);
}

async function getMembers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const guildId = params.guildId;
  if (!guildId) return { success: false, error: 'guildId is required' };

  const limit = params.limit || 100;
  return apiCall('GET', `/guilds/${guildId}/members?limit=${limit}`, creds);
}
