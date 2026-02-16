// lib/nodes/outlook/MicrosoftOutlook.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftOutlookNode: INodeTypeDescription = {
  displayName: 'Microsoft Outlook',
  name: 'n8n-nodes-base.microsoftOutlook',
  icon: 'file:outlook.svg',
  group: ['transform'],
  version: [1, 2],
  defaultVersion: 2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Microsoft Outlook API',
  defaults: {
    name: 'Microsoft Outlook',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftOutlookOAuth2Api',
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
          name: 'Calendar',
          value: 'calendar',
        },
        {
          name: 'Calendar Event',
          value: 'calendarEvent',
        },
        {
          name: 'Contact',
          value: 'contact',
        },
        {
          name: 'Draft',
          value: 'draft',
        },
        {
          name: 'Folder',
          value: 'folder',
        },
        {
          name: 'Folder Message',
          value: 'folderMessage',
        },
        {
          name: 'Message',
          value: 'message',
        },
        {
          name: 'Message Attachment',
          value: 'messageAttachment',
        },
      ],
      default: 'message',
    },
    // ==================== MESSAGE OPERATIONS ====================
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
          name: 'Get',
          value: 'get',
          description: 'Get a message',
          action: 'Get a message',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many messages',
          action: 'Get many messages',
        },
        {
          name: 'Move',
          value: 'move',
          description: 'Move a message to a folder',
          action: 'Move a message',
        },
        {
          name: 'Reply',
          value: 'reply',
          description: 'Reply to a message',
          action: 'Reply to a message',
        },
        {
          name: 'Send',
          value: 'send',
          description: 'Send a message',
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
    // ==================== DRAFT OPERATIONS ====================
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
          name: 'Delete',
          value: 'delete',
          description: 'Delete a draft',
          action: 'Delete a draft',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a draft',
          action: 'Get a draft',
        },
        {
          name: 'Send',
          value: 'send',
          description: 'Send a draft',
          action: 'Send a draft',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a draft',
          action: 'Update a draft',
        },
      ],
      default: 'create',
    },
    // ==================== FOLDER OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['folder'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a folder',
          action: 'Create a folder',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a folder',
          action: 'Delete a folder',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a folder',
          action: 'Get a folder',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many folders',
          action: 'Get many folders',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a folder',
          action: 'Update a folder',
        },
      ],
      default: 'getAll',
    },
    // ==================== FOLDER MESSAGE OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['folderMessage'],
        },
      },
      options: [
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many messages in a folder',
          action: 'Get many messages in a folder',
        },
      ],
      default: 'getAll',
    },
    // ==================== MESSAGE ATTACHMENT OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['messageAttachment'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add an attachment to a message',
          action: 'Add an attachment to a message',
        },
        {
          name: 'Download',
          value: 'download',
          description: 'Download an attachment from a message',
          action: 'Download an attachment from a message',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an attachment from a message',
          action: 'Get an attachment from a message',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many attachments from a message',
          action: 'Get many attachments from a message',
        },
      ],
      default: 'getAll',
    },
    // ==================== CALENDAR OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['calendar'],
        },
      },
      options: [
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many calendars',
          action: 'Get many calendars',
        },
      ],
      default: 'getAll',
    },
    // ==================== CALENDAR EVENT OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['calendarEvent'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a calendar event',
          action: 'Create a calendar event',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a calendar event',
          action: 'Delete a calendar event',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a calendar event',
          action: 'Get a calendar event',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many calendar events',
          action: 'Get many calendar events',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a calendar event',
          action: 'Update a calendar event',
        },
      ],
      default: 'getAll',
    },
    // ==================== CONTACT OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['contact'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a contact',
          action: 'Create a contact',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a contact',
          action: 'Delete a contact',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a contact',
          action: 'Get a contact',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many contacts',
          action: 'Get many contacts',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a contact',
          action: 'Update a contact',
        },
      ],
      default: 'getAll',
    },
    // ==================== MESSAGE FIELDS ====================
    // Message ID (Get, Delete, Move, Reply, Update)
    {
      displayName: 'Message ID',
      name: 'messageId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['delete', 'get', 'move', 'reply', 'update'],
        },
      },
      description: 'The ID of the message',
    },
    // To Recipients (Send)
    {
      displayName: 'To',
      name: 'toRecipients',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'Comma-separated list of email addresses of recipients',
    },
    // Subject (Send)
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'The subject of the message',
    },
    // Body Content (Send)
    {
      displayName: 'Body Content',
      name: 'bodyContent',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'The body content of the message',
    },
    // Body Content Type
    {
      displayName: 'Body Content Type',
      name: 'bodyContentType',
      type: 'options',
      options: [
        { name: 'HTML', value: 'html' },
        { name: 'Text', value: 'text' },
      ],
      default: 'html',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      description: 'The content type of the body',
    },
    // Folder ID (Move)
    {
      displayName: 'Folder',
      name: 'folderId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['move'],
        },
      },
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
      description: 'The destination folder',
    },
    // Reply Comment
    {
      displayName: 'Comment',
      name: 'comment',
      type: 'string',
      typeOptions: {
        rows: 3,
      },
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['reply'],
        },
      },
      description: 'The comment to include in the reply',
    },
    // Reply All
    {
      displayName: 'Reply All',
      name: 'replyAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['reply'],
        },
      },
      description: 'Whether to reply to all recipients',
    },
    // ==================== DRAFT FIELDS ====================
    {
      displayName: 'Draft ID',
      name: 'draftId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['draft'],
          operation: ['delete', 'get', 'send', 'update'],
        },
      },
      description: 'The ID of the draft',
    },
    // ==================== FOLDER FIELDS ====================
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['delete', 'get', 'update'],
        },
      },
      description: 'The ID of the folder',
    },
    {
      displayName: 'Folder Name',
      name: 'displayName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['create'],
        },
      },
      description: 'The name of the folder',
    },
    // ==================== CALENDAR EVENT FIELDS ====================
    {
      displayName: 'Calendar',
      name: 'calendarId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      displayOptions: {
        show: {
          resource: ['calendarEvent'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getCalendars',
            searchable: true,
          },
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
        },
      ],
      description: 'The calendar to use',
    },
    {
      displayName: 'Event ID',
      name: 'eventId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['calendarEvent'],
          operation: ['delete', 'get', 'update'],
        },
      },
      description: 'The ID of the calendar event',
    },
    // ==================== CONTACT FIELDS ====================
    {
      displayName: 'Contact ID',
      name: 'contactId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['contact'],
          operation: ['delete', 'get', 'update'],
        },
      },
      description: 'The ID of the contact',
    },
    // ==================== COMMON FIELDS ====================
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },
    // Additional Fields (Send Message)
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      options: [
        {
          displayName: 'Attachments',
          name: 'attachments',
          type: 'string',
          default: '',
          description: 'Comma-separated list of binary property names containing attachments',
        },
        {
          displayName: 'BCC Recipients',
          name: 'bccRecipients',
          type: 'string',
          default: '',
          description: 'Comma-separated list of email addresses for BCC',
        },
        {
          displayName: 'CC Recipients',
          name: 'ccRecipients',
          type: 'string',
          default: '',
          description: 'Comma-separated list of email addresses for CC',
        },
        {
          displayName: 'Importance',
          name: 'importance',
          type: 'options',
          options: [
            { name: 'Low', value: 'low' },
            { name: 'Normal', value: 'normal' },
            { name: 'High', value: 'high' },
          ],
          default: 'normal',
          description: 'The importance of the message',
        },
        {
          displayName: 'Read Receipt Requested',
          name: 'isReadReceiptRequested',
          type: 'boolean',
          default: false,
          description: 'Whether a read receipt is requested',
        },
        {
          displayName: 'Reply To',
          name: 'replyTo',
          type: 'string',
          default: '',
          description: 'Email addresses to use when replying',
        },
        {
          displayName: 'Save To Sent Items',
          name: 'saveToSentItems',
          type: 'boolean',
          default: true,
          description: 'Whether to save the message to Sent Items',
        },
      ],
    },
    // Filters (GetAll Message)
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
          displayName: 'Filter',
          name: 'filter',
          type: 'string',
          default: '',
          placeholder: "e.g. isRead eq false",
          description: 'OData filter query',
        },
        {
          displayName: 'Has Attachments',
          name: 'hasAttachments',
          type: 'boolean',
          default: false,
          description: 'Whether to filter messages with attachments',
        },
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
          description: 'The folder to get messages from',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication', 'HITL'],
    subcategories: {
      HITL: ['Human in the Loop'],
    },
    alias: ['email', 'human', 'form', 'wait', 'hitl', 'approval', 'microsoft', 'mail'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftoutlook/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftOutlookNode;