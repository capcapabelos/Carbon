// lib/executors/services/microsoftTeams.executor.ts
// ============================================================================
// Microsoft Teams Executor — channels, messages, chats, teams, members + trigger
// All via Microsoft Graph API v1.0
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';

export const microsoftTeamsExecutor: ServiceExecutor = {
  name: 'Microsoft Teams',

  supportedOperations: [
    'channel:create', 'channel:delete', 'channel:get', 'channel:getAll', 'channel:update',
    'channelMessage:create', 'channelMessage:getAll',
    'chat:create', 'chat:get', 'chat:getAll',
    'chatMessage:create', 'chatMessage:get', 'chatMessage:getAll',
    'team:get', 'team:getAll',
    'teamMember:add', 'teamMember:getAll',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    // Messages — workflow alerts/DMs driven by OT data
    'channelMessage:create': 'outbound',
    'chatMessage:create':    'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Channels
      case 'channel:create':  return await createChannel(parameters, credentials);
      case 'channel:delete':  return await deleteChannel(parameters, credentials);
      case 'channel:get':     return await getChannel(parameters, credentials);
      case 'channel:getAll':  return await getAllChannels(parameters, credentials);
      case 'channel:update':  return await updateChannel(parameters, credentials);

      // Channel Messages
      case 'channelMessage:create': return await sendChannelMessage(parameters, credentials);
      case 'channelMessage:getAll': return await getAllChannelMessages(parameters, credentials);

      // Chats
      case 'chat:create':  return await createChat(parameters, credentials);
      case 'chat:get':     return await getChat(parameters, credentials);
      case 'chat:getAll':  return await getAllChats(parameters, credentials);

      // Chat Messages
      case 'chatMessage:create': return await sendChatMessage(parameters, credentials);
      case 'chatMessage:get':    return await getChatMessage(parameters, credentials);
      case 'chatMessage:getAll': return await getAllChatMessages(parameters, credentials);

      // Teams
      case 'team:get':    return await getTeam(parameters, credentials);
      case 'team:getAll': return await getAllTeams(parameters, credentials);

      // Team Members
      case 'teamMember:add':    return await addTeamMember(parameters, credentials);
      case 'teamMember:getAll': return await getAllTeamMembers(parameters, credentials);

      // Trigger
      case 'trigger:webhook': return await processWebhook(parameters);

      default:
        return { success: false, error: `Teams: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/me/joinedTeams?$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Teams API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

function resolveLocator(param: any): string {
  if (!param) return '';
  if (typeof param === 'string') return param;
  return param.value || param.id || '';
}

function teamId(params: Record<string, any>): string {
  return resolveLocator(params.teamId);
}

function channelId(params: Record<string, any>): string {
  return resolveLocator(params.channelId);
}

function chatId(params: Record<string, any>): string {
  return resolveLocator(params.chatId);
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Teams API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Teams request failed: ${error.message}` };
  }
}

async function paginateOData(
  path: string,
  creds: ResolvedCredentials,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let url: string | null = `${GRAPH_API}${path}`;
  let pages = 0;

  while (url && pages < maxPages) {
    const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
    const data: any = await res.json();
    if (!res.ok) {
      return { success: false, error: `Teams API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    }
    if (data.value) allItems.push(...data.value);
    url = data['@odata.nextLink'] || null;
    pages++;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

function buildMessageBody(params: Record<string, any>): any {
  const contentType = params.messageType === 'html' ? 'html' : 'text';
  return {
    body: {
      contentType,
      content: params.message || '',
    },
  };
}

// ============================================================================
// CHANNEL OPERATIONS
// ============================================================================

async function createChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params)) return { success: false, error: 'teamId is required' };
  if (!params.name) return { success: false, error: 'channel name is required' };

  const options = params.options || {};
  const body: any = { displayName: params.name };
  if (options.description) body.description = options.description;
  if (options.membershipType) body.membershipType = options.membershipType;

  return apiCall('POST', `/teams/${teamId(params)}/channels`, creds, body);
}

async function deleteChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !channelId(params)) return { success: false, error: 'teamId and channelId are required' };
  return apiCall('DELETE', `/teams/${teamId(params)}/channels/${channelId(params)}`, creds);
}

async function getChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !channelId(params)) return { success: false, error: 'teamId and channelId are required' };
  return apiCall('GET', `/teams/${teamId(params)}/channels/${channelId(params)}`, creds);
}

async function getAllChannels(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params)) return { success: false, error: 'teamId is required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/teams/${teamId(params)}/channels`, creds);
  return apiCall('GET', `/teams/${teamId(params)}/channels${qs}`, creds);
}

async function updateChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !channelId(params)) return { success: false, error: 'teamId and channelId are required' };

  const fields = params.updateFields || {};
  const body: any = {};
  if (fields.displayName) body.displayName = fields.displayName;
  if (fields.description) body.description = fields.description;

  return apiCall('PATCH', `/teams/${teamId(params)}/channels/${channelId(params)}`, creds, body);
}

// ============================================================================
// CHANNEL MESSAGE OPERATIONS
// ============================================================================

async function sendChannelMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !channelId(params)) return { success: false, error: 'teamId and channelId are required' };
  if (!params.message) return { success: false, error: 'message is required' };

  return apiCall('POST', `/teams/${teamId(params)}/channels/${channelId(params)}/messages`, creds, buildMessageBody(params));
}

async function getAllChannelMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !channelId(params)) return { success: false, error: 'teamId and channelId are required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/teams/${teamId(params)}/channels/${channelId(params)}/messages`, creds);
  return apiCall('GET', `/teams/${teamId(params)}/channels/${channelId(params)}/messages${qs}`, creds);
}

// ============================================================================
// CHAT OPERATIONS
// ============================================================================

async function createChat(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.members) return { success: false, error: 'members are required' };

  const memberIds = params.members.split(',').map((id: string) => id.trim());
  const chatType = params.chatType || 'oneOnOne';

  const members = memberIds.map((userId: string) => ({
    '@odata.type': '#microsoft.graph.aadUserConversationMember',
    roles: ['owner'],
    'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${userId}')`,
  }));

  return apiCall('POST', '/chats', creds, { chatType, members });
}

async function getChat(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!chatId(params)) return { success: false, error: 'chatId is required' };
  return apiCall('GET', `/chats/${chatId(params)}`, creds);
}

async function getAllChats(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData('/me/chats', creds);
  return apiCall('GET', `/me/chats${qs}`, creds);
}

// ============================================================================
// CHAT MESSAGE OPERATIONS
// ============================================================================

async function sendChatMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!chatId(params)) return { success: false, error: 'chatId is required' };
  if (!params.message) return { success: false, error: 'message is required' };

  return apiCall('POST', `/chats/${chatId(params)}/messages`, creds, buildMessageBody(params));
}

async function getChatMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!chatId(params) || !params.messageId) return { success: false, error: 'chatId and messageId are required' };
  return apiCall('GET', `/chats/${chatId(params)}/messages/${params.messageId}`, creds);
}

async function getAllChatMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!chatId(params)) return { success: false, error: 'chatId is required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/chats/${chatId(params)}/messages`, creds);
  return apiCall('GET', `/chats/${chatId(params)}/messages${qs}`, creds);
}

// ============================================================================
// TEAM OPERATIONS
// ============================================================================

async function getTeam(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params)) return { success: false, error: 'teamId is required' };
  return apiCall('GET', `/teams/${teamId(params)}`, creds);
}

async function getAllTeams(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData('/me/joinedTeams', creds);
  return apiCall('GET', `/me/joinedTeams${qs}`, creds);
}

// ============================================================================
// TEAM MEMBER OPERATIONS
// ============================================================================

async function addTeamMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params) || !params.userId) return { success: false, error: 'teamId and userId are required' };

  const roles = params.role === 'owner' ? ['owner'] : [];

  return apiCall('POST', `/teams/${teamId(params)}/members`, creds, {
    '@odata.type': '#microsoft.graph.aadUserConversationMember',
    roles,
    'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${params.userId}')`,
  });
}

async function getAllTeamMembers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!teamId(params)) return { success: false, error: 'teamId is required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/teams/${teamId(params)}/members`, creds);
  return apiCall('GET', `/teams/${teamId(params)}/members${qs}`, creds);
}

// ============================================================================
// TRIGGER: PROCESS WEBHOOK
// ============================================================================

async function processWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  // Teams webhook validation
  if (body.validationToken) {
    return {
      success: true,
      data: { validationToken: body.validationToken },
      meta: { type: 'validation' },
    };
  }

  const notifications = body.value || [body];
  const processed = notifications.map((n: any) => ({
    changeType: n.changeType,
    resource: n.resource,
    resourceData: n.resourceData,
    subscriptionId: n.subscriptionId,
    tenantId: n.tenantId,
    clientState: n.clientState,
  }));

  return {
    success: true,
    data: processed,
    meta: { type: 'trigger', count: processed.length },
  };
}
