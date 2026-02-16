// lib/nodes/gmail/GmailTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const gmailTriggerNode: INodeTypeDescription = {
  displayName: 'Gmail Trigger',
  name: 'gmailTrigger',
  icon: 'file:gmail.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Triggers when a new email is received in Gmail',
  defaults: {
    name: 'Gmail Trigger',
  },
  inputs: [],
  outputs: ['main'],
  credentials: [
    {
      name: 'gmailOAuth2',
      required: true,
    },
  ],
  polling: true,
  properties: [
    {
      displayName: 'Event',
      name: 'event',
      type: 'options',
      options: [
        {
          name: 'Message Received',
          value: 'messageReceived',
          description: 'Trigger when a new message is received',
        },
      ],
      default: 'messageReceived',
      required: true,
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      options: [
        {
          displayName: 'Query',
          name: 'q',
          type: 'string',
          default: '',
          placeholder: 'from:sender@example.com subject:hello',
          description: 'Gmail search query to filter messages',
        },
        {
          displayName: 'Label',
          name: 'labelIds',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getLabels',
          },
          default: ['INBOX'],
          description: 'Only trigger for messages with these labels',
        },
        {
          displayName: 'Read Status',
          name: 'readStatus',
          type: 'options',
          options: [
            {
              name: 'All',
              value: 'all',
            },
            {
              name: 'Unread Only',
              value: 'unread',
            },
            {
              name: 'Read Only',
              value: 'read',
            },
          ],
          default: 'unread',
          description: 'Filter by read status',
        },
      ],
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Mark as Read',
          name: 'markAsRead',
          type: 'boolean',
          default: false,
          description: 'Whether to mark processed messages as read',
        },
        {
          displayName: 'Download Attachments',
          name: 'downloadAttachments',
          type: 'boolean',
          default: false,
          description: 'Whether to download message attachments',
        },
        {
          displayName: 'Simplify Output',
          name: 'simplifyOutput',
          type: 'boolean',
          default: true,
          description: 'Whether to return a simplified version of the response',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'mail', 'google mail', 'inbox'],
  },
};

export default gmailTriggerNode;