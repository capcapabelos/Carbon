// lib/nodes/slack/Slack.node.ts
// Nodo Slack para n8n - Consume Slack API

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const slackIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgMTUwLjg1MiAxNTAuODUyIj48dXNlIHhsaW5rOmhyZWY9IiNhIiB4PSIuOTI2IiB5PSIuOTI2Ii8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxnIHN0cm9rZS13aWR0aD0iMS44NTIiPjxwYXRoIGZpbGw9IiNlMDFlNWEiIHN0cm9rZT0iI2UwMWU1YSIgZD0iTTQwLjc0MSA5My41NWMwLTguNzM1IDYuNjA3LTE1Ljc3MiAxNC44MTUtMTUuNzcyczE0LjgxNSA3LjAzNyAxNC44MTUgMTUuNzcydjM4LjgyNGMwIDguNzM3LTYuNjA3IDE1Ljc3NC0xNC44MTUgMTUuNzc0cy0xNC44MTUtNy4wMzctMTQuODE1LTE1Ljc3MnoiLz48cGF0aCBmaWxsPSIjZWNiMjJkIiBzdHJva2U9IiNlY2IyMmQiIGQ9Ik05My41NSAxMDcuNDA4Yy04LjczNSAwLTE1Ljc3Mi02LjYwNy0xNS43NzItMTQuODE1czcuMDM3LTE0LjgxNSAxNS43NzItMTQuODE1aDM4LjgyNmM4LjczNSAwIDE1Ljc3MiA2LjYwNyAxNS43NzIgMTQuODE1cy03LjAzNyAxNC44MTUtMTUuNzcyIDE0LjgxNXoiLz48cGF0aCBmaWxsPSIjMmZiNjdjIiBzdHJva2U9IiMyZmI2N2MiIGQ9Ik03Ny43NzggMTUuNzcyQzc3Ljc3OCA3LjAzNyA4NC4zODUgMCA5Mi41OTMgMHMxNC44MTUgNy4wMzcgMTQuODE1IDE1Ljc3MnYzOC44MjZjMCA4LjczNS02LjYwNyAxNS43NzItMTQuODE1IDE1Ljc3MnMtMTQuODE1LTcuMDM3LTE0LjgxNS0xNS43NzJ6Ii8+PHBhdGggZmlsbD0iIzM2YzVmMSIgc3Ryb2tlPSIjMzZjNWYxIiBkPSJNMTUuNzcyIDcwLjM3MUM3LjAzNyA3MC4zNzEgMCA2My43NjMgMCA1NS41NTZzNy4wMzctMTQuODE1IDE1Ljc3Mi0xNC44MTVoMzguODI2YzguNzM1IDAgMTUuNzcyIDYuNjA3IDE1Ljc3MiAxNC44MTVzLTcuMDM3IDE0LjgxNS0xNS43NzIgMTQuODE1eiIvPjxnIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiPjxwYXRoIGZpbGw9IiNlY2IyMmQiIHN0cm9rZT0iI2VjYjIyZCIgZD0iTTc3Ljc3OCAxMzMuMzMzYzAgOC4yMDggNi42MDcgMTQuODE1IDE0LjgxNSAxNC44MTVzMTQuODE1LTYuNjA3IDE0LjgxNS0xNC44MTUtNi42MDctMTQuODE1LTE0LjgxNS0xNC44MTVINzcuNzc4eiIvPjxwYXRoIGZpbGw9IiMyZmI2N2MiIHN0cm9rZT0iIzJmYjY3YyIgZD0iTTEzMy4zMzQgNzAuMzcxaC0xNC44MTVWNTUuNTU2YzAtOC4yMDcgNi42MDctMTQuODE1IDE0LjgxNS0xNC44MTVzMTQuODE1IDYuNjA3IDE0LjgxNSAxNC44MTUtNi42MDcgMTQuODE1LTE0LjgxNSAxNC44MTV6Ii8+PHBhdGggZmlsbD0iI2UwMWU1YSIgc3Ryb2tlPSIjZTAxZTVhIiBkPSJNMTQuODE1IDc3Ljc3OEgyOS42M3YxNC44MTVjMCA4LjIwNy02LjYwNyAxNC44MTUtMTQuODE1IDE0LjgxNVMwIDEwMC44IDAgOTIuNTkzczYuNjA3LTE0LjgxNSAxNC44MTUtMTQuODE1eiIvPjxwYXRoIGZpbGw9IiMzNmM1ZjEiIHN0cm9rZT0iIzM2YzVmMSIgZD0iTTcwLjM3MSAxNC44MTVWMjkuNjNINTUuNTU2Yy04LjIwNyAwLTE0LjgxNS02LjYwNy0xNC44MTUtMTQuODE1UzQ3LjM0OCAwIDU1LjU1NiAwczE0LjgxNSA2LjYwNyAxNC44MTUgMTQuODE1eiIvPjwvZz48L2c+PC9zeW1ib2w+PC9zdmc+';

/**
 * Slack Node - Consume Slack API
 * Versión simplificada y unificada (basada en v2.4)
 */
export const slackNode: INodeTypeDescription = {
  displayName: 'Slack',
  name: 'n8n-nodes-base.slack',
  icon: slackIcon,
  iconColor: '#611f69',
  group: ['output'],
  version: [1, 2, 2.1, 2.2, 2.3, 2.4],
  defaultVersion: 2.4,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Slack API',
  defaults: {
    name: 'Slack',
  },

  credentials: [
    {
      name: 'slackApi',
      displayName: 'Slack API',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'slackOAuth2Api',
      displayName: 'Slack OAuth2',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Communication', 'HITL'],
    subcategories: {
      HITL: ['Human in the Loop'],
    },
    alias: ['human', 'form', 'wait', 'hitl', 'approval', 'chat', 'message'],
  },

  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Access Token',
          value: 'accessToken',
          description: 'Use a Slack Bot or User access token',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
          description: 'Use OAuth2 authentication',
        },
      ],
      default: 'accessToken',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Channel',
          value: 'channel',
          description: 'Manage channels',
        },
        {
          name: 'File',
          value: 'file',
          description: 'Upload and manage files',
        },
        {
          name: 'Message',
          value: 'message',
          description: 'Send and manage messages',
        },
        {
          name: 'Reaction',
          value: 'reaction',
          description: 'Add and remove reactions',
        },
        {
          name: 'Star',
          value: 'star',
          description: 'Add and remove stars',
        },
        {
          name: 'User',
          value: 'user',
          description: 'Get user information',
        },
        {
          name: 'User Group',
          value: 'userGroup',
          description: 'Manage user groups',
        },
        {
          name: 'User Profile',
          value: 'userProfile',
          description: 'Manage user profiles',
        },
      ],
      default: 'message',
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
          name: 'Delete',
          value: 'delete',
          description: 'Delete a message',
          action: 'Delete a message',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many messages from a channel',
          action: 'Get many messages',
        },
        {
          name: 'Get Permalink',
          value: 'getPermalink',
          description: 'Get a permalink to a message',
          action: 'Get a permalink',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search for messages',
          action: 'Search messages',
        },
        {
          name: 'Send',
          value: 'send',
          description: 'Send a message to a channel',
          action: 'Send a message',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a message',
          action: 'Update a message',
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
          name: 'Archive',
          value: 'archive',
          description: 'Archive a channel',
          action: 'Archive a channel',
        },
        {
          name: 'Close',
          value: 'close',
          description: 'Close a direct message or multi-person direct message',
          action: 'Close a channel',
        },
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new channel',
          action: 'Create a channel',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get information about a channel',
          action: 'Get a channel',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many channels',
          action: 'Get many channels',
        },
        {
          name: 'History',
          value: 'history',
          description: 'Get the history of a channel',
          action: 'Get channel history',
        },
        {
          name: 'Invite',
          value: 'invite',
          description: 'Invite a user to a channel',
          action: 'Invite user to channel',
        },
        {
          name: 'Join',
          value: 'join',
          description: 'Join a channel',
          action: 'Join a channel',
        },
        {
          name: 'Kick',
          value: 'kick',
          description: 'Remove a user from a channel',
          action: 'Kick user from channel',
        },
        {
          name: 'Leave',
          value: 'leave',
          description: 'Leave a channel',
          action: 'Leave a channel',
        },
        {
          name: 'Members',
          value: 'members',
          description: 'Get the members of a channel',
          action: 'Get channel members',
        },
        {
          name: 'Open',
          value: 'open',
          description: 'Open or resume a direct message or multi-person direct message',
          action: 'Open a channel',
        },
        {
          name: 'Rename',
          value: 'rename',
          description: 'Rename a channel',
          action: 'Rename a channel',
        },
        {
          name: 'Replies',
          value: 'replies',
          description: 'Get a thread of messages',
          action: 'Get channel replies',
        },
        {
          name: 'Set Purpose',
          value: 'setPurpose',
          description: 'Set the purpose of a channel',
          action: 'Set channel purpose',
        },
        {
          name: 'Set Topic',
          value: 'setTopic',
          description: 'Set the topic of a channel',
          action: 'Set channel topic',
        },
        {
          name: 'Unarchive',
          value: 'unarchive',
          description: 'Unarchive a channel',
          action: 'Unarchive a channel',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // USER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['user'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get information about a user',
          action: 'Get a user',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many users',
          action: 'Get many users',
        },
        {
          name: 'Get Status',
          value: 'getStatus',
          description: "Get a user's status",
          action: 'Get user status',
        },
        {
          name: 'Update Profile',
          value: 'updateProfile',
          description: "Update a user's profile",
          action: 'Update user profile',
        },
      ],
      default: 'get',
    },

    // ============================================================================
    // FILE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['file'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a file',
          action: 'Get a file',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many files',
          action: 'Get many files',
        },
        {
          name: 'Upload',
          value: 'upload',
          description: 'Upload a file',
          action: 'Upload a file',
        },
      ],
      default: 'upload',
    },

    // ============================================================================
    // REACTION OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['reaction'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add a reaction to a message',
          action: 'Add a reaction',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get reactions of a message',
          action: 'Get reactions',
        },
        {
          name: 'Remove',
          value: 'remove',
          description: 'Remove a reaction from a message',
          action: 'Remove a reaction',
        },
      ],
      default: 'add',
    },

    // ============================================================================
    // STAR OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['star'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add a star to a message',
          action: 'Add a star',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Remove a star from a message',
          action: 'Delete a star',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many starred items',
          action: 'Get many stars',
        },
      ],
      default: 'add',
    },

    // ============================================================================
    // USER GROUP OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['userGroup'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a user group',
          action: 'Create a user group',
        },
        {
          name: 'Disable',
          value: 'disable',
          description: 'Disable a user group',
          action: 'Disable a user group',
        },
        {
          name: 'Enable',
          value: 'enable',
          description: 'Enable a user group',
          action: 'Enable a user group',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many user groups',
          action: 'Get many user groups',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a user group',
          action: 'Update a user group',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // USER PROFILE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['userProfile'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: "Get your user's profile",
          action: 'Get user profile',
        },
        {
          name: 'Update',
          value: 'update',
          description: "Update user's profile",
          action: 'Update user profile',
        },
      ],
      default: 'get',
    },

    // ============================================================================
    // COMMON FIELDS - MESSAGE SEND
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. C1234567890 or #general',
      description: 'The channel ID or name to send the message to',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
    },
    {
      displayName: 'Message Type',
      name: 'messageType',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      options: [
        {
          name: 'Simple Text Message',
          value: 'text',
          description: 'Send a simple text message',
        },
        {
          name: 'Block Kit Builder',
          value: 'block',
          description: 'Send a message with Block Kit',
        },
        {
          name: 'Attachment',
          value: 'attachment',
          description: 'Send a message with attachments',
        },
      ],
      default: 'text',
    },
    {
      displayName: 'Message Text',
      name: 'text',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      placeholder: 'Hello from n8n!',
      description: 'The text of the message to send',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['text'],
        },
      },
    },
    {
      displayName: 'Blocks (JSON)',
      name: 'blocksJson',
      type: 'json',
      default: '[]',
      description: 'Block Kit JSON array. Use Slack Block Kit Builder to design.',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['block'],
        },
      },
    },
    {
      displayName: 'Attachments (JSON)',
      name: 'attachmentsJson',
      type: 'json',
      default: '[]',
      description: 'Attachments JSON array',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['attachment'],
        },
      },
    },

    // ============================================================================
    // OPTIONS - MESSAGE SEND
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
          displayName: 'As User',
          name: 'as_user',
          type: 'boolean',
          default: false,
          description: 'Whether to post the message as the authed user instead of as a bot',
        },
        {
          displayName: 'Bot Username',
          name: 'username',
          type: 'string',
          default: '',
          description: "Set your bot's user name",
        },
        {
          displayName: 'Icon Emoji',
          name: 'icon_emoji',
          type: 'string',
          default: '',
          placeholder: 'e.g. :robot_face:',
          description: 'Emoji to use as the icon for this message',
        },
        {
          displayName: 'Icon URL',
          name: 'icon_url',
          type: 'string',
          default: '',
          description: 'URL to an image to use as the icon for this message',
        },
        {
          displayName: 'Link Names',
          name: 'link_names',
          type: 'boolean',
          default: false,
          description: 'Whether to find and link channel names and usernames',
        },
        {
          displayName: 'Markdown',
          name: 'mrkdwn',
          type: 'boolean',
          default: true,
          description: 'Whether to enable Slack Markdown parsing',
        },
        {
          displayName: 'Reply Broadcast',
          name: 'reply_broadcast',
          type: 'boolean',
          default: false,
          description: 'Whether to also post to the channel when replying to a thread',
        },
        {
          displayName: 'Thread Timestamp',
          name: 'thread_ts',
          type: 'string',
          default: '',
          description: 'Timestamp of the parent message to reply in a thread',
        },
        {
          displayName: 'Unfurl Links',
          name: 'unfurl_links',
          type: 'boolean',
          default: true,
          description: 'Whether to enable unfurling of primarily text-based content',
        },
        {
          displayName: 'Unfurl Media',
          name: 'unfurl_media',
          type: 'boolean',
          default: true,
          description: 'Whether to enable unfurling of media content',
        },
      ],
    },

    // ============================================================================
    // DELETE MESSAGE
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      description: 'The channel containing the message',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['delete', 'getPermalink', 'update'],
        },
      },
    },
    {
      displayName: 'Timestamp',
      name: 'timestamp',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 1234567890.123456',
      description: 'Timestamp of the message to act on',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['delete', 'getPermalink', 'update'],
        },
      },
    },

    // ============================================================================
    // UPDATE MESSAGE
    // ============================================================================
    {
      displayName: 'Update Text',
      name: 'text',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      description: 'New text for the message',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['update'],
        },
      },
    },

    // ============================================================================
    // SEARCH MESSAGES
    // ============================================================================
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. in:#general from:@user hello',
      description: 'Search query. See Slack search documentation for query syntax.',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['search'],
        },
      },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['search', 'getAll'],
        },
      },
    },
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
          resource: ['message'],
          operation: ['search', 'getAll'],
          returnAll: [false],
        },
      },
    },

    // ============================================================================
    // GET ALL MESSAGES
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      description: 'The channel to get messages from',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['getAll'],
        },
      },
    },

    // ============================================================================
    // CHANNEL CREATE
    // ============================================================================
    {
      displayName: 'Channel Name',
      name: 'channelName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-new-channel',
      description: 'Name of the channel to create (lowercase, no spaces)',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Is Private',
      name: 'isPrivate',
      type: 'boolean',
      default: false,
      description: 'Whether to create a private channel',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['create'],
        },
      },
    },

    // ============================================================================
    // CHANNEL OPERATIONS (COMMON)
    // ============================================================================
    {
      displayName: 'Channel ID',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. C1234567890',
      description: 'The ID of the channel',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['archive', 'close', 'get', 'history', 'invite', 'join', 'kick', 'leave', 'members', 'open', 'rename', 'replies', 'setPurpose', 'setTopic', 'unarchive'],
        },
      },
    },

    // ============================================================================
    // USER OPERATIONS
    // ============================================================================
    {
      displayName: 'User ID',
      name: 'userId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. U1234567890',
      description: 'The ID of the user',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['get', 'getStatus'],
        },
      },
    },

    // ============================================================================
    // REACTION OPERATIONS
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      description: 'The channel containing the message',
      displayOptions: {
        show: {
          resource: ['reaction'],
          operation: ['add', 'get', 'remove'],
        },
      },
    },
    {
      displayName: 'Timestamp',
      name: 'timestamp',
      type: 'string',
      default: '',
      required: true,
      description: 'Timestamp of the message',
      displayOptions: {
        show: {
          resource: ['reaction'],
          operation: ['add', 'get', 'remove'],
        },
      },
    },
    {
      displayName: 'Emoji Name',
      name: 'emojiName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. thumbsup (without colons)',
      description: 'Name of the emoji to use (without colons)',
      displayOptions: {
        show: {
          resource: ['reaction'],
          operation: ['add', 'remove'],
        },
      },
    },

    // ============================================================================
    // FILE UPLOAD
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channelId',
      type: 'string',
      default: '',
      required: true,
      description: 'Channel to upload the file to',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
        },
      },
    },
    {
      displayName: 'Binary Property',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      description: 'Name of the binary property containing the file to upload',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
        },
      },
    },
  ],
};

export default slackNode;