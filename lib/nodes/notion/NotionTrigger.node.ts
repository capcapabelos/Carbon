// lib/nodes/notion/NotionTrigger.node.ts
// Nodo Notion Trigger - Triggers when Notion events occur

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const notionTriggerNode: INodeTypeDescription = {
  displayName: 'Notion Trigger',
  name: 'n8n-nodes-base.notionTrigger',
  icon: 'file:notion.svg',
  iconColor: '#000000',
  group: ['trigger'],
  version: 1,
  description: 'Starts the workflow when Notion events occur',
  subtitle: '={{$parameter["event"]}}',
  defaults: {
    name: 'Notion Trigger',
  },
  
  credentials: [
    {
      name: 'notionApi',
      displayName: 'Notion API',
      required: true,
    },
  ],
  
  polling: true,
  inputs: [],
  outputs: ['main'],
  
  codex: {
    categories: ['Productivity'],
    subcategories: {
      Productivity: ['Notes', 'Databases'],
    },
    alias: ['notion', 'trigger', 'database', 'page', 'watch', 'poll'],
  },
  
  properties: [
    // ============================================================================
    // EVENT
    // ============================================================================
    {
      displayName: 'Event',
      name: 'event',
      type: 'options',
      options: [
        {
          name: 'Page Added to Database',
          value: 'pageAddedToDatabase',
          description: 'Triggers when a new page is added to a database',
        },
        {
          name: 'Page Updated in Database',
          value: 'pagedUpdatedInDatabase',
          description: 'Triggers when a page in a database is updated',
        },
      ],
      required: true,
      default: 'pageAddedToDatabase',
    },
    
    // Notice about connections
    {
      displayName: 'In Notion, make sure to <a href="https://www.notion.so/help/add-and-manage-connections-with-the-api" target="_blank">add your connection</a> to the pages you want to access.',
      name: 'notionNotice',
      type: 'notice',
      default: '',
    },
    
    // ============================================================================
    // DATABASE
    // ============================================================================
    {
      displayName: 'Database',
      name: 'databaseId',
      type: 'string',
      default: '',
      required: true,
      description: 'The Notion Database ID to monitor',
      hint: 'You can find the database ID in the URL: notion.so/[database_id]?v=...',
      displayOptions: {
        show: {
          event: ['pageAddedToDatabase', 'pagedUpdatedInDatabase'],
        },
      },
    },
    
    // ============================================================================
    // OPTIONS
    // ============================================================================
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      displayOptions: {
        show: {
          event: ['pageAddedToDatabase', 'pagedUpdatedInDatabase'],
        },
      },
      default: true,
      description: 'Whether to return a simplified version of the response instead of the raw data',
    },
  ],
  
  // Trigger panel config
  triggerPanel: {
    header: 'Notion Database Monitor',
    executionsHelp: {
      inactive: 'Activate the workflow to start monitoring the Notion database for changes.',
      active: 'Your workflow is monitoring the selected Notion database for new or updated pages.',
    },
    activationHint: {
      active: 'The workflow is now watching for changes in your Notion database.',
      inactive: 'Activate this workflow to start receiving triggers when pages are added or updated.',
    },
  },
};

export default notionTriggerNode;