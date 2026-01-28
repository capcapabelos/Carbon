// lib/nodes/facebook/FacebookGraphApi.node.ts
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const facebookGraphApiNode: INodeTypeDescription = {
  displayName: 'Facebook Graph API',
  name: 'n8n-nodes-base.facebookGraphApi',
  icon: 'file:facebook.svg',
  group: ['transform'],
  version: 1,
  description: 'Interacts with Facebook using the Graph API',
  defaults: {
    name: 'Facebook Graph API',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'facebookGraphApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Host URL',
      name: 'hostUrl',
      type: 'options',
      options: [
        {
          name: 'Default',
          value: 'graph.facebook.com',
        },
        {
          name: 'Video Uploads',
          value: 'graph-video.facebook.com',
        },
      ],
      default: 'graph.facebook.com',
      description: 'The Host URL of the request',
      required: true,
    },
    {
      displayName: 'HTTP Request Method',
      name: 'httpRequestMethod',
      type: 'options',
      options: [
        { name: 'GET', value: 'GET' },
        { name: 'POST', value: 'POST' },
        { name: 'DELETE', value: 'DELETE' },
      ],
      default: 'GET',
      description: 'The HTTP Method to be used for the request',
      required: true,
    },
    {
      displayName: 'Graph API Version',
      name: 'graphApiVersion',
      type: 'options',
      options: [
        { name: 'Default', value: '' },
        { name: 'v20.0', value: 'v20.0' },
        { name: 'v19.0', value: 'v19.0' },
        { name: 'v18.0', value: 'v18.0' },
        { name: 'v17.0', value: 'v17.0' },
        { name: 'v16.0', value: 'v16.0' },
        { name: 'v15.0', value: 'v15.0' },
      ],
      default: 'v18.0',
      description: 'The version of the Graph API to use',
      required: true,
    },
    {
      displayName: 'Node',
      name: 'node',
      type: 'string',
      default: '',
      description: 'The node on which to operate (e.g., "me", a Page ID, etc.)',
      placeholder: 'me',
      required: true,
    },
    {
      displayName: 'Edge',
      name: 'edge',
      type: 'string',
      default: '',
      description: 'Edge of the node (e.g., "posts", "photos", "feed")',
      placeholder: 'posts',
    },
    {
      displayName: 'Send Binary File',
      name: 'sendBinaryData',
      type: 'boolean',
      displayOptions: {
        show: {
          httpRequestMethod: ['POST'],
        },
      },
      default: false,
      description: 'Whether binary data should be sent as body',
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      displayOptions: {
        hide: {
          sendBinaryData: [false],
        },
        show: {
          httpRequestMethod: ['POST'],
        },
      },
      hint: 'The name of the input binary field containing the file',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'Fields',
          name: 'fields',
          placeholder: 'Add Field',
          type: 'fixedCollection',
          typeOptions: {
            multipleValues: true,
          },
          displayOptions: {
            show: {
              '/httpRequestMethod': ['GET'],
            },
          },
          description: 'The list of fields to request',
          default: {},
          options: [
            {
              name: 'field',
              displayName: 'Field',
              values: [
                {
                  displayName: 'Name',
                  name: 'name',
                  type: 'string',
                  default: '',
                  description: 'Name of the field',
                },
              ],
            },
          ],
        },
        {
          displayName: 'Query Parameters',
          name: 'queryParameters',
          placeholder: 'Add Parameter',
          type: 'fixedCollection',
          typeOptions: {
            multipleValues: true,
          },
          description: 'The query parameters to send',
          default: {},
          options: [
            {
              name: 'parameter',
              displayName: 'Parameter',
              values: [
                {
                  displayName: 'Name',
                  name: 'name',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Value',
                  name: 'value',
                  type: 'string',
                  default: '',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  codex: {
    categories: ['Marketing & Content', 'Development'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.facebookgraphapi/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/facebookgraph/' },
      ],
    },
  },
};

export default facebookGraphApiNode;