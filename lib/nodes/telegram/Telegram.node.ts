// lib/nodes/telegram/Telegram.node.ts

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const telegramNode: INodeTypeDescription = {
  displayName: 'Telegram',
  name: 'n8n-nodes-base.telegram',
  icon: 'file:telegram.svg',
  group: ['output'],
  version: [1, 1.1, 1.2],
  defaultVersion: 1.2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to Telegram',
  defaults: {
    name: 'Telegram',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'telegramApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Chat', value: 'chat' },
        { name: 'Callback', value: 'callback' },
        { name: 'File', value: 'file' },
        { name: 'Message', value: 'message' },
      ],
      default: 'message',
    },
    // Chat Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['chat'] },
      },
      options: [
        { name: 'Get', value: 'get', description: 'Get up to date information about a chat', action: 'Get a chat' },
        { name: 'Get Administrators', value: 'administrators', description: 'Get the Administrators of a chat', action: 'Get all administrators in a chat' },
        { name: 'Get Member', value: 'member', description: 'Get the member of a chat', action: 'Get a member in a chat' },
        { name: 'Leave', value: 'leave', description: 'Leave a group, supergroup or channel', action: 'Leave a chat' },
        { name: 'Set Description', value: 'setDescription', description: 'Set the description of a chat', action: 'Set description on a chat' },
        { name: 'Set Title', value: 'setTitle', description: 'Set the title of a chat', action: 'Set a title on a chat' },
      ],
      default: 'get',
    },
    // Callback Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['callback'] },
      },
      options: [
        { name: 'Answer Query', value: 'answerQuery', description: 'Send answer to callback query sent from inline keyboard', action: 'Answer Query a callback' },
        { name: 'Answer Inline Query', value: 'answerInlineQuery', description: 'Send answer to callback query sent from inline bot', action: 'Answer an inline query callback' },
      ],
      default: 'answerQuery',
    },
    // File Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['file'] },
      },
      options: [
        { name: 'Get', value: 'get', description: 'Get a file', action: 'Get a file' },
      ],
      default: 'get',
    },
    // Message Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['message'] },
      },
      options: [
        { name: 'Delete Chat Message', value: 'deleteMessage', description: 'Delete a chat message', action: 'Delete a chat message' },
        { name: 'Edit Message Text', value: 'editMessageText', description: 'Edit a text message', action: 'Edit a text message' },
        { name: 'Pin Chat Message', value: 'pinChatMessage', description: 'Pin a chat message', action: 'Pin a chat message' },
        { name: 'Send Animation', value: 'sendAnimation', description: 'Send an animated file', action: 'Send an animated file' },
        { name: 'Send Audio', value: 'sendAudio', description: 'Send a audio file', action: 'Send an audio file' },
        { name: 'Send Chat Action', value: 'sendChatAction', description: 'Send a chat action', action: 'Send a chat action' },
        { name: 'Send Document', value: 'sendDocument', description: 'Send a document', action: 'Send a document' },
        { name: 'Send Location', value: 'sendLocation', description: 'Send a location', action: 'Send a location' },
        { name: 'Send Media Group', value: 'sendMediaGroup', description: 'Send group of photos or videos to album', action: 'Send a media group message' },
        { name: 'Send Message', value: 'sendMessage', description: 'Send a text message', action: 'Send a text message' },
        { name: 'Send Photo', value: 'sendPhoto', description: 'Send a photo', action: 'Send a photo message' },
        { name: 'Send Sticker', value: 'sendSticker', description: 'Send a sticker', action: 'Send a sticker' },
        { name: 'Send Video', value: 'sendVideo', description: 'Send a video', action: 'Send a video' },
        { name: 'Unpin Chat Message', value: 'unpinChatMessage', description: 'Unpin a chat message', action: 'Unpin a chat message' },
      ],
      default: 'sendMessage',
    },
    // Chat ID
    {
      displayName: 'Chat ID',
      name: 'chatId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: [
            'administrators', 'deleteMessage', 'get', 'leave', 'member',
            'pinChatMessage', 'setDescription', 'setTitle', 'sendAnimation',
            'sendAudio', 'sendChatAction', 'sendDocument', 'sendLocation',
            'sendMessage', 'sendMediaGroup', 'sendPhoto', 'sendSticker',
            'sendVideo', 'unpinChatMessage',
          ],
          resource: ['chat', 'message'],
        },
      },
      description: 'Unique identifier for the target chat or username. To find your chat ID ask @get_id_bot',
    },
    // Text (for sendMessage)
    {
      displayName: 'Text',
      name: 'text',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          operation: ['editMessageText', 'sendMessage'],
          resource: ['message'],
        },
      },
      description: 'Text of the message to be sent',
    },
    // Message ID
    {
      displayName: 'Message ID',
      name: 'messageId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['deleteMessage', 'pinChatMessage', 'unpinChatMessage'],
          resource: ['message'],
        },
      },
      description: 'Unique identifier of the message',
    },
    // File ID
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['get'],
          resource: ['file'],
        },
      },
      description: 'The ID of the file',
    },
    // Download option
    {
      displayName: 'Download',
      name: 'download',
      type: 'boolean',
      default: true,
      displayOptions: {
        show: {
          operation: ['get'],
          resource: ['file'],
        },
      },
      description: 'Whether to download the file',
    },
    // Binary Data
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      required: true,
      displayOptions: {
        show: {
          operation: ['sendAnimation', 'sendAudio', 'sendDocument', 'sendPhoto', 'sendVideo', 'sendSticker'],
          resource: ['message'],
        },
      },
      description: 'Whether the data to upload should be taken from binary field',
    },
    // Binary Property Name
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      displayOptions: {
        show: {
          operation: ['sendAnimation', 'sendAudio', 'sendDocument', 'sendPhoto', 'sendVideo', 'sendSticker'],
          resource: ['message'],
          binaryData: [true],
        },
      },
      description: 'Name of the binary property that contains the data to upload',
    },
    // File URL (when not binary)
    {
      displayName: 'Photo',
      name: 'file',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['sendPhoto'],
          resource: ['message'],
          binaryData: [false],
        },
      },
      description: 'Photo to send. Pass a file_id or an HTTP URL',
    },
    // Reply Markup
    {
      displayName: 'Reply Markup',
      name: 'replyMarkup',
      type: 'options',
      displayOptions: {
        show: {
          operation: ['sendAnimation', 'sendDocument', 'sendMessage', 'sendPhoto', 'sendSticker', 'sendVideo', 'sendAudio', 'sendLocation'],
          resource: ['message'],
        },
      },
      options: [
        { name: 'Force Reply', value: 'forceReply' },
        { name: 'Inline Keyboard', value: 'inlineKeyboard' },
        { name: 'None', value: 'none' },
        { name: 'Reply Keyboard', value: 'replyKeyboard' },
        { name: 'Reply Keyboard Remove', value: 'replyKeyboardRemove' },
      ],
      default: 'none',
      description: 'Additional interface options',
    },
    // Additional Fields
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['editMessageText', 'sendAnimation', 'sendAudio', 'sendDocument', 'sendLocation', 'sendMessage', 'sendMediaGroup', 'sendPhoto', 'sendSticker', 'sendVideo'],
          resource: ['message'],
        },
      },
      options: [
        {
          displayName: 'Caption',
          name: 'caption',
          type: 'string',
          displayOptions: {
            show: { '/operation': ['sendAnimation', 'sendAudio', 'sendDocument', 'sendPhoto', 'sendVideo'] },
          },
          default: '',
          description: 'Caption text to set, 0-1024 characters',
        },
        {
          displayName: 'Disable Notification',
          name: 'disable_notification',
          type: 'boolean',
          default: false,
          description: 'Whether to send the message silently',
        },
        {
          displayName: 'Disable WebPage Preview',
          name: 'disable_web_page_preview',
          type: 'boolean',
          displayOptions: {
            show: { '/operation': ['editMessageText', 'sendMessage'] },
          },
          default: false,
          description: 'Whether to disable link previews for links in this message',
        },
        {
          displayName: 'Parse Mode',
          name: 'parse_mode',
          type: 'options',
          options: [
            { name: 'Markdown (Legacy)', value: 'Markdown' },
            { name: 'MarkdownV2', value: 'MarkdownV2' },
            { name: 'HTML', value: 'HTML' },
          ],
          displayOptions: {
            show: { '/operation': ['editMessageText', 'sendAnimation', 'sendAudio', 'sendMessage', 'sendPhoto', 'sendVideo', 'sendDocument'] },
          },
          default: 'HTML',
          description: 'How to parse the text',
        },
        {
          displayName: 'Reply To Message ID',
          name: 'reply_to_message_id',
          type: 'number',
          default: 0,
          description: 'If the message is a reply, ID of the original message',
        },
        {
          displayName: 'Message Thread ID',
          name: 'message_thread_id',
          type: 'number',
          default: 0,
          description: 'The unique identifier of the forum topic',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication', 'HITL'],
    subcategories: {
      HITL: ['Human in the Loop'],
    },
    alias: ['human', 'form', 'wait', 'hitl', 'approval', 'bot'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.telegram/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/telegram/' },
      ],
    },
  },
};

export default telegramNode;