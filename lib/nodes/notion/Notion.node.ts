// lib/nodes/notion/Notion.node.ts
// Nodo Notion - Consume Notion API

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const notionNode: INodeTypeDescription = {
  displayName: 'Notion',
  name: 'n8n-nodes-base.notion',
  icon: 'file:notion.svg',
  iconColor: '#000000',
  group: ['output'],
  version: [1, 2, 2.1, 2.2],
  defaultVersion: 2.2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Notion API',
  defaults: {
    name: 'Notion',
  },
  
  credentials: [
    {
      name: 'notionApi',
      displayName: 'Notion API',
      required: true,
      displayOptions: {
        show: {
          authentication: ['apiKey'],
        },
      },
    },
    {
      name: 'notionOAuth2Api',
      displayName: 'Notion OAuth2',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  
  inputs: ['main'],
  outputs: ['main'],
  
  codex: {
    categories: ['Productivity'],
    subcategories: {
      Productivity: ['Notes', 'Databases'],
    },
    alias: ['database', 'page', 'block', 'notes', 'wiki', 'workspace'],
  },
  
  properties: [
    // ============================================================================
    // AUTHENTICATION
    // ============================================================================
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'API Key',
          value: 'apiKey',
          description: 'Use Internal Integration Secret',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
          description: 'Use OAuth2 authentication',
        },
      ],
      default: 'apiKey',
    },
    
    // Notice about connections
    {
      displayName: 'In Notion, make sure to <a href="https://www.notion.so/help/add-and-manage-connections-with-the-api" target="_blank">add your connection</a> to the pages you want to access.',
      name: 'notionNotice',
      type: 'notice',
      default: '',
    },
    
    // ============================================================================
    // RESOURCE
    // ============================================================================
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Block',
          value: 'block',
          description: 'Manage blocks (content)',
        },
        {
          name: 'Database',
          value: 'database',
          description: 'Manage databases',
        },
        {
          name: 'Database Page',
          value: 'databasePage',
          description: 'Manage pages in a database',
        },
        {
          name: 'Page',
          value: 'page',
          description: 'Manage pages',
        },
        {
          name: 'User',
          value: 'user',
          description: 'Get users',
        },
      ],
      default: 'page',
    },
    
    // ============================================================================
    // BLOCK OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['block'],
        },
      },
      options: [
        {
          name: 'Append After',
          value: 'append',
          description: 'Append a block after another block',
          action: 'Append a block',
        },
        {
          name: 'Get Child Blocks',
          value: 'getAll',
          description: 'Get all child blocks of a block',
          action: 'Get child blocks',
        },
      ],
      default: 'append',
    },
    
    // ============================================================================
    // DATABASE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['database'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a database',
          action: 'Get a database',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many databases',
          action: 'Get many databases',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search databases by title',
          action: 'Search databases',
        },
      ],
      default: 'get',
    },
    
    // ============================================================================
    // DATABASE PAGE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['databasePage'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a page in a database',
          action: 'Create a database page',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a database page',
          action: 'Get a database page',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many database pages',
          action: 'Get many database pages',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a database page',
          action: 'Update a database page',
        },
      ],
      default: 'create',
    },
    
    // ============================================================================
    // PAGE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['page'],
        },
      },
      options: [
        {
          name: 'Archive',
          value: 'archive',
          description: 'Archive a page',
          action: 'Archive a page',
        },
        {
          name: 'Create',
          value: 'create',
          description: 'Create a page',
          action: 'Create a page',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search pages by title',
          action: 'Search pages',
        },
      ],
      default: 'create',
    },
    
    // ============================================================================
    // USER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['user'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a user',
          action: 'Get a user',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many users',
          action: 'Get many users',
        },
      ],
      default: 'get',
    },
    
    // ============================================================================
    // COMMON FIELDS
    // ============================================================================
    
    // Block ID
    {
      displayName: 'Block ID',
      name: 'blockId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['block'],
        },
      },
      description: 'The ID of the block',
    },
    
    // Database ID
    {
      displayName: 'Database',
      name: 'databaseId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['database', 'databasePage'],
          operation: ['get', 'getAll', 'create'],
        },
      },
      description: 'The ID of the database',
    },
    
    // Page ID
    {
      displayName: 'Page ID',
      name: 'pageId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['page', 'databasePage'],
          operation: ['archive', 'get', 'update'],
        },
      },
      description: 'The ID of the page',
    },
    
    // User ID
    {
      displayName: 'User ID',
      name: 'userId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['get'],
        },
      },
      description: 'The ID of the user',
    },
    
    // Title for page creation
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['page', 'databasePage'],
          operation: ['create'],
        },
      },
      description: 'The title of the page',
    },
    
    // Search text
    {
      displayName: 'Search Text',
      name: 'text',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['search'],
        },
      },
      description: 'The text to search for',
    },
    
    // Simplify output
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['block', 'database', 'databasePage', 'page', 'user'],
        },
      },
      default: true,
      description: 'Whether to return a simplified version of the response',
    },
    
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    
    // ============================================================================
    // BLOCK CONTENT (for append)
    // ============================================================================
    {
      displayName: 'Block Type',
      name: 'blockType',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['block'],
          operation: ['append'],
        },
      },
      options: [
        { name: 'Paragraph', value: 'paragraph' },
        { name: 'Heading 1', value: 'heading_1' },
        { name: 'Heading 2', value: 'heading_2' },
        { name: 'Heading 3', value: 'heading_3' },
        { name: 'Bulleted List Item', value: 'bulleted_list_item' },
        { name: 'Numbered List Item', value: 'numbered_list_item' },
        { name: 'To Do', value: 'to_do' },
        { name: 'Toggle', value: 'toggle' },
        { name: 'Code', value: 'code' },
        { name: 'Quote', value: 'quote' },
        { name: 'Callout', value: 'callout' },
        { name: 'Divider', value: 'divider' },
      ],
      default: 'paragraph',
      description: 'The type of block to append',
    },
    
    {
      displayName: 'Text Content',
      name: 'textContent',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['block'],
          operation: ['append'],
        },
        hide: {
          blockType: ['divider'],
        },
      },
      default: '',
      description: 'The text content of the block',
    },
    
    // ============================================================================
    // ADDITIONAL OPTIONS
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['databasePage'],
          operation: ['create', 'update'],
        },
      },
      options: [
        {
          displayName: 'Icon Type',
          name: 'iconType',
          type: 'options',
          options: [
            { name: 'Emoji', value: 'emoji' },
            { name: 'External URL', value: 'external' },
          ],
          default: 'emoji',
          description: 'The type of icon to use',
        },
        {
          displayName: 'Icon',
          name: 'icon',
          type: 'string',
          default: '',
          description: 'The emoji or URL for the icon',
        },
        {
          displayName: 'Cover URL',
          name: 'coverUrl',
          type: 'string',
          default: '',
          description: 'URL for the cover image',
        },
      ],
    },
    
    // Filters for database pages
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['databasePage'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Filter JSON',
          name: 'filterJson',
          type: 'string',
          default: '',
          description: 'Filter conditions as JSON (Notion filter format)',
          hint: 'Use Notion filter format: { "property": "Status", "select": { "equals": "Done" } }',
        },
        {
          displayName: 'Sort Property',
          name: 'sortProperty',
          type: 'string',
          default: '',
          description: 'Property to sort by',
        },
        {
          displayName: 'Sort Direction',
          name: 'sortDirection',
          type: 'options',
          options: [
            { name: 'Ascending', value: 'ascending' },
            { name: 'Descending', value: 'descending' },
          ],
          default: 'descending',
          description: 'Sort direction',
        },
      ],
    },
  ],
};

export default notionNode;