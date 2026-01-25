// lib/nodes/definitions/Gmail.node.ts
// Ejemplo de definición de nodo estilo n8n
// Este archivo define todas las propiedades, credenciales y comportamiento del nodo Gmail

import type { INodeTypeDescription } from '../types/node-definition.types';

export const GmailNode: INodeTypeDescription = {
  name: 'gmail',
  displayName: 'Gmail',
  description: 'Send and receive emails using Gmail',
  icon: '/logos/gmail.png',
  group: ['transform'],
  version: [1, 2],
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  
  inputs: ['main'],
  outputs: ['main'],
  
  credentials: [
    {
      name: 'gmailOAuth2Api',
      displayName: 'Gmail OAuth2',
      required: true,
    },
  ],
  
  properties: [
    // ============ RESOURCE ============
    {
      name: 'resource',
      displayName: 'Resource',
      type: 'options',
      default: 'message',
      noDataExpression: true,
      options: [
        {
          name: 'Message',
          value: 'message',
          description: 'Work with email messages',
        },
        {
          name: 'Draft',
          value: 'draft',
          description: 'Work with email drafts',
        },
        {
          name: 'Label',
          value: 'label',
          description: 'Work with labels',
        },
        {
          name: 'Thread',
          value: 'thread',
          description: 'Work with email threads',
        },
      ],
    },
    
    // ============ OPERATION (Message) ============
    {
      name: 'operation',
      displayName: 'Operation',
      type: 'options',
      default: 'send',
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
          description: 'Send a new email',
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
          description: 'Get a specific email',
          action: 'Get an email',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get multiple emails',
          action: 'Get many emails',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an email',
          action: 'Delete an email',
        },
      ],
    },
    
    // ============ SEND OPERATION FIELDS ============
    {
      name: 'to',
      displayName: 'To',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'recipient@email.com',
      description: 'Email address of the recipient',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send', 'reply'],
        },
      },
    },
    {
      name: 'subject',
      displayName: 'Subject',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'Email subject',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
    },
    {
      name: 'message',
      displayName: 'Message',
      type: 'string',
      default: '',
      required: true,
      description: 'The body of the email',
      typeOptions: {
        rows: 5,
      },
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send', 'reply'],
        },
      },
    },
    {
      name: 'messageFormat',
      displayName: 'Message Format',
      type: 'options',
      default: 'text',
      options: [
        { name: 'Plain Text', value: 'text' },
        { name: 'HTML', value: 'html' },
      ],
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send', 'reply'],
        },
      },
    },
    
    // ============ GET OPERATION FIELDS ============
    {
      name: 'messageId',
      displayName: 'Message ID',
      type: 'string',
      default: '',
      required: true,
      description: 'The ID of the message to retrieve',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['get', 'delete'],
        },
      },
    },
    
    // ============ GET ALL OPERATION FIELDS ============
    {
      name: 'returnAll',
      displayName: 'Return All',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a limit',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['getAll'],
        },
      },
    },
    {
      name: 'limit',
      displayName: 'Limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
    },
    {
      name: 'filters',
      displayName: 'Filters',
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
          name: 'query',
          displayName: 'Query',
          type: 'string',
          default: '',
          description: 'Gmail search query (e.g., "from:someone@email.com")',
          placeholder: 'is:unread',
        },
        {
          name: 'labelIds',
          displayName: 'Labels',
          type: 'multiOptions',
          default: [],
          description: 'Filter by labels',
          typeOptions: {
            loadOptionsMethod: 'getLabels',
          },
        },
        {
          name: 'includeSpamTrash',
          displayName: 'Include Spam & Trash',
          type: 'boolean',
          default: false,
        },
      ],
    },
    
    // ============ ADDITIONAL OPTIONS ============
    {
      name: 'options',
      displayName: 'Options',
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
          name: 'cc',
          displayName: 'CC',
          type: 'string',
          default: '',
          description: 'CC recipients (comma-separated)',
        },
        {
          name: 'bcc',
          displayName: 'BCC',
          type: 'string',
          default: '',
          description: 'BCC recipients (comma-separated)',
        },
        {
          name: 'replyTo',
          displayName: 'Reply To',
          type: 'string',
          default: '',
          description: 'Reply-to address',
        },
        {
          name: 'attachments',
          displayName: 'Attachments',
          type: 'string',
          default: '',
          description: 'Binary property names (comma-separated)',
        },
      ],
    },
  ],
  
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.gmail/',
  
  codex: {
    categories: ['Communication', 'Productivity'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'google mail', 'gMail'],
  },
  
  defaults: {
    name: 'Gmail',
    color: '#EA4335',
  },
};

export default GmailNode;