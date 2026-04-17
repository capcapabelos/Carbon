// lib/nodes/discord/Discord.node.ts
// Definición completa del nodo Discord para n8n
// v2.0: Campos simplificados (string en vez de resourceLocator)

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const discordIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNTYiIGhlaWdodD0iMTk5IiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWlkWU1pZCI+PHBhdGggZmlsbD0iIzU4NjVGMiIgZD0iTTIxNi44NTYgMTYuNTk3QTIwOC41IDIwOC41IDAgMCAwIDE2NC4wNDIgMGMtMi4yNzUgNC4xMTMtNC45MzMgOS42NDUtNi43NjYgMTQuMDQ2cS0yOS41MzgtNC40NDItNTguNTMzIDBjLTEuODMyLTQuNC00LjU1LTkuOTMzLTYuODQ2LTE0LjA0NmEyMDcuOCAyMDcuOCAwIDAgMC01Mi44NTUgMTYuNjM4QzUuNjE4IDY3LjE0Ny0zLjQ0MyAxMTYuNCAxLjA4NyAxNjQuOTU2YzIyLjE2OSAxNi41NTUgNDMuNjUzIDI2LjYxMiA2NC43NzUgMzMuMTkzQTE2MSAxNjEgMCAwIDAgNzkuNzM1IDE3NS4zYTEzNi40IDEzNi40IDAgMCAxLTIxLjg0Ni0xMC42MzIgMTA5IDEwOSAwIDAgMCA1LjM1Ni00LjIzN2M0Mi4xMjIgMTkuNzAyIDg3Ljg5IDE5LjcwMiAxMjkuNTEgMGExMzIgMTMyIDAgMCAwIDUuMzU1IDQuMjM3IDEzNiAxMzYgMCAwIDEtMjEuODg2IDEwLjY1M2M0LjAwNiA4LjAyIDguNjM4IDE1LjY3IDEzLjg3MyAyMi44NDggMjEuMTQyLTYuNTggNDIuNjQ2LTE2LjYzNyA2NC44MTUtMzMuMjEzIDUuMzE2LTU2LjI4OC05LjA4LTEwNS4wOS0zOC4wNTYtMTQ4LjM2TTg1LjQ3NCAxMzUuMDk1Yy0xMi42NDUgMC0yMy4wMTUtMTEuODA1LTIzLjAxNS0yNi4xOHMxMC4xNDktMjYuMiAyMy4wMTUtMjYuMiAyMy4yMzYgMTEuODA0IDIzLjAxNSAyNi4yYy4wMiAxNC4zNzUtMTAuMTQ4IDI2LjE4LTIzLjAxNSAyNi4xOG04NS4wNTEgMGMtMTIuNjQ1IDAtMjMuMDE0LTExLjgwNS0yMy4wMTQtMjYuMThzMTAuMTQ4LTI2LjIgMjMuMDE0LTI2LjJjMTIuODY3IDAgMjMuMjM2IDExLjgwNCAyMy4wMTUgMjYuMiAwIDE0LjM3NS0xMC4xNDggMjYuMTgtMjMuMDE1IDI2LjE4Ii8+PC9zdmc+';

/**
 * Discord Node - Envía mensajes y gestiona canales de Discord
 * Soporta: Bot API, OAuth2, y Webhooks
 */
export const discordNode: INodeTypeDescription = {
  displayName: 'Discord',
  name: 'n8n-nodes-base.discord',
  icon: discordIcon,
  iconColor: '#5865F2',
  group: ['output'],
  version: [1, 2],
  defaultVersion: 2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to Discord',
  defaults: {
    name: 'Discord',
  },
  
  // Credentials que acepta este nodo
  credentials: [
    {
      name: 'discordBotApi',
      displayName: 'Discord Bot',
      required: true,
      displayOptions: {
        show: {
          authentication: ['botToken'],
        },
      },
    },
    {
      name: 'discordOAuth2Api',
      displayName: 'Discord OAuth2',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
    {
      name: 'discordWebhookApi',
      displayName: 'Discord Webhook',
      required: true,
      displayOptions: {
        show: {
          authentication: ['webhook'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Communication'],
    alias: ['chat', 'message', 'bot', 'server'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Bot Token',
          value: 'botToken',
          description: 'Use a Discord bot token',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
          description: 'Use OAuth2 authentication',
        },
        {
          name: 'Webhook',
          value: 'webhook',
          description: 'Use a Discord webhook URL',
        },
      ],
      default: 'botToken',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Message',
          value: 'message',
          description: 'Send and manage messages',
        },
        {
          name: 'Channel',
          value: 'channel',
          description: 'Manage Discord channels',
        },
        {
          name: 'Member',
          value: 'member',
          description: 'Manage server members',
        },
      ],
      default: 'message',
      // Webhook solo puede enviar mensajes
      displayOptions: {
        hide: {
          authentication: ['webhook'],
        },
      },
    },

    // Resource para Webhook (solo message)
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'hidden',
      default: 'message',
      displayOptions: {
        show: {
          authentication: ['webhook'],
        },
      },
    },

    // ============================================================================
    // MESSAGE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['message'],
        },
      },
      options: [
        {
          name: 'Send',
          value: 'send',
          description: 'Send a message to a channel',
          action: 'Send a message',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a specific message',
          action: 'Get a message',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get multiple messages from a channel',
          action: 'Get many messages',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a message',
          action: 'Delete a message',
        },
      ],
      default: 'send',
    },

    // ============================================================================
    // CHANNEL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['channel'],
        },
      },
      options: [
        {
          name: 'Get All',
          value: 'getAll',
          description: 'Get all channels in a server',
          action: 'Get all channels',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a specific channel',
          action: 'Get a channel',
        },
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new channel',
          action: 'Create a channel',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a channel',
          action: 'Delete a channel',
        },
      ],
      default: 'getAll',
    },

    // ============================================================================
    // MEMBER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['member'],
        },
      },
      options: [
        {
          name: 'Get All',
          value: 'getAll',
          description: 'Get all members in a server',
          action: 'Get all members',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a specific member',
          action: 'Get a member',
        },
      ],
      default: 'getAll',
    },

    // ============================================================================
    // COMMON FIELDS
    // ============================================================================

    // Guild/Server ID - Para Bot Token y OAuth2
    {
      displayName: 'Server ID',
      name: 'guildId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the Discord server. Right-click the server icon and select "Copy Server ID".',
      hint: 'Enable Developer Mode in Discord settings to copy IDs',
      displayOptions: {
        show: {
          authentication: ['botToken', 'oAuth2'],
        },
        hide: {
          resource: ['message'],
          operation: ['send'],
        },
      },
    },

    // Guild ID para Channel operations
    {
      displayName: 'Server ID',
      name: 'guildId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the Discord server',
      displayOptions: {
        show: {
          resource: ['channel'],
        },
      },
    },

    // Channel ID - Para enviar mensajes
    {
      displayName: 'Channel ID',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the channel. Right-click the channel and select "Copy Channel ID".',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send', 'get', 'getAll', 'delete'],
        },
      },
    },

    // Channel ID para operaciones de channel específico
    {
      displayName: 'Channel ID',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the channel',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['get', 'delete'],
        },
      },
    },

    // Message Content
    {
      displayName: 'Message',
      name: 'content',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      placeholder: 'Hello from n8n!',
      description: 'The content of the message (max 2000 characters)',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
    },

    // Message ID
    {
      displayName: 'Message ID',
      name: 'messageId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the message',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['get', 'delete'],
        },
      },
    },

    // Channel Name (for create)
    {
      displayName: 'Channel Name',
      name: 'channelName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. general-chat',
      description: 'Name of the new channel (lowercase, no spaces)',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['create'],
        },
      },
    },

    // Channel Topic (for create)
    {
      displayName: 'Channel Topic',
      name: 'channelTopic',
      type: 'string',
      default: '',
      placeholder: 'e.g. Channel for general discussions',
      description: 'Topic/description of the channel',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['create'],
        },
      },
    },

    // Member ID
    {
      displayName: 'User ID',
      name: 'userId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789012345678',
      description: 'The ID of the Discord user',
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['get'],
        },
      },
    },

    // ============================================================================
    // OPTIONS
    // ============================================================================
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
          displayName: 'TTS (Text to Speech)',
          name: 'tts',
          type: 'boolean',
          default: false,
          description: 'Whether the message should be read aloud',
        },
        {
          displayName: 'Username Override',
          name: 'username',
          type: 'string',
          default: '',
          description: 'Override the bot username (webhooks only)',
        },
      ],
    },

    // Limit for getAll
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
    },
  ],
};

export default discordNode;
