// lib/nodes/outlook/MicrosoftOutlookTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftOutlookTriggerNode: INodeTypeDescription = {
  displayName: 'Microsoft Outlook Trigger',
  name: 'n8n-nodes-base.microsoftOutlookTrigger',
  icon: 'file:outlook.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{"Microsoft Outlook Trigger"}}',
  description: 'Fetches emails from Microsoft Outlook and starts the workflow on specified polling intervals',
  defaults: {
    name: 'Microsoft Outlook Trigger',
  },
  inputs: [],
  outputs: ['main'],
  polling: true,
  credentials: [
    {
      name: 'microsoftOutlookOAuth2Api',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Trigger On',
      name: 'event',
      type: 'options',
      default: 'messageReceived',
      options: [
        {
          name: 'Message Received',
          value: 'messageReceived',
        },
      ],
    },
    // Folder Filter
    {
      displayName: 'Folder',
      name: 'folderId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getFolders',
            searchable: true,
          },
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
        },
      ],
      description: 'The folder to watch for new messages. Leave empty to watch all folders.',
    },
    // Simplify
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      default: true,
      description: 'Whether to return a simplified version of the response instead of the raw data',
    },
    // Download Attachments
    {
      displayName: 'Download Attachments',
      name: 'downloadAttachments',
      type: 'boolean',
      default: false,
      description: 'Whether to download attachments',
    },
    // Output Binary Property
    {
      displayName: 'Put Output File in Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      displayOptions: {
        show: {
          downloadAttachments: [true],
        },
      },
      description: 'The name of the output binary field to put the attachments in',
    },
    // Filters
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      options: [
        {
          displayName: 'From',
          name: 'from',
          type: 'string',
          default: '',
          description: 'Filter by sender email address',
        },
        {
          displayName: 'Has Attachments',
          name: 'hasAttachments',
          type: 'boolean',
          default: false,
          description: 'Whether to filter messages with attachments',
        },
        {
          displayName: 'Include Spam and Trash',
          name: 'includeSpamTrash',
          type: 'boolean',
          default: false,
          description: 'Whether to include messages from Spam and Trash folders',
        },
        {
          displayName: 'Read Status',
          name: 'readStatus',
          type: 'options',
          options: [
            { name: 'All', value: 'all' },
            { name: 'Read', value: 'read' },
            { name: 'Unread', value: 'unread' },
          ],
          default: 'all',
          description: 'Filter by read status',
        },
        {
          displayName: 'Subject Contains',
          name: 'subject',
          type: 'string',
          default: '',
          description: 'Filter by subject containing this text',
        },
      ],
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Mark As Read',
          name: 'markAsRead',
          type: 'boolean',
          default: false,
          description: 'Whether to mark the received messages as read',
        },
        {
          displayName: 'Max Results',
          name: 'maxResults',
          type: 'number',
          default: 10,
          typeOptions: {
            minValue: 1,
          },
          description: 'Maximum number of messages to return per poll',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'microsoft', 'outlook', 'mail', 'trigger'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.microsoftoutlooktrigger/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftOutlookTriggerNode;