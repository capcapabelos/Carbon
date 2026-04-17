// lib/nodes/http/HttpRequest.node.ts
// Definición completa del nodo HTTP Request para n8n
// v4.2: Nodo genérico para hacer peticiones HTTP a cualquier API

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const httpRequestIcon = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAiIGhlaWdodD0iNDAiIHZpZXdCb3g9IjAgMCA0MCA0MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4NCjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNNDAgMjBDNDAgOC45NTMxNCAzMS4wNDY5IDAgMjAgMEM4Ljk1MzE0IDAgMCA4Ljk1MzE0IDAgMjBDMCAzMS4wNDY5IDguOTUzMTQgNDAgMjAgNDBDMzEuMDQ2OSA0MCA0MCAzMS4wNDY5IDQwIDIwWk0yMCAzNi45NDU4QzE4Ljg4NTIgMzYuOTQ1OCAxNy4xMzc4IDM1Ljk2NyAxNS40OTk4IDMyLjY5ODVDMTQuNzk2NCAzMS4yOTE4IDE0LjE5NjEgMjkuNTQzMSAxMy43NTI2IDI3LjY4NDdIMjYuMTg5OEMyNS44MDQ1IDI5LjU0MDMgMjUuMjA0NCAzMS4yOTAxIDI0LjUwMDIgMzIuNjk4NUMyMi44NjIyIDM1Ljk2NyAyMS4xMTQ4IDM2Ljk0NTggMjAgMzYuOTQ1OFpNMTIuOTA2NCAyMEMxMi45MDY0IDIxLjYwOTcgMTMuMDA4NyAyMy4xNjQgMTMuMjAwMyAyNC42MzA1SDI2Ljc5OTdDMjYuOTkxMyAyMy4xNjQgMjcuMDkzNiAyMS42MDk3IDI3LjA5MzYgMjBDMjcuMDkzNiAxOC4zOTAzIDI2Ljk5MTMgMTYuODM2IDI2Ljc5OTcgMTUuMzY5NUgxMy4yMDAzQzEzLjAwODcgMTYuODM2IDEyLjkwNjQgMTguMzkwMyAxMi45MDY0IDIwWk0yMCAzLjA1NDE5QzIxLjExNDkgMy4wNTQxOSAyMi44NjIyIDQuMDMwNzggMjQuNTAwMSA3LjMwMDM5QzI1LjIwNjYgOC43MTQwOCAyNS44MDcyIDEwLjQwNjcgMjYuMTkyIDEyLjMxNTNIMTMuNzUwMUMxNC4xOTMzIDEwLjQwNDcgMTQuNzk0MiA4LjcxMjU0IDE1LjQ5OTggNy4zMDA2NEMxNy4xMzc3IDQuMDMwODMgMTguODg1MSAzLjA1NDE5IDIwIDMuMDU0MTlaTTMwLjE0NzggMjBDMzAuMTQ3OCAxOC40MDk5IDMwLjA1NDMgMTYuODYxNyAyOS44MjI3IDE1LjM2OTVIMzYuMzA0MkMzNi43MjUyIDE2Ljg0MiAzNi45NDU4IDE4LjM5NjQgMzYuOTQ1OCAyMEMzNi45NDU4IDIxLjYwMzYgMzYuNzI1MiAyMy4xNTggMzYuMzA0MiAyNC42MzA1SDI5LjgyMjdDMzAuMDU0MyAyMy4xMzgzIDMwLjE0NzggMjEuNTkwMSAzMC4xNDc4IDIwWk0yNi4yNzY3IDQuMjU1MTJDMjcuNjM2NSA2LjM2MDE5IDI4LjcxMSA5LjEzMiAyOS4zNzc0IDEyLjMxNTNIMzUuMTA0NkMzMy4yNTExIDguNjY4IDMwLjEwNyA1Ljc4MzQ2IDI2LjI3NjcgNC4yNTUxMlpNMTAuNjIyNiAxMi4zMTUzSDQuODkyOTNDNi43NTE0NyA4LjY2Nzg0IDkuODkzNTEgNS43ODM0MSAxMy43MjMyIDQuMjU1MTNDMTIuMzYzNSA2LjM2MDIxIDExLjI4OSA5LjEzMjAxIDEwLjYyMjYgMTIuMzE1M1pNMy4wNTQxOSAyMEMzLjA1NDE5IDIxLjYwMyAzLjI3NzQzIDIzLjE1NzUgMy42OTQ4NCAyNC42MzA1SDEwLjEyMTdDOS45NDYxOSAyMy4xNDIgOS44NTIyMiAyMS41OTQzIDkuODUyMjIgMjBDOS44NTIyMiAxOC40MDU3IDkuOTQ2MTkgMTYuODU4IDEwLjEyMTcgMTUuMzY5NUgzLjY5NDg0QzMuMjc3NDMgMTYuODQyNSAzLjA1NDE5IDE4LjM5NyAzLjA1NDE5IDIwWk0yNi4yNzY2IDM1Ljc0MjdDMjcuNjM2NSAzMy42MzkzIDI4LjcxMSAzMC44NjggMjkuMzc3NCAyNy42ODQ3SDM1LjEwNDZDMzMuMjUxIDMxLjMzMjIgMzAuMTA2OCAzNC4yMTc5IDI2LjI3NjYgMzUuNzQyN1pNMTMuNzIzNCAzNS43NDI3QzkuODkzNjkgMzQuMjE3OSA2Ljc1MTU1IDMxLjMzMjQgNC44OTI5MyAyNy42ODQ3SDEwLjYyMjZDMTEuMjg5IDMwLjg2OCAxMi4zNjM1IDMzLjYzOTMgMTMuNzIzNCAzNS43NDI3WiIgZmlsbD0iIzNBNDJFOSIvPg0KPC9zdmc+';

/**
 * HTTP Request Node - Hace peticiones HTTP a cualquier URL
 * Soporta: No Auth, Bearer, Basic, Header, Query, Digest
 * Es el "Swiss Army Knife" de n8n para conectar con cualquier API
 */
export const httpRequestNode: INodeTypeDescription = {
  displayName: 'HTTP Request',
  name: 'n8n-nodes-base.httpRequest',
  icon: httpRequestIcon,
  iconColor: '#0013CB',
  group: ['output'],
  version: [1, 2, 3, 4, 4.1, 4.2, 4.3, 4.4],
  defaultVersion: 4.2,
  subtitle: '={{$parameter["method"] + ": " + $parameter["url"]}}',
  description: 'Makes an HTTP request and returns the response data',
  defaults: {
    name: 'HTTP Request',
  },

  // ============================================================================
  // CREDENTIALS
  // ============================================================================
  credentials: [
    {
      name: 'httpBearerAuth',
      displayName: 'Bearer Auth',
      required: true,
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
          genericAuthType: ['httpBearerAuth'],
        },
      },
    },
    {
      name: 'httpBasicAuth',
      displayName: 'Basic Auth',
      required: true,
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
          genericAuthType: ['httpBasicAuth'],
        },
      },
    },
    {
      name: 'httpHeaderAuth',
      displayName: 'Header Auth',
      required: true,
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
          genericAuthType: ['httpHeaderAuth'],
        },
      },
    },
    {
      name: 'httpQueryAuth',
      displayName: 'Query Auth',
      required: true,
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
          genericAuthType: ['httpQueryAuth'],
        },
      },
    },
    {
      name: 'httpDigestAuth',
      displayName: 'Digest Auth',
      required: true,
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
          genericAuthType: ['httpDigestAuth'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Core Nodes'],
    alias: ['API', 'Request', 'URL', 'Build', 'cURL', 'fetch', 'wget'],
    subcategories: {
      'Core Nodes': ['Helpers'],
    },
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'None',
          value: 'none',
          description: 'No authentication',
        },
        {
          name: 'Generic Credential Type',
          value: 'genericCredentialType',
          description: 'Use a generic credential (Bearer, Basic, Header, Query, Digest)',
        },
        {
          name: 'Predefined Credential Type',
          value: 'predefinedCredentialType',
          description: 'Use a credential type from a specific service',
        },
      ],
      default: 'none',
    },

    // ---------- Generic Auth Type Selector ----------
    {
      displayName: 'Credential Type',
      name: 'genericAuthType',
      type: 'options',
      displayOptions: {
        show: {
          authentication: ['genericCredentialType'],
        },
      },
      options: [
        {
          name: 'Bearer Auth',
          value: 'httpBearerAuth',
        },
        {
          name: 'Basic Auth',
          value: 'httpBasicAuth',
        },
        {
          name: 'Header Auth',
          value: 'httpHeaderAuth',
        },
        {
          name: 'Query Auth',
          value: 'httpQueryAuth',
        },
        {
          name: 'Digest Auth',
          value: 'httpDigestAuth',
        },
      ],
      default: 'httpBearerAuth',
      description: 'The type of generic authentication to use',
    },

    // ---------- Predefined Credential Type ----------
    {
      displayName: 'Credential Type',
      name: 'nodeCredentialType',
      type: 'string',
      default: '',
      placeholder: 'e.g. githubApi',
      description: 'The name of the predefined credential type to use (e.g. githubApi, slackApi)',
      displayOptions: {
        show: {
          authentication: ['predefinedCredentialType'],
        },
      },
    },

    // ============================================================================
    // REQUEST CONFIGURATION
    // ============================================================================

    // ---------- Method ----------
    {
      displayName: 'Method',
      name: 'method',
      type: 'options',
      options: [
        { name: 'DELETE', value: 'DELETE' },
        { name: 'GET', value: 'GET' },
        { name: 'HEAD', value: 'HEAD' },
        { name: 'OPTIONS', value: 'OPTIONS' },
        { name: 'PATCH', value: 'PATCH' },
        { name: 'POST', value: 'POST' },
        { name: 'PUT', value: 'PUT' },
      ],
      default: 'GET',
      description: 'The HTTP method to use',
    },

    // ---------- URL ----------
    {
      displayName: 'URL',
      name: 'url',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. https://api.example.com/endpoint',
      description: 'The URL to make the request to',
    },

    // ============================================================================
    // SEND - Qué enviar con la petición
    // ============================================================================

    // ---------- Send Query Parameters ----------
    {
      displayName: 'Send Query Parameters',
      name: 'sendQuery',
      type: 'boolean',
      default: false,
      description: 'Whether the request has query string parameters',
    },

    {
      displayName: 'Specify Query Parameters',
      name: 'specifyQuery',
      type: 'options',
      displayOptions: {
        show: {
          sendQuery: [true],
        },
      },
      options: [
        {
          name: 'Using Fields Below',
          value: 'keypair',
        },
        {
          name: 'Using JSON',
          value: 'json',
        },
      ],
      default: 'keypair',
    },

    // Query Parameters - Key/Value pairs
    {
      displayName: 'Query Parameters',
      name: 'queryParameters',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          sendQuery: [true],
          specifyQuery: ['keypair'],
        },
      },
      placeholder: 'Add Parameter',
      default: {
        parameters: [],
      },
      options: [
        {
          name: 'parameters',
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

    // Query Parameters - JSON
    {
      displayName: 'JSON',
      name: 'jsonQuery',
      type: 'json',
      default: '{}',
      placeholder: '{"key": "value"}',
      description: 'Query parameters as JSON object',
      displayOptions: {
        show: {
          sendQuery: [true],
          specifyQuery: ['json'],
        },
      },
    },

    // ---------- Send Headers ----------
    {
      displayName: 'Send Headers',
      name: 'sendHeaders',
      type: 'boolean',
      default: false,
      description: 'Whether the request has custom headers',
    },

    {
      displayName: 'Specify Headers',
      name: 'specifyHeaders',
      type: 'options',
      displayOptions: {
        show: {
          sendHeaders: [true],
        },
      },
      options: [
        {
          name: 'Using Fields Below',
          value: 'keypair',
        },
        {
          name: 'Using JSON',
          value: 'json',
        },
      ],
      default: 'keypair',
    },

    // Headers - Key/Value pairs
    {
      displayName: 'Header Parameters',
      name: 'headerParameters',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          sendHeaders: [true],
          specifyHeaders: ['keypair'],
        },
      },
      placeholder: 'Add Header',
      default: {
        parameters: [],
      },
      options: [
        {
          name: 'parameters',
          displayName: 'Header',
          values: [
            {
              displayName: 'Name',
              name: 'name',
              type: 'string',
              default: '',
              placeholder: 'e.g. Content-Type',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              placeholder: 'e.g. application/json',
            },
          ],
        },
      ],
    },

    // Headers - JSON
    {
      displayName: 'JSON',
      name: 'jsonHeaders',
      type: 'json',
      default: '{}',
      placeholder: '{"Content-Type": "application/json"}',
      description: 'Headers as JSON object',
      displayOptions: {
        show: {
          sendHeaders: [true],
          specifyHeaders: ['json'],
        },
      },
    },

    // ---------- Send Body ----------
    {
      displayName: 'Send Body',
      name: 'sendBody',
      type: 'boolean',
      default: false,
      description: 'Whether the request has a body',
      displayOptions: {
        hide: {
          method: ['GET', 'HEAD'],
        },
      },
    },

    // Body Content Type
    {
      displayName: 'Body Content Type',
      name: 'contentType',
      type: 'options',
      displayOptions: {
        show: {
          sendBody: [true],
        },
      },
      options: [
        {
          name: 'JSON',
          value: 'json',
        },
        {
          name: 'Form URL Encoded',
          value: 'form-urlencoded',
        },
        {
          name: 'Form Data (Multipart)',
          value: 'multipart-form-data',
        },
        {
          name: 'Raw',
          value: 'raw',
        },
        {
          name: 'Binary (File)',
          value: 'binaryData',
        },
      ],
      default: 'json',
      description: 'The content type of the request body',
    },

    // Body - Specify Method
    {
      displayName: 'Specify Body',
      name: 'specifyBody',
      type: 'options',
      displayOptions: {
        show: {
          sendBody: [true],
          contentType: ['json'],
        },
      },
      options: [
        {
          name: 'Using Fields Below',
          value: 'keypair',
        },
        {
          name: 'Using JSON',
          value: 'json',
        },
      ],
      default: 'keypair',
    },

    // Body - Key/Value pairs
    {
      displayName: 'Body Parameters',
      name: 'bodyParameters',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          sendBody: [true],
          specifyBody: ['keypair'],
          contentType: ['json', 'form-urlencoded', 'multipart-form-data'],
        },
      },
      placeholder: 'Add Parameter',
      default: {
        parameters: [],
      },
      options: [
        {
          name: 'parameters',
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

    // Body - JSON
    {
      displayName: 'JSON',
      name: 'jsonBody',
      type: 'json',
      default: '{}',
      placeholder: '{"key": "value"}',
      description: 'Request body as JSON',
      displayOptions: {
        show: {
          sendBody: [true],
          specifyBody: ['json'],
          contentType: ['json'],
        },
      },
    },

    // Body - Raw
    {
      displayName: 'Body',
      name: 'rawBody',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      placeholder: 'Raw request body content',
      description: 'The raw body content to send',
      displayOptions: {
        show: {
          sendBody: [true],
          contentType: ['raw'],
        },
      },
    },

    // Raw Content Type
    {
      displayName: 'Content Type',
      name: 'rawContentType',
      type: 'string',
      default: 'text/plain',
      placeholder: 'e.g. text/plain, text/xml, text/html',
      description: 'The MIME type for the raw body',
      displayOptions: {
        show: {
          sendBody: [true],
          contentType: ['raw'],
        },
      },
    },

    // Binary Property Name
    {
      displayName: 'Input Binary Field',
      name: 'inputDataFieldName',
      type: 'string',
      default: 'data',
      description: 'The name of the incoming binary field containing the file to upload',
      displayOptions: {
        show: {
          sendBody: [true],
          contentType: ['binaryData'],
        },
      },
    },

    // ============================================================================
    // OPTIONS (Collection)
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        // -- Response --
        {
          displayName: 'Response',
          name: 'response',
          type: 'fixedCollection',
          default: {},
          placeholder: 'Add Response Option',
          options: [
            {
              displayName: 'Response',
              name: 'response',
              values: [
                {
                  displayName: 'Include Full Response',
                  name: 'fullResponse',
                  type: 'boolean',
                  default: false,
                  description:
                    'Whether to return the full response (headers, status code, body) instead of just the body',
                },
                {
                  displayName: 'Response Format',
                  name: 'responseFormat',
                  type: 'options',
                  options: [
                    { name: 'Autodetect', value: 'autodetect' },
                    { name: 'JSON', value: 'json' },
                    { name: 'Text', value: 'text' },
                    { name: 'File (Binary)', value: 'file' },
                  ],
                  default: 'autodetect',
                  description: 'How to format the response body',
                },
                {
                  displayName: 'Output Binary Field Name',
                  name: 'outputPropertyName',
                  type: 'string',
                  default: 'data',
                  description: 'Name of the binary property to write the response to',
                  displayOptions: {
                    show: {
                      responseFormat: ['file'],
                    },
                  },
                },
              ],
            },
          ],
        },

        // -- Pagination --
        {
          displayName: 'Pagination',
          name: 'pagination',
          type: 'fixedCollection',
          default: {},
          placeholder: 'Add Pagination',
          options: [
            {
              displayName: 'Pagination',
              name: 'pagination',
              values: [
                {
                  displayName: 'Pagination Mode',
                  name: 'paginationMode',
                  type: 'options',
                  options: [
                    {
                      name: 'Off',
                      value: 'off',
                    },
                    {
                      name: 'Update a Parameter in Each Request',
                      value: 'update',
                    },
                    {
                      name: 'Response Contains Next URL',
                      value: 'responseContainsNextURL',
                    },
                  ],
                  default: 'off',
                  description: 'How to handle paginated responses',
                },
                {
                  displayName: 'Next URL',
                  name: 'nextURL',
                  type: 'string',
                  default: '',
                  placeholder: '={{$response.body.next}}',
                  description: 'Expression to extract the next page URL from the response',
                  displayOptions: {
                    show: {
                      paginationMode: ['responseContainsNextURL'],
                    },
                  },
                },
                {
                  displayName: 'Max Pages',
                  name: 'maxRequests',
                  type: 'number',
                  default: 10,
                  description: 'Maximum number of pages to request',
                  typeOptions: {
                    minValue: 1,
                  },
                },
                {
                  displayName: 'Request Interval (ms)',
                  name: 'requestInterval',
                  type: 'number',
                  default: 0,
                  description: 'Time to wait between requests in milliseconds',
                  typeOptions: {
                    minValue: 0,
                  },
                },
              ],
            },
          ],
        },

        // -- Proxy --
        {
          displayName: 'Proxy',
          name: 'proxy',
          type: 'string',
          default: '',
          placeholder: 'e.g. http://proxy:8080',
          description: 'HTTP proxy to use for the request',
        },

        // -- Timeout --
        {
          displayName: 'Timeout (ms)',
          name: 'timeout',
          type: 'number',
          default: 10000,
          description: 'Time in milliseconds to wait for a response before aborting',
          typeOptions: {
            minValue: 1,
          },
        },

        // -- Batching --
        {
          displayName: 'Batching',
          name: 'batching',
          type: 'fixedCollection',
          default: {},
          placeholder: 'Add Batching',
          options: [
            {
              displayName: 'Batching',
              name: 'batch',
              values: [
                {
                  displayName: 'Items per Batch',
                  name: 'batchSize',
                  type: 'number',
                  default: 1,
                  description: 'Number of items to send in each batch',
                  typeOptions: {
                    minValue: 1,
                  },
                },
                {
                  displayName: 'Batch Interval (ms)',
                  name: 'batchInterval',
                  type: 'number',
                  default: 1000,
                  description: 'Time in ms to wait between batches',
                  typeOptions: {
                    minValue: 0,
                  },
                },
              ],
            },
          ],
        },

        // -- Redirects --
        {
          displayName: 'Redirects',
          name: 'redirect',
          type: 'fixedCollection',
          default: {},
          placeholder: 'Add Redirect Option',
          options: [
            {
              displayName: 'Redirect',
              name: 'redirect',
              values: [
                {
                  displayName: 'Follow Redirects',
                  name: 'followRedirects',
                  type: 'boolean',
                  default: true,
                  description: 'Whether to follow HTTP redirects',
                },
                {
                  displayName: 'Max Redirects',
                  name: 'maxRedirects',
                  type: 'number',
                  default: 21,
                  description: 'Maximum number of redirects to follow',
                  typeOptions: {
                    minValue: 0,
                  },
                },
              ],
            },
          ],
        },

        // -- Ignore SSL Issues --
        {
          displayName: 'Ignore SSL Issues',
          name: 'allowUnauthorizedCerts',
          type: 'boolean',
          default: false,
          description:
            'Whether to allow connections to servers with invalid/self-signed SSL certificates',
        },

        // -- Low-Level HTTP Quirks --
        {
          displayName: 'Array Format in Query Parameters',
          name: 'queryParameterArrays',
          type: 'options',
          options: [
            {
              name: 'No Brackets',
              value: 'repeat',
              description: 'e.g. foo=bar&foo=baz',
            },
            {
              name: 'Brackets Only',
              value: 'brackets',
              description: 'e.g. foo[]=bar&foo[]=baz',
            },
            {
              name: 'Brackets with Indices',
              value: 'indices',
              description: 'e.g. foo[0]=bar&foo[1]=baz',
            },
          ],
          default: 'brackets',
          description: 'How to encode array values in query parameters',
        },
      ],
    },
  ],
};

export default httpRequestNode;
