// lib/nodes/gmail/Gmail.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const gmailNode: INodeTypeDescription = {
  displayName: 'Gmail',
  name: 'gmail',
  icon: 'file:gmail.svg',
  group: ['transform'],
  version: [1, 2, 2.1],
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Send, read, and manage emails through Gmail',
  defaults: {
    name: 'Gmail',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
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
      noDataExpression: true,
      options: [
        {
          name: 'Message',
          value: 'message',
        },
        {
          name: 'Draft',
          value: 'draft',
        },
        {
          name: 'Label',
          value: 'label',
        },
        {
          name: 'Thread',
          value: 'thread',
        },
      ],
      default: 'message',
    },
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
          description: 'Send an email',
          action: 'Send an email',
        },
        {
          name: 'Reply',
          value: 'reply',
          description: 'Reply to an email',
          action: 'Reply to an email',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an email',
          action: 'Get an email',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many emails',
          action: 'Get many emails',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an email',
          action: 'Delete an email',
        },
        {
          name: 'Mark as Read',
          value: 'markAsRead',
          description: 'Mark an email as read',
          action: 'Mark email as read',
        },
        {
          name: 'Mark as Unread',
          value: 'markAsUnread',
          description: 'Mark an email as unread',
          action: 'Mark email as unread',
        },
        {
          name: 'Add Labels',
          value: 'addLabels',
          description: 'Add labels to an email',
          action: 'Add labels',
        },
        {
          name: 'Remove Labels',
          value: 'removeLabels',
          description: 'Remove labels from an email',
          action: 'Remove labels',
        },
      ],
      default: 'send',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['draft'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a draft',
          action: 'Create a draft',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a draft',
          action: 'Get a draft',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many drafts',
          action: 'Get many drafts',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a draft',
          action: 'Delete a draft',
        },
      ],
      default: 'create',
    },
    {
      displayName: 'To',
      name: 'to',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message', 'draft'],
          operation: ['send', 'create', 'reply'],
        },
      },
      placeholder: 'recipient@email.com',
      description: 'Recipient email address',
    },
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message', 'draft'],
          operation: ['send', 'create'],
        },
      },
      description: 'Email subject',
    },
    {
      displayName: 'Email Type',
      name: 'emailType',
      type: 'options',
      options: [
        {
          name: 'Text',
          value: 'text',
        },
        {
          name: 'HTML',
          value: 'html',
        },
      ],
      default: 'text',
      displayOptions: {
        show: {
          resource: ['message', 'draft'],
          operation: ['send', 'create', 'reply'],
        },
      },
    },
    {
      displayName: 'Message',
      name: 'message',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message', 'draft'],
          operation: ['send', 'create', 'reply'],
        },
      },
      description: 'Email content',
    },
    {
      displayName: 'Message ID',
      name: 'messageId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['get', 'delete', 'reply', 'markAsRead', 'markAsUnread', 'addLabels', 'removeLabels'],
        },
      },
      description: 'ID of the email message',
    },
    {
      displayName: 'Labels',
      name: 'labels',
      type: 'multiOptions',
      typeOptions: {
        loadOptionsMethod: 'getLabels',
      },
      default: [],
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['addLabels', 'removeLabels'],
        },
      },
      description: 'Labels to add or remove',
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
          operation: ['send', 'reply'],
        },
      },
      options: [
        {
          displayName: 'CC',
          name: 'cc',
          type: 'string',
          default: '',
          description: 'CC recipients (comma-separated)',
        },
        {
          displayName: 'BCC',
          name: 'bcc',
          type: 'string',
          default: '',
          description: 'BCC recipients (comma-separated)',
        },
        {
          displayName: 'Reply To',
          name: 'replyTo',
          type: 'string',
          default: '',
          description: 'Reply-to address',
        },
        {
          displayName: 'Attachments',
          name: 'attachments',
          type: 'string',
          default: '',
          description: 'Binary property name for attachments',
        },
      ],
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Query',
          name: 'q',
          type: 'string',
          default: '',
          placeholder: 'from:sender@example.com subject:hello',
          description: 'Gmail search query',
        },
        {
          displayName: 'Label IDs',
          name: 'labelIds',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getLabels',
          },
          default: [],
          description: 'Filter by labels',
        },
        {
          displayName: 'Include Spam/Trash',
          name: 'includeSpamTrash',
          type: 'boolean',
          default: false,
          description: 'Whether to include spam and trash',
        },
      ],
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      default: 50,
      displayOptions: {
        show: {
          resource: ['message', 'draft'],
          operation: ['getAll'],
        },
      },
      description: 'Max number of results to return',
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'mail', 'google mail'],
  },
};

export default gmailNode;