// lib/nodes/whatsapp/WhatsApp.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const whatsappNode: INodeTypeDescription = {
  displayName: 'WhatsApp Business Cloud',
  name: 'n8n-nodes-base.whatsApp',
  icon: 'file:whatsapp.svg',
  group: ['output'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '={{ $parameter["resource"] + ": " + $parameter["operation"] }}',
  description: 'Access WhatsApp Business Cloud API',
  defaults: {
    name: 'WhatsApp Business Cloud',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'whatsAppApi',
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
        { name: 'Message', value: 'message' },
        { name: 'Media', value: 'media' },
      ],
      default: 'message',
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
        { name: 'Send', value: 'send', action: 'Send message' },
        { name: 'Send Template', value: 'sendTemplate', action: 'Send template' },
      ],
      default: 'sendTemplate',
    },
    // Media Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['media'] },
      },
      options: [
        { name: 'Upload', value: 'mediaUpload', action: 'Upload media' },
        { name: 'Download', value: 'mediaUrlGet', action: 'Download media' },
        { name: 'Delete', value: 'mediaDelete', action: 'Delete media' },
      ],
      default: 'mediaUpload',
    },
    // Phone Number ID
    {
      displayName: 'Sender Phone Number (or ID)',
      name: 'phoneNumberId',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getPhoneNumbers',
      },
      default: '',
      required: true,
      displayOptions: {
        show: { resource: ['message', 'media'] },
      },
      description: "The ID of the business account's phone number",
    },
    // Recipient Phone Number
    {
      displayName: "Recipient's Phone Number",
      name: 'recipientPhoneNumber',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: { resource: ['message'] },
      },
      hint: 'When entering a phone number, make sure to include the country code',
      description: 'Phone number of the recipient of the message',
    },
    // Message Type
    {
      displayName: 'Message Type',
      name: 'messageType',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
        },
      },
      options: [
        { name: 'Audio', value: 'audio' },
        { name: 'Contacts', value: 'contacts' },
        { name: 'Document', value: 'document' },
        { name: 'Image', value: 'image' },
        { name: 'Location', value: 'location' },
        { name: 'Text', value: 'text' },
        { name: 'Video', value: 'video' },
      ],
      default: 'text',
      description: 'The type of the message',
    },
    // Text Body
    {
      displayName: 'Text Body',
      name: 'textBody',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['text'],
        },
      },
      description: 'The body of the message (max 4096 characters)',
    },
    // Location fields
    {
      displayName: 'Longitude',
      name: 'longitude',
      type: 'number',
      required: true,
      default: 0,
      typeOptions: { minValue: -180, maxValue: 180 },
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['location'],
        },
      },
    },
    {
      displayName: 'Latitude',
      name: 'latitude',
      type: 'number',
      required: true,
      default: 0,
      typeOptions: { minValue: -90, maxValue: 90 },
      displayOptions: {
        show: {
          resource: ['message'],
          operation: ['send'],
          messageType: ['location'],
        },
      },
    },
    // Media Source
    {
      displayName: 'Take Media From',
      name: 'mediaPath',
      type: 'options',
      default: 'useMediaLink',
      displayOptions: {
        show: {
          operation: ['send'],
          messageType: ['image', 'video', 'audio', 'document'],
        },
      },
      options: [
        { name: 'Link', value: 'useMediaLink', description: 'WhatsApp will download the media from a URL' },
        { name: 'WhatsApp Media', value: 'useMediaId', description: 'Use an ID if you have already uploaded the media' },
        { name: 'n8n', value: 'useMedian8n', description: 'Upload binary data passed into this node' },
      ],
    },
    // Media Link
    {
      displayName: 'Link',
      name: 'mediaLink',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['send'],
          messageType: ['image', 'video', 'audio', 'document'],
          mediaPath: ['useMediaLink'],
        },
      },
      description: 'Link of the media to be sent',
    },
    // Media ID
    {
      displayName: 'Media ID',
      name: 'mediaId',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['send'],
          messageType: ['image', 'video', 'audio', 'document'],
          mediaPath: ['useMediaId'],
        },
      },
      description: 'ID of the media to be sent',
    },
    // Binary Property Name
    {
      displayName: 'Input Binary Field',
      name: 'mediaPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      displayOptions: {
        show: {
          operation: ['send'],
          messageType: ['image', 'video', 'audio', 'document'],
          mediaPath: ['useMedian8n'],
        },
      },
      description: 'The name of the input field containing the binary file data',
    },
    // Template
    {
      displayName: 'Template',
      name: 'template',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getTemplates',
      },
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['sendTemplate'],
          resource: ['message'],
        },
      },
      description: 'Name of the template',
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
          resource: ['message'],
          operation: ['send'],
          messageType: ['text'],
        },
      },
      options: [
        {
          displayName: 'Show URL Previews',
          name: 'previewUrl',
          type: 'boolean',
          default: false,
          description: 'Whether to display URL previews in text messages',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication', 'HITL'],
    subcategories: {
      HITL: ['Human in the Loop'],
    },
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.whatsapp/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/whatsapp/' },
      ],
    },
  },
};

export default whatsappNode;