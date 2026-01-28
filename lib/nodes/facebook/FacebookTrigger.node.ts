// lib/nodes/facebook/FacebookTrigger.node.ts
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const facebookTriggerNode: INodeTypeDescription = {
  displayName: 'Facebook Trigger',
  name: 'n8n-nodes-base.facebookTrigger',
  icon: 'file:facebook.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["appId"] + "/" + $parameter["object"]}}',
  description: 'Starts the workflow when Facebook events occur',
  defaults: {
    name: 'Facebook Trigger',
  },
  inputs: [],
  outputs: ['main'],
  credentials: [
    {
      name: 'facebookGraphAppApi',
      required: true,
    },
  ],
  webhooks: [
    {
      name: 'setup',
      httpMethod: 'GET',
      responseMode: 'onReceived',
      path: 'webhook',
    },
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],
  properties: [
    {
      displayName: 'App ID',
      name: 'appId',
      type: 'string',
      required: true,
      default: '',
      description: 'Facebook App ID',
    },
    {
      displayName: 'Object',
      name: 'object',
      type: 'options',
      options: [
        { name: 'Ad Account', value: 'adAccount' },
        { name: 'Application', value: 'application' },
        { name: 'Group', value: 'group' },
        { name: 'Instagram', value: 'instagram' },
        { name: 'Page', value: 'page' },
        { name: 'Permissions', value: 'permissions' },
        { name: 'User', value: 'user' },
        { name: 'Whatsapp Business Account', value: 'whatsappBusinessAccount' },
      ],
      required: true,
      default: 'page',
      description: 'The object to subscribe to',
    },
    {
      displayName: 'Field Names or IDs',
      name: 'fields',
      type: 'multiOptions',
      typeOptions: {
        loadOptionsMethod: 'getObjectFields',
        loadOptionsDependsOn: ['object'],
      },
      default: [],
      description: 'The set of fields to subscribe to',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      default: {},
      placeholder: 'Add option',
      options: [
        {
          displayName: 'Include Values',
          name: 'includeValues',
          type: 'boolean',
          default: true,
          description: 'Whether change notifications should include the new values',
        },
      ],
    },
  ],
  codex: {
    categories: ['Marketing & Content'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.facebooktrigger/' },
      ],
    },
  },
};

export default facebookTriggerNode;