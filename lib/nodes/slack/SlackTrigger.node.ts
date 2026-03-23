// lib/nodes/slack/SlackTrigger.node.ts
// Slack Trigger - Handle Slack events via webhooks

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const slackIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgMTUwLjg1MiAxNTAuODUyIj48dXNlIHhsaW5rOmhyZWY9IiNhIiB4PSIuOTI2IiB5PSIuOTI2Ii8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxnIHN0cm9rZS13aWR0aD0iMS44NTIiPjxwYXRoIGZpbGw9IiNlMDFlNWEiIHN0cm9rZT0iI2UwMWU1YSIgZD0iTTQwLjc0MSA5My41NWMwLTguNzM1IDYuNjA3LTE1Ljc3MiAxNC44MTUtMTUuNzcyczE0LjgxNSA3LjAzNyAxNC44MTUgMTUuNzcydjM4LjgyNGMwIDguNzM3LTYuNjA3IDE1Ljc3NC0xNC44MTUgMTUuNzc0cy0xNC44MTUtNy4wMzctMTQuODE1LTE1Ljc3MnoiLz48cGF0aCBmaWxsPSIjZWNiMjJkIiBzdHJva2U9IiNlY2IyMmQiIGQ9Ik05My41NSAxMDcuNDA4Yy04LjczNSAwLTE1Ljc3Mi02LjYwNy0xNS43NzItMTQuODE1czcuMDM3LTE0LjgxNSAxNS43NzItMTQuODE1aDM4LjgyNmM4LjczNSAwIDE1Ljc3MiA2LjYwNyAxNS43NzIgMTQuODE1cy03LjAzNyAxNC44MTUtMTUuNzcyIDE0LjgxNXoiLz48cGF0aCBmaWxsPSIjMmZiNjdjIiBzdHJva2U9IiMyZmI2N2MiIGQ9Ik03Ny43NzggMTUuNzcyQzc3Ljc3OCA3LjAzNyA4NC4zODUgMCA5Mi41OTMgMHMxNC44MTUgNy4wMzcgMTQuODE1IDE1Ljc3MnYzOC44MjZjMCA4LjczNS02LjYwNyAxNS43NzItMTQuODE1IDE1Ljc3MnMtMTQuODE1LTcuMDM3LTE0LjgxNS0xNS43NzJ6Ii8+PHBhdGggZmlsbD0iIzM2YzVmMSIgc3Ryb2tlPSIjMzZjNWYxIiBkPSJNMTUuNzcyIDcwLjM3MUM3LjAzNyA3MC4zNzEgMCA2My43NjMgMCA1NS41NTZzNy4wMzctMTQuODE1IDE1Ljc3Mi0xNC44MTVoMzguODI2YzguNzM1IDAgMTUuNzcyIDYuNjA3IDE1Ljc3MiAxNC44MTVzLTcuMDM3IDE0LjgxNS0xNS43NzIgMTQuODE1eiIvPjxnIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiPjxwYXRoIGZpbGw9IiNlY2IyMmQiIHN0cm9rZT0iI2VjYjIyZCIgZD0iTTc3Ljc3OCAxMzMuMzMzYzAgOC4yMDggNi42MDcgMTQuODE1IDE0LjgxNSAxNC44MTVzMTQuODE1LTYuNjA3IDE0LjgxNS0xNC44MTUtNi42MDctMTQuODE1LTE0LjgxNS0xNC44MTVINzcuNzc4eiIvPjxwYXRoIGZpbGw9IiMyZmI2N2MiIHN0cm9rZT0iIzJmYjY3YyIgZD0iTTEzMy4zMzQgNzAuMzcxaC0xNC44MTVWNTUuNTU2YzAtOC4yMDcgNi42MDctMTQuODE1IDE0LjgxNS0xNC44MTVzMTQuODE1IDYuNjA3IDE0LjgxNSAxNC44MTUtNi42MDcgMTQuODE1LTE0LjgxNSAxNC44MTV6Ii8+PHBhdGggZmlsbD0iI2UwMWU1YSIgc3Ryb2tlPSIjZTAxZTVhIiBkPSJNMTQuODE1IDc3Ljc3OEgyOS42M3YxNC44MTVjMCA4LjIwNy02LjYwNyAxNC44MTUtMTQuODE1IDE0LjgxNVMwIDEwMC44IDAgOTIuNTkzczYuNjA3LTE0LjgxNSAxNC44MTUtMTQuODE1eiIvPjxwYXRoIGZpbGw9IiMzNmM1ZjEiIHN0cm9rZT0iIzM2YzVmMSIgZD0iTTcwLjM3MSAxNC44MTVWMjkuNjNINTUuNTU2Yy04LjIwNyAwLTE0LjgxNS02LjYwNy0xNC44MTUtMTQuODE1UzQ3LjM0OCAwIDU1LjU1NiAwczE0LjgxNSA2LjYwNyAxNC44MTUgMTQuODE1eiIvPjwvZz48L2c+PC9zeW1ib2w+PC9zdmc+';

/**
 * Slack Trigger Node - Handle Slack events via webhooks
 */
export const slackTriggerNode: INodeTypeDescription = {
  displayName: 'Slack Trigger',
  name: 'n8n-nodes-base.slackTrigger',
  icon: slackIcon,
  iconColor: '#611f69',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["trigger"].join(", ")}}',
  description: 'Handle Slack events via webhooks',
  defaults: {
    name: 'Slack Trigger',
  },

  credentials: [
    {
      name: 'slackApi',
      displayName: 'Slack API',
      required: true,
    },
  ],

  inputs: [],
  outputs: ['main'],

  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],

  codex: {
    categories: ['Communication'],
    alias: ['event', 'mention', 'message', 'reaction', 'webhook'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: 'Slack Trigger',
    executionsHelp: {
      inactive: 'Waiting for Slack events...\n\nThis trigger will start the workflow when events occur in Slack.',
      active: 'Listening for Slack events on the configured channels.',
    },
    activationHint: 'Set up a webhook in your Slack app to enable this node.',
  },

  properties: [
    // ---------- Authentication (hidden) ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      default: 'accessToken',
    },

    // ---------- Notice ----------
    {
      displayName: 'Set up a webhook in your Slack app to enable this node. <a href="https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.slacktrigger/#configure-a-webhook-in-slack" target="_blank">More info</a>. We also recommend setting up a <a href="https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.slacktrigger/#verify-the-webhook" target="_blank">signing secret</a> to ensure the authenticity of requests.',
      name: 'notice',
      type: 'notice',
      default: '',
    },

    // ---------- Trigger On ----------
    {
      displayName: 'Trigger On',
      name: 'trigger',
      type: 'multiOptions',
      options: [
        {
          name: 'Any Event',
          value: 'any_event',
          description: 'Triggers on any event',
        },
        {
          name: 'Bot / App Mention',
          value: 'app_mention',
          description: 'When your bot or app is mentioned in a channel the app is added to',
        },
        {
          name: 'File Made Public',
          value: 'file_public',
          description: 'When a file is made public',
        },
        {
          name: 'File Shared',
          value: 'file_share',
          description: 'When a file is shared in a channel the app is added to',
        },
        {
          name: 'New Message Posted to Channel',
          value: 'message',
          description: 'When a message is posted to a channel the app is added to',
        },
        {
          name: 'New Public Channel Created',
          value: 'channel_created',
          description: 'When a new public channel is created',
        },
        {
          name: 'New User',
          value: 'team_join',
          description: 'When a new user is added to Slack',
        },
        {
          name: 'Reaction Added',
          value: 'reaction_added',
          description: 'When a reaction is added to a message the app is added to',
        },
      ],
      default: [],
    },

    // ---------- Watch Whole Workspace ----------
    {
      displayName: 'Watch Whole Workspace',
      name: 'watchWorkspace',
      type: 'boolean',
      default: false,
      description: 'Whether to watch for the event in the whole workspace, rather than a specific channel',
      displayOptions: {
        show: {
          trigger: ['any_event', 'message', 'reaction_added', 'file_share', 'app_mention'],
        },
      },
    },

    // ---------- Warning Notice ----------
    {
      displayName: 'This will use one execution for every event in any channel your bot is in, use with caution',
      name: 'workspaceWarning',
      type: 'notice',
      default: '',
      displayOptions: {
        show: {
          trigger: ['any_event', 'message', 'reaction_added', 'file_share', 'app_mention'],
          watchWorkspace: [true],
        },
      },
    },

    // ---------- Channel to Watch ----------
    {
      displayName: 'Channel ID',
      name: 'channelId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. C1234567890',
      description: 'The Slack channel ID to listen to events from. Applies to events: Bot/App mention, File Shared, New Message Posted on Channel, Reaction Added.',
      displayOptions: {
        show: {
          watchWorkspace: [false],
        },
        hide: {
          trigger: ['file_public', 'channel_created', 'team_join'],
        },
      },
    },

    // ---------- Download Files ----------
    {
      displayName: 'Download Files',
      name: 'downloadFiles',
      type: 'boolean',
      default: false,
      description: 'Whether to download the files and add it to the output',
      displayOptions: {
        show: {
          trigger: ['any_event', 'file_share'],
        },
      },
    },

    // ---------- Options ----------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Resolve IDs',
          name: 'resolveIds',
          type: 'boolean',
          default: false,
          description: 'Whether to resolve the IDs to their respective names and return them',
        },
        {
          displayName: 'User IDs to Ignore',
          name: 'userIds',
          type: 'string',
          default: '',
          placeholder: 'e.g. U1234567890, U0987654321',
          description: 'Comma-separated list of user IDs to ignore events from',
        },
      ],
    },
  ],
};

export default slackTriggerNode;