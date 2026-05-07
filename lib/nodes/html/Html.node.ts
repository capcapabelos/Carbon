// lib/nodes/html/Html.node.ts
// HTML Node - Extract data from or generate HTML
// Based on n8n-nodes-base.html

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const htmlNode: INodeTypeDescription = {
  displayName: 'HTML',
  name: 'n8n-nodes-base.html',
  group: ['transform'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  description: 'Work with HTML: extract data or generate HTML from a template',
  subtitle: '={{$parameter["operation"]}}',
  defaults: {
    name: 'HTML',
  },
  icon: 'fa:file-code',
  iconColor: 'orange',
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  properties: [
    // Operation
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Extract HTML Content',
          value: 'extractHtmlContent',
          description: 'Extract data from HTML using CSS selectors',
          action: 'Extract HTML content',
        },
        {
          name: 'Generate HTML Template',
          value: 'generateHtmlTemplate',
          description: 'Generate an HTML page or snippet from a template',
          action: 'Generate HTML template',
        },
      ],
      default: 'extractHtmlContent',
    },
    // ── Extract HTML Content properties ──
    // Source Data
    {
      displayName: 'Source Data',
      name: 'sourceData',
      type: 'options',
      options: [
        {
          name: 'Binary',
          value: 'binary',
        },
        {
          name: 'JSON',
          value: 'json',
        },
      ],
      default: 'json',
      description: 'Read HTML from a JSON property or from binary data',
      displayOptions: {
        show: {
          operation: ['extractHtmlContent'],
        },
      },
    },
    // Input Binary Field
    {
      displayName: 'Input Binary Field',
      name: 'dataPropertyName',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['extractHtmlContent'],
          sourceData: ['binary'],
        },
      },
      default: 'data',
      required: true,
      description: 'The name of the input binary field containing the file to be extracted',
    },
    // JSON Property
    {
      displayName: 'JSON Property',
      name: 'jsonProperty',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['extractHtmlContent'],
          sourceData: ['json'],
        },
      },
      default: 'data',
      required: true,
      description: 'The name of the JSON property which contains the HTML',
    },
    // Extraction Values
    {
      displayName: 'Extraction Values',
      name: 'extractionValues',
      placeholder: 'Add Value',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          operation: ['extractHtmlContent'],
        },
      },
      default: { values: [{ key: '', cssSelector: '', returnValue: 'text' }] },
      options: [
        {
          name: 'values',
          displayName: 'Values',
          values: [
            {
              displayName: 'Key',
              name: 'key',
              type: 'string',
              default: '',
              description: 'The key under which the extracted value should be saved',
            },
            {
              displayName: 'CSS Selector',
              name: 'cssSelector',
              type: 'string',
              default: '',
              placeholder: 'e.g. .price, #main, h1',
              description: 'The CSS selector to use to get the value',
            },
            {
              displayName: 'Return Value',
              name: 'returnValue',
              type: 'options',
              options: [
                {
                  name: 'Attribute',
                  value: 'attribute',
                  description: 'Get an attribute value like class, id, href, etc.',
                },
                {
                  name: 'HTML',
                  value: 'html',
                  description: 'Get the HTML the element contains',
                },
                {
                  name: 'Text',
                  value: 'text',
                  description: 'Get only the text content of the element',
                },
                {
                  name: 'Value',
                  value: 'value',
                  description: 'Get value of an input, select, or textarea',
                },
              ],
              default: 'text',
              description: 'What to return',
            },
            {
              displayName: 'Attribute',
              name: 'attribute',
              type: 'string',
              displayOptions: {
                show: {
                  returnValue: ['attribute'],
                },
              },
              default: '',
              placeholder: 'e.g. class',
              description: 'The name of the attribute to return the value of',
            },
            {
              displayName: 'Return Array',
              name: 'returnArray',
              type: 'boolean',
              default: false,
              description: 'Whether to return the values as an array so that if multiple elements are found they are returned as separate items',
            },
          ],
        },
      ],
    },
    // ── Generate HTML Template properties ──
    // HTML Template
    {
      displayName: 'HTML Template',
      name: 'html',
      typeOptions: {
        editor: 'htmlEditor',
      },
      type: 'string',
      default:
        `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>{{$json["title"]}}</title>
    <style>
      body {
        font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
        padding: 20px;
      }
      h1 { color: #333; }
    </style>
  </head>
  <body>
    <h1>{{$json["title"]}}</h1>
    <p>{{$json["content"]}}</p>
  </body>
</html>`,
      noDataExpression: true,
      description: 'The Handlebars template to render. You can use expressions like {{$json["fieldName"]}}.',
      displayOptions: {
        show: {
          operation: ['generateHtmlTemplate'],
        },
      },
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
          displayName: 'Trim Values',
          name: 'trimValues',
          type: 'boolean',
          default: true,
          description: 'Whether to remove leading and trailing whitespace from extracted values',
          displayOptions: {
            show: {
              '/operation': ['extractHtmlContent'],
            },
          },
        },
        {
          displayName: 'Clean Up Text',
          name: 'cleanUpText',
          type: 'boolean',
          default: true,
          description: 'Whether to normalize whitespace in extracted text',
          displayOptions: {
            show: {
              '/operation': ['extractHtmlContent'],
            },
          },
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['Extract', 'Parse', 'Template', 'Table', 'Scrape', 'CSS', 'Selector'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.html/',
        },
      ],
    },
  },
};
