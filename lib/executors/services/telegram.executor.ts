// lib/executors/services/telegram.executor.ts
// ============================================================================
// Telegram Executor — messages, chats, files, callbacks + webhook trigger
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const TG_API = 'https://api.telegram.org/bot';

export const telegramExecutor: ServiceExecutor = {
  name: 'Telegram',

  supportedOperations: [
    'message:sendMessage', 'message:editMessageText', 'message:deleteMessage',
    'message:pinChatMessage', 'message:unpinChatMessage',
    'message:sendPhoto', 'message:sendDocument', 'message:sendAudio', 'message:sendVideo',
    'message:sendAnimation', 'message:sendSticker', 'message:sendLocation',
    'message:sendMediaGroup', 'message:sendChatAction',
    'chat:get', 'chat:administrators', 'chat:member', 'chat:leave', 'chat:setDescription', 'chat:setTitle',
    'callback:answerQuery', 'callback:answerInlineQuery',
    'file:get',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    // Message sends — workflow alerts/notifications (pattern dominante)
    'message:sendMessage':    'outbound',
    'message:sendPhoto':      'outbound',
    'message:sendDocument':   'outbound',
    'message:sendAudio':      'outbound',
    'message:sendVideo':      'outbound',
    'message:sendAnimation':  'outbound',
    'message:sendSticker':    'outbound',
    'message:sendLocation':   'outbound',
    'message:sendMediaGroup': 'outbound',

    // Message edit — workflow updates previous notifications
    'message:editMessageText': 'outbound',

    // Callback responses — bot UX pattern (answer inline buttons)
    'callback:answerQuery':       'outbound',
    'callback:answerInlineQuery': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Messages
      case 'message:sendMessage':       return await sendMessage(parameters, credentials);
      case 'message:editMessageText':   return await tgCall('editMessageText', { chat_id: parameters.chatId, message_id: parameters.messageId, text: parameters.text, ...(parameters.additionalFields || {}) }, credentials);
      case 'message:deleteMessage':     return await tgCall('deleteMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:pinChatMessage':    return await tgCall('pinChatMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:unpinChatMessage':  return await tgCall('unpinChatMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:sendPhoto':         return await sendMedia('sendPhoto', 'photo', parameters, credentials);
      case 'message:sendDocument':      return await sendMedia('sendDocument', 'document', parameters, credentials);
      case 'message:sendAudio':         return await sendMedia('sendAudio', 'audio', parameters, credentials);
      case 'message:sendVideo':         return await sendMedia('sendVideo', 'video', parameters, credentials);
      case 'message:sendAnimation':     return await sendMedia('sendAnimation', 'animation', parameters, credentials);
      case 'message:sendSticker':       return await sendMedia('sendSticker', 'sticker', parameters, credentials);
      case 'message:sendLocation':      return await tgCall('sendLocation', { chat_id: parameters.chatId, latitude: parameters.latitude, longitude: parameters.longitude, ...(parameters.additionalFields || {}) }, credentials);
      case 'message:sendMediaGroup':    return await tgCall('sendMediaGroup', { chat_id: parameters.chatId, media: parameters.media || [] }, credentials);
      case 'message:sendChatAction':    return await tgCall('sendChatAction', { chat_id: parameters.chatId, action: parameters.action || 'typing' }, credentials);

      // Chat
      case 'chat:get':             return await tgCall('getChat', { chat_id: parameters.chatId }, credentials);
      case 'chat:administrators':  return await tgCall('getChatAdministrators', { chat_id: parameters.chatId }, credentials);
      case 'chat:member':          return await tgCall('getChatMember', { chat_id: parameters.chatId, user_id: parameters.userId }, credentials);
      case 'chat:leave':           return await tgCall('leaveChat', { chat_id: parameters.chatId }, credentials);
      case 'chat:setDescription':  return await tgCall('setChatDescription', { chat_id: parameters.chatId, description: parameters.description }, credentials);
      case 'chat:setTitle':        return await tgCall('setChatTitle', { chat_id: parameters.chatId, title: parameters.title }, credentials);

      // Callback
      case 'callback:answerQuery':       return await tgCall('answerCallbackQuery', { callback_query_id: parameters.callbackQueryId, text: parameters.text }, credentials);
      case 'callback:answerInlineQuery': return await tgCall('answerInlineQuery', { inline_query_id: parameters.inlineQueryId, results: parameters.results || [] }, credentials);

      // File
      case 'file:get': return await getFile(parameters, credentials);

      // Trigger
      case 'trigger:webhook': return await handleWebhook(parameters);

      default:
        return { success: false, error: `Telegram: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await tgCall('getMe', {}, credentials);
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

async function tgCall(method: string, body: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${TG_API}${getToken(creds)}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) return { success: false, error: `Telegram ${method}: ${data.description || JSON.stringify(data)}` };
    return { success: true, data: data.result };
  } catch (error: any) {
    return { success: false, error: `Telegram request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.chatId) return { success: false, error: 'chatId is required' };
  if (!params.text) return { success: false, error: 'text is required' };

  const additional = params.additionalFields || {};
  const body: any = { chat_id: params.chatId, text: params.text };
  if (additional.parse_mode) body.parse_mode = additional.parse_mode;
  if (additional.disable_web_page_preview) body.disable_web_page_preview = true;
  if (additional.disable_notification) body.disable_notification = true;
  if (additional.reply_to_message_id) body.reply_to_message_id = additional.reply_to_message_id;
  if (additional.message_thread_id) body.message_thread_id = additional.message_thread_id;

  return tgCall('sendMessage', body, creds);
}

async function sendMedia(method: string, mediaKey: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.chatId) return { success: false, error: 'chatId is required' };

  const additional = params.additionalFields || {};
  const body: any = { chat_id: params.chatId };

  // File URL or file_id
  body[mediaKey] = params.file || params.fileId || params.url || '';

  if (additional.caption) body.caption = additional.caption;
  if (additional.parse_mode) body.parse_mode = additional.parse_mode;
  if (additional.disable_notification) body.disable_notification = true;
  if (additional.reply_to_message_id) body.reply_to_message_id = additional.reply_to_message_id;

  return tgCall(method, body, creds);
}

async function getFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.fileId) return { success: false, error: 'fileId is required' };

  const result = await tgCall('getFile', { file_id: params.fileId }, creds);
  if (!result.success) return result;

  const filePath = result.data?.file_path;
  if (filePath && params.download) {
    const downloadUrl = `https://api.telegram.org/file/bot${getToken(creds)}/${filePath}`;
    return { success: true, data: { ...result.data, downloadUrl } };
  }

  return result;
}

async function handleWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;
  const updateType = body.message ? 'message'
    : body.edited_message ? 'edited_message'
    : body.channel_post ? 'channel_post'
    : body.callback_query ? 'callback_query'
    : body.inline_query ? 'inline_query'
    : body.poll ? 'poll'
    : 'unknown';

  return {
    success: true,
    data: body,
    meta: { type: 'trigger', event: updateType, updateId: body.update_id },
  };
}
