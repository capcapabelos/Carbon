// lib/executors/services/slack.executor.ts
// ============================================================================
// Slack Executor — messages, channels, users, files, reactions, stars,
// user groups, user profiles + webhook trigger
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const SLACK_API = 'https://slack.com/api';

export const slackExecutor: ServiceExecutor = {
  name: 'Slack',

  supportedOperations: [
    'message:send', 'message:update', 'message:delete', 'message:getAll', 'message:getPermalink', 'message:search',
    'channel:archive', 'channel:close', 'channel:create', 'channel:get', 'channel:getAll', 'channel:history',
    'channel:invite', 'channel:join', 'channel:kick', 'channel:leave', 'channel:members',
    'channel:open', 'channel:rename', 'channel:replies', 'channel:setPurpose', 'channel:setTopic', 'channel:unarchive',
    'user:get', 'user:getAll', 'user:getStatus', 'user:updateProfile',
    'file:get', 'file:getAll', 'file:upload',
    'reaction:add', 'reaction:get', 'reaction:remove',
    'star:add', 'star:delete', 'star:getAll',
    'userGroup:create', 'userGroup:disable', 'userGroup:enable', 'userGroup:getAll', 'userGroup:update',
    'userProfile:get', 'userProfile:update',
    'trigger:webhook',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Messages
      case 'message:send':         return await sendMessage(parameters, credentials);
      case 'message:update':       return await slackPost('chat.update', { channel: parameters.channelId, ts: parameters.timestamp, text: parameters.text }, credentials);
      case 'message:delete':       return await slackPost('chat.delete', { channel: parameters.channelId, ts: parameters.timestamp }, credentials);
      case 'message:getAll':       return await getMessages(parameters, credentials);
      case 'message:getPermalink': return await slackPost('chat.getPermalink', { channel: parameters.channelId, message_ts: parameters.timestamp }, credentials);
      case 'message:search':       return await searchMessages(parameters, credentials);

      // Channels
      case 'channel:create':     return await slackPost('conversations.create', { name: parameters.channelName, is_private: parameters.isPrivate || false }, credentials);
      case 'channel:archive':    return await slackPost('conversations.archive', { channel: parameters.channelId }, credentials);
      case 'channel:unarchive':  return await slackPost('conversations.unarchive', { channel: parameters.channelId }, credentials);
      case 'channel:close':      return await slackPost('conversations.close', { channel: parameters.channelId }, credentials);
      case 'channel:get':        return await slackPost('conversations.info', { channel: parameters.channelId }, credentials);
      case 'channel:getAll':     return await getChannels(parameters, credentials);
      case 'channel:history':    return await slackPost('conversations.history', { channel: parameters.channelId, limit: parameters.limit || 100 }, credentials);
      case 'channel:invite':     return await slackPost('conversations.invite', { channel: parameters.channelId, users: parameters.userId }, credentials);
      case 'channel:join':       return await slackPost('conversations.join', { channel: parameters.channelId }, credentials);
      case 'channel:kick':       return await slackPost('conversations.kick', { channel: parameters.channelId, user: parameters.userId }, credentials);
      case 'channel:leave':      return await slackPost('conversations.leave', { channel: parameters.channelId }, credentials);
      case 'channel:members':    return await slackPost('conversations.members', { channel: parameters.channelId }, credentials);
      case 'channel:open':       return await slackPost('conversations.open', { channel: parameters.channelId }, credentials);
      case 'channel:rename':     return await slackPost('conversations.rename', { channel: parameters.channelId, name: parameters.name }, credentials);
      case 'channel:replies':    return await slackPost('conversations.replies', { channel: parameters.channelId, ts: parameters.timestamp }, credentials);
      case 'channel:setPurpose': return await slackPost('conversations.setPurpose', { channel: parameters.channelId, purpose: parameters.purpose }, credentials);
      case 'channel:setTopic':   return await slackPost('conversations.setTopic', { channel: parameters.channelId, topic: parameters.topic }, credentials);

      // Users
      case 'user:get':           return await slackPost('users.info', { user: parameters.userId }, credentials);
      case 'user:getAll':        return await slackPost('users.list', {}, credentials);
      case 'user:getStatus':     return await getUserStatus(parameters, credentials);
      case 'user:updateProfile': return await slackPost('users.profile.set', { profile: parameters.profile || {} }, credentials);

      // Files
      case 'file:get':    return await slackPost('files.info', { file: parameters.fileId }, credentials);
      case 'file:getAll': return await slackPost('files.list', { count: parameters.limit || 50 }, credentials);
      case 'file:upload': return await uploadFile(parameters, credentials);

      // Reactions
      case 'reaction:add':    return await slackPost('reactions.add', { channel: parameters.channelId, timestamp: parameters.timestamp, name: parameters.emojiName }, credentials);
      case 'reaction:get':    return await slackPost('reactions.get', { channel: parameters.channelId, timestamp: parameters.timestamp }, credentials);
      case 'reaction:remove': return await slackPost('reactions.remove', { channel: parameters.channelId, timestamp: parameters.timestamp, name: parameters.emojiName }, credentials);

      // Stars
      case 'star:add':    return await slackPost('stars.add', { channel: parameters.channelId, timestamp: parameters.timestamp }, credentials);
      case 'star:delete': return await slackPost('stars.remove', { channel: parameters.channelId, timestamp: parameters.timestamp }, credentials);
      case 'star:getAll': return await slackPost('stars.list', { count: parameters.limit || 50 }, credentials);

      // User Groups
      case 'userGroup:create':  return await slackPost('usergroups.create', { name: parameters.name, handle: parameters.handle }, credentials);
      case 'userGroup:disable': return await slackPost('usergroups.disable', { usergroup: parameters.userGroupId }, credentials);
      case 'userGroup:enable':  return await slackPost('usergroups.enable', { usergroup: parameters.userGroupId }, credentials);
      case 'userGroup:getAll':  return await slackPost('usergroups.list', {}, credentials);
      case 'userGroup:update':  return await slackPost('usergroups.update', { usergroup: parameters.userGroupId, ...parameters.updateFields }, credentials);

      // User Profile
      case 'userProfile:get':    return await slackPost('users.profile.get', {}, credentials);
      case 'userProfile:update': return await slackPost('users.profile.set', { profile: parameters.profile || {} }, credentials);

      // Trigger
      case 'trigger:webhook': return await handleWebhook(parameters);

      default:
        return { success: false, error: `Slack: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await slackPost('auth.test', {}, credentials);
      return res.success ? { success: true } : res;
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

async function slackPost(method: string, body: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${SLACK_API}/${method}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getToken(creds)}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (!data.ok) return { success: false, error: `Slack ${method}: ${data.error || JSON.stringify(data)}` };
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Slack request failed: ${error.message}` };
  }
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.channelId) return { success: false, error: 'channelId is required' };

  const body: any = { channel: params.channelId };
  const msgType = params.messageType || 'text';
  const options = params.options || {};

  if (msgType === 'text') {
    body.text = params.text || '';
  } else if (msgType === 'block') {
    body.blocks = typeof params.blocksJson === 'string' ? JSON.parse(params.blocksJson) : params.blocksJson;
    body.text = params.text || '';
  } else if (msgType === 'attachment') {
    body.attachments = typeof params.attachmentsJson === 'string' ? JSON.parse(params.attachmentsJson) : params.attachmentsJson;
  }

  // Apply options
  for (const [k, v] of Object.entries(options)) {
    if (v !== '' && v !== undefined) body[k] = v;
  }

  return slackPost('chat.postMessage', body, creds);
}

async function getMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.channelId) return { success: false, error: 'channelId is required' };

  const limit = params.returnAll ? 1000 : (params.limit || 50);
  const allMessages: any[] = [];
  let cursor: string | undefined;

  while (allMessages.length < limit) {
    const body: any = { channel: params.channelId, limit: Math.min(limit - allMessages.length, 200) };
    if (cursor) body.cursor = cursor;

    const result = await slackPost('conversations.history', body, creds);
    if (!result.success) return result;

    const messages = result.data?.messages || [];
    allMessages.push(...messages);

    cursor = result.data?.response_metadata?.next_cursor;
    if (!cursor || !params.returnAll) break;
  }

  return { success: true, data: allMessages, meta: { total: allMessages.length } };
}

async function searchMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };
  const limit = params.returnAll ? 100 : (params.limit || 50);
  return slackPost('search.messages', { query: params.query, count: limit }, creds);
}

async function getChannels(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const allChannels: any[] = [];
  let cursor: string | undefined;

  while (true) {
    const body: any = { limit: 200, types: 'public_channel,private_channel' };
    if (cursor) body.cursor = cursor;

    const result = await slackPost('conversations.list', body, creds);
    if (!result.success) return result;

    allChannels.push(...(result.data?.channels || []));
    cursor = result.data?.response_metadata?.next_cursor;
    if (!cursor) break;
  }

  return { success: true, data: allChannels, meta: { total: allChannels.length } };
}

async function getUserStatus(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.userId) return { success: false, error: 'userId is required' };
  const result = await slackPost('users.info', { user: params.userId }, creds);
  if (!result.success) return result;
  const profile = result.data?.user?.profile || {};
  return { success: true, data: { status_text: profile.status_text, status_emoji: profile.status_emoji, status_expiration: profile.status_expiration } };
}

async function uploadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.channelId) return { success: false, error: 'channelId is required' };
  // File upload via API requires multipart — for now, delegate to simpler endpoint
  return slackPost('files.upload', {
    channels: params.channelId,
    content: params.fileContent || params.content || '',
    filename: params.filename || 'file.txt',
    title: params.title || '',
  }, creds);
}

// ============================================================================
// TRIGGER: WEBHOOK
// ============================================================================

async function handleWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  // Slack URL verification challenge
  if (body.type === 'url_verification') {
    return { success: true, data: { challenge: body.challenge } };
  }

  return {
    success: true,
    data: body.event || body,
    meta: {
      type: 'trigger',
      event: body.event?.type || body.type || 'unknown',
      teamId: body.team_id,
    },
  };
}