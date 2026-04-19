// ═══════════════════════════════════════════════════════════════════
// templates/telegram.ts — Connector template for Telegram
//
// 23 actions across four resources — Message, Chat, Callback, File —
// via Telegram Bot API.  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
//
// Ontology fit: Telegram is a delivery channel for bot notifications
// and command-response flows.  Messages are MEDIUM, not entity —
// drive workflow effects (notify, alert, prompt), don't populate
// OTs.  Entity value concentrates on Chat (group/channel metadata)
// and ChatMember (roster/roles).  Inbound updates are webhook-driven
// and live in the trigger adapter, not in this action surface.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const telegramTemplate: ConnectorTemplate = {
  service: 'telegram',
  displayName: 'Telegram',
  description: 'Send messages, media and location pings, manage chats and respond to bot callbacks via Telegram Bot API — delivery channel for ontology-driven bot workflows',
  category: 'communication',
  nodeNameForIcon: 'telegram',

  actions: [
    // ─────────────────────────────────────────────────────────
    // MESSAGE — medium, not entity (capture message_id only for follow-up ops)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'message',
      operation: 'sendMessage',
      displayName: 'Send Message',
      description: 'Post a text message to a chat — add input columns for chatId/text/parse_mode, output columns to capture message_id/date when the workflow needs to edit or delete later. For simple notifications treat as write-only',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'editMessageText',
      displayName: 'Edit Message Text',
      description: 'Edit the text of an existing message — add input columns for chatId/messageId/text, output columns to capture the refreshed message',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'deleteMessage',
      displayName: 'Delete Message',
      description: 'Delete a message by chatId + messageId — add input columns to drive ids from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'pinChatMessage',
      displayName: 'Pin Chat Message',
      description: 'Pin a message to the top of a chat — add input columns for chatId/messageId',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'unpinChatMessage',
      displayName: 'Unpin Chat Message',
      description: 'Unpin a previously pinned message — add input columns for chatId/messageId',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendPhoto',
      displayName: 'Send Photo',
      description: 'Send a photo by URL or file_id — add input columns for chatId/file/caption, output columns to capture message_id and the returned photo file_id for later reuse',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendDocument',
      displayName: 'Send Document',
      description: 'Send a document by URL or file_id — add input columns for chatId/file/caption, output columns to capture message_id and the returned document file_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendAudio',
      displayName: 'Send Audio',
      description: 'Send an audio file by URL or file_id — add input columns for chatId/file/caption, output columns to capture message_id and the returned audio file_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendVideo',
      displayName: 'Send Video',
      description: 'Send a video by URL or file_id — add input columns for chatId/file/caption, output columns to capture message_id and the returned video file_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendAnimation',
      displayName: 'Send Animation',
      description: 'Send a GIF/animation by URL or file_id — add input columns for chatId/file/caption, output columns to capture message_id and animation file_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendSticker',
      displayName: 'Send Sticker',
      description: 'Send a sticker by file_id or URL — add input columns for chatId/file, output columns to capture message_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendLocation',
      displayName: 'Send Location',
      description: 'Post a geographic point (lat/lng) to a chat — add input columns for chatId/latitude/longitude, output columns to capture message_id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendMediaGroup',
      displayName: 'Send Media Group',
      description: 'Send an album of up to 10 photos/videos in one message — add input columns for chatId/media (array of {type, media, caption}). Output columns return the array of created messages',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendChatAction',
      displayName: 'Send Chat Action',
      description: 'Broadcast a transient action indicator (typing, upload_photo, etc.) — add input columns for chatId/action. Fire-and-forget, no meaningful return',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHAT — group/channel metadata (modest entity value)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'chat',
      operation: 'get',
      displayName: 'Get Chat',
      description: 'Fetch a single chat by chatId (numeric Id or @channelname) — add output columns for id/type/title/description/member_count for a chat-directory OT',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'chat',
      operation: 'administrators',
      displayName: 'Get Chat Administrators',
      description: 'List administrators of a chat — add output columns for user.id/user.username/status/custom_title to feed a chat-governance OT',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'chat',
      operation: 'member',
      displayName: 'Get Chat Member',
      description: 'Fetch a single member by chatId + userId — add output columns for status/custom_title/until_date for membership-state tracking',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'chat',
      operation: 'leave',
      displayName: 'Leave Chat',
      description: 'Remove the bot from a chat — add input columns to drive chatId from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'chat',
      operation: 'setDescription',
      displayName: 'Set Chat Description',
      description: 'Update the description of a group/channel — add input columns for chatId/description',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'chat',
      operation: 'setTitle',
      displayName: 'Set Chat Title',
      description: 'Rename a group/channel — add input columns for chatId/title',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CALLBACK — bot interaction responses
    // ─────────────────────────────────────────────────────────

    {
      resource: 'callback',
      operation: 'answerQuery',
      displayName: 'Answer Callback Query',
      description: 'Reply to a button-press callback with a toast/alert — add input columns for callbackQueryId/text. Must be answered within 15s of the trigger firing',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'callback',
      operation: 'answerInlineQuery',
      displayName: 'Answer Inline Query',
      description: 'Respond to an @bot inline query with a results array — add input columns for inlineQueryId/results. Used for bot autocomplete-style UX',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FILE — attachment metadata + download URL
    // ─────────────────────────────────────────────────────────

    {
      resource: 'file',
      operation: 'get',
      displayName: 'Get File',
      description: 'Resolve a file_id to its metadata and (optionally) a time-limited download URL — add input columns for fileId/download, output columns for file_path/file_size/downloadUrl',
      direction: 'read',
      fields: [],
    },
  ],
};
