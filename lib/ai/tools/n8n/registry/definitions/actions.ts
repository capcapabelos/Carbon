// lib/n8n/registry/definitions/actions.ts
// Definiciones de nodos de Acción basados en n8n

import type { INodeTypeDescription } from '../../types';
import { NodeConnectionTypes } from '../../types';

// ============================================================================
// HTTP REQUEST
// ============================================================================

export const httpRequest: INodeTypeDescription = {
  displayName: 'HTTP Request',
  name: 'n8n-nodes-base.httpRequest',
  icon: 'file:httprequest.svg',
  iconColor: 'blue',
  group: ['output'],
  description: 'Makes an HTTP request and returns the response data',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/',
  version: [1, 2, 3, 4, 4.1, 4.2],
  defaults: {
    name: 'HTTP Request',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  credentials: [
    {
      name: 'httpBasicAuth',
      displayOptions: {
        show: {
          authentication: ['basicAuth'],
        },
      },
    },
    {
      name: 'httpHeaderAuth',
      displayOptions: {
        show: {
          authentication: ['headerAuth'],
        },
      },
    },
    {
      name: 'oAuth2Api',
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Method',
      name: 'method',
      type: 'options',
      default: 'GET',
      options: [
        { name: 'DELETE', value: 'DELETE' },
        { name: 'GET', value: 'GET' },
        { name: 'HEAD', value: 'HEAD' },
        { name: 'OPTIONS', value: 'OPTIONS' },
        { name: 'PATCH', value: 'PATCH' },
        { name: 'POST', value: 'POST' },
        { name: 'PUT', value: 'PUT' },
      ],
      description: 'The HTTP method to use',
    },
    {
      displayName: 'URL',
      name: 'url',
      type: 'string',
      default: '',
      placeholder: 'https://api.example.com/endpoint',
      required: true,
      description: 'The URL to make the request to',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      default: 'none',
      options: [
        { name: 'None', value: 'none' },
        { name: 'Basic Auth', value: 'basicAuth' },
        { name: 'Header Auth', value: 'headerAuth' },
        { name: 'OAuth2', value: 'oAuth2' },
      ],
    },
    {
      displayName: 'Send Query Parameters',
      name: 'sendQuery',
      type: 'boolean',
      default: false,
    },
    {
      displayName: 'Query Parameters',
      name: 'queryParameters',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          sendQuery: [true],
        },
      },
      default: {},
      options: [
        {
          name: 'parameters',
          displayName: 'Parameter',
          values: [
            {
              displayName: 'Name',
              name: 'name',
              type: 'string',
              default: '',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Send Headers',
      name: 'sendHeaders',
      type: 'boolean',
      default: false,
    },
    {
      displayName: 'Send Body',
      name: 'sendBody',
      type: 'boolean',
      default: false,
      displayOptions: {
        hide: {
          method: ['GET', 'HEAD'],
        },
      },
    },
    {
      displayName: 'Body Content Type',
      name: 'contentType',
      type: 'options',
      displayOptions: {
        show: {
          sendBody: [true],
        },
      },
      default: 'json',
      options: [
        { name: 'JSON', value: 'json' },
        { name: 'Form Data', value: 'multipart-form-data' },
        { name: 'Form URL Encoded', value: 'form-urlencoded' },
        { name: 'Raw', value: 'raw' },
      ],
    },
    {
      displayName: 'Body',
      name: 'body',
      type: 'json',
      displayOptions: {
        show: {
          sendBody: [true],
          contentType: ['json'],
        },
      },
      default: '{}',
    },
  ],
  codex: {
    categories: ['Core Nodes', 'Development'],
    subcategories: {
      'Core Nodes': ['Helpers'],
    },
    alias: ['api', 'request', 'fetch', 'curl', 'rest'],
  },
};

// ============================================================================
// SLACK
// ============================================================================

export const slack: INodeTypeDescription = {
  displayName: 'Slack',
  name: 'n8n-nodes-base.slack',
  icon: 'file:slack.svg',
  iconColor: 'dark-blue',
  group: ['output'],
  description: 'Send messages and interact with Slack',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.slack/',
  version: [1, 2, 2.1, 2.2],
  defaults: {
    name: 'Slack',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  credentials: [
    {
      name: 'slackApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'slackOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      default: 'oAuth2',
      options: [
        { name: 'OAuth2', value: 'oAuth2' },
        { name: 'Access Token', value: 'accessToken' },
      ],
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      default: 'message',
      options: [
        { name: 'Channel', value: 'channel' },
        { name: 'File', value: 'file' },
        { name: 'Message', value: 'message' },
        { name: 'Reaction', value: 'reaction' },
        { name: 'Star', value: 'star' },
        { name: 'User', value: 'user' },
        { name: 'User Profile', value: 'userProfile' },
      ],
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      default: 'post',
      options: [
        { name: 'Delete', value: 'delete' },
        { name: 'Get Permalink', value: 'getPermalink' },
        { name: 'Search', value: 'search' },
        { name: 'Send', value: 'post' },
        { name: 'Update', value: 'update' },
      ],
    },
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['post'],
        },
      },
      description: 'The channel to send the message to',
    },
    {
      displayName: 'Message Text',
      name: 'text',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['post'],
        },
      },
      description: 'The text of the message to send',
    },
    {
      displayName: 'Options',
      name: 'otherOptions',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['post'],
        },
      },
      options: [
        {
          displayName: 'Thread ID',
          name: 'thread_ts',
          type: 'string',
          default: '',
          description: 'Reply to a thread',
        },
        {
          displayName: 'Send as User',
          name: 'as_user',
          type: 'boolean',
          default: false,
        },
        {
          displayName: 'Unfurl Links',
          name: 'unfurl_links',
          type: 'boolean',
          default: true,
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Team Messaging'],
    },
    alias: ['message', 'chat', 'team'],
  },
};

// ============================================================================
// GMAIL
// ============================================================================

export const gmail: INodeTypeDescription = {
  displayName: 'Gmail',
  name: 'n8n-nodes-base.gmail',
  icon: 'file:gmail.svg',
  iconColor: 'red',
  group: ['output'],
  description: 'Send and manage emails with Gmail',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.gmail/',
  version: [1, 2, 2.1],
  defaults: {
    name: 'Gmail',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  credentials: [
    {
      name: 'gmailOAuth2',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      default: 'message',
      options: [
        { name: 'Draft', value: 'draft' },
        { name: 'Label', value: 'label' },
        { name: 'Message', value: 'message' },
        { name: 'Thread', value: 'thread' },
      ],
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      default: 'send',
      options: [
        { name: 'Add Label', value: 'addLabels' },
        { name: 'Delete', value: 'delete' },
        { name: 'Get', value: 'get' },
        { name: 'Get Many', value: 'getAll' },
        { name: 'Mark as Read', value: 'markAsRead' },
        { name: 'Mark as Unread', value: 'markAsUnread' },
        { name: 'Remove Label', value: 'removeLabels' },
        { name: 'Reply', value: 'reply' },
        { name: 'Send', value: 'send' },
      ],
    },
    {
      displayName: 'To',
      name: 'toList',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'Email addresses of recipients',
    },
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
    },
    {
      displayName: 'Email Type',
      name: 'emailType',
      type: 'options',
      default: 'text',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      options: [
        { name: 'Text', value: 'text' },
        { name: 'HTML', value: 'html' },
      ],
    },
    {
      displayName: 'Message',
      name: 'message',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      typeOptions: {
        rows: 5,
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      options: [
        {
          displayName: 'CC',
          name: 'ccList',
          type: 'string',
          default: '',
        },
        {
          displayName: 'BCC',
          name: 'bccList',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Attachments',
          name: 'attachmentsUi',
          type: 'fixedCollection',
          default: {},
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'mail', 'google'],
  },
};

// ============================================================================
// TELEGRAM
// ============================================================================

export const telegram: INodeTypeDescription = {
  displayName: 'Telegram',
  name: 'n8n-nodes-base.telegram',
  icon: 'file:telegram.svg',
  iconColor: 'blue',
  group: ['output'],
  description: 'Send messages and interact with Telegram',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.telegram/',
  version: [1, 1.1, 1.2],
  defaults: {
    name: 'Telegram',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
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
      default: 'message',
      options: [
        { name: 'Callback', value: 'callback' },
        { name: 'Chat', value: 'chat' },
        { name: 'File', value: 'file' },
        { name: 'Message', value: 'message' },
      ],
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      default: 'sendMessage',
      options: [
        { name: 'Delete Chat Message', value: 'deleteMessage' },
        { name: 'Edit Message Text', value: 'editMessageText' },
        { name: 'Pin Chat Message', value: 'pinChatMessage' },
        { name: 'Send Animation', value: 'sendAnimation' },
        { name: 'Send Audio', value: 'sendAudio' },
        { name: 'Send Chat Action', value: 'sendChatAction' },
        { name: 'Send Document', value: 'sendDocument' },
        { name: 'Send Location', value: 'sendLocation' },
        { name: 'Send Media Group', value: 'sendMediaGroup' },
        { name: 'Send Message', value: 'sendMessage' },
        { name: 'Send Photo', value: 'sendPhoto' },
        { name: 'Send Sticker', value: 'sendSticker' },
        { name: 'Send Video', value: 'sendVideo' },
        { name: 'Unpin Chat Message', value: 'unpinChatMessage' },
      ],
    },
    {
      displayName: 'Chat ID',
      name: 'chatId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      description: 'Unique identifier for the target chat',
    },
    {
      displayName: 'Text',
      name: 'text',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['sendMessage'],
        },
      },
      description: 'Text of the message to be sent',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['sendMessage'],
        },
      },
      options: [
        {
          displayName: 'Parse Mode',
          name: 'parse_mode',
          type: 'options',
          default: 'none',
          options: [
            { name: 'None', value: 'none' },
            { name: 'HTML', value: 'HTML' },
            { name: 'Markdown', value: 'Markdown' },
            { name: 'MarkdownV2', value: 'MarkdownV2' },
          ],
        },
        {
          displayName: 'Disable Notification',
          name: 'disable_notification',
          type: 'boolean',
          default: false,
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Team Messaging'],
    },
    alias: ['chat', 'message', 'bot'],
  },
};

// ============================================================================
// DISCORD
// ============================================================================

export const discord: INodeTypeDescription = {
  displayName: 'Discord',
  name: 'n8n-nodes-base.discord',
  icon: 'file:discord.svg',
  iconColor: 'purple',
  group: ['output'],
  description: 'Send messages to Discord channels and manage servers',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.discord/',
  version: [1, 2],
  defaults: {
    name: 'Discord',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  credentials: [
    {
      name: 'discordBotApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['botToken'],
        },
      },
    },
    {
      name: 'discordWebhookApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['webhook'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      default: 'botToken',
      options: [
        { name: 'Bot Token', value: 'botToken' },
        { name: 'Webhook', value: 'webhook' },
      ],
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      default: 'message',
      options: [
        { name: 'Channel', value: 'channel' },
        { name: 'Message', value: 'message' },
        { name: 'Member', value: 'member' },
      ],
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      default: 'send',
      options: [
        { name: 'Delete', value: 'delete' },
        { name: 'Get', value: 'get' },
        { name: 'Get Many', value: 'getAll' },
        { name: 'Send', value: 'send' },
      ],
    },
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          authentication: ['botToken'],
        },
      },
    },
    {
      displayName: 'Content',
      name: 'content',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'The message content to send',
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Team Messaging'],
    },
    alias: ['chat', 'message', 'gaming'],
  },
};

// ============================================================================
// EXPORTS
// ============================================================================

export const actionNodes: INodeTypeDescription[] = [
  httpRequest,
  slack,
  gmail,
  telegram,
  discord,
];