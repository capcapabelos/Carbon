// lib/nodes/postgres/PostgresTrigger.node.ts
// Postgres Trigger - Listens to Postgres messages via LISTEN/NOTIFY

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

// 🔥 Importar SVG directamente
import postgresIcon from './postgres.svg';

/**
 * Postgres Trigger Node - Listens to Postgres messages
 */
export const postgresTriggerNode: INodeTypeDescription = {
  displayName: 'Postgres Trigger',
  name: 'n8n-nodes-base.postgresTrigger',
  icon: postgresIcon,
  iconColor: '#336791',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["triggerMode"] === "createTrigger" ? $parameter["tableName"] : $parameter["channelName"]}}',
  description: 'Listens to Postgres messages',
  eventTriggerDescription: '',
  defaults: {
    name: 'Postgres Trigger',
  },

  credentials: [
    {
      name: 'postgres',
      displayName: 'Postgres',
      required: true,
    },
  ],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Development'],
    alias: ['database', 'db', 'sql', 'postgresql', 'listen', 'notify', 'event'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: '',
    executionsHelp: {
      inactive: "While building your workflow, click the 'execute step' button, then trigger a Postgres event. This will trigger an execution, which will show up in this editor. Once you're happy with your workflow, publish it. Then every time a change is detected, the workflow will execute.",
      active: "While building your workflow, click the 'execute step' button, then trigger a Postgres event. This will trigger an execution, which will show up in this editor. Your workflow will also execute automatically, since it's activated. Every time a change is detected, this node will trigger an execution.",
    },
    activationHint: "Once you've finished building your workflow, publish it to have it also listen continuously (you just won't see those executions here).",
  },

  properties: [
    // ---------- Trigger Mode ----------
    {
      displayName: 'Listen For',
      name: 'triggerMode',
      type: 'options',
      options: [
        {
          name: 'Table Row Change Events',
          value: 'createTrigger',
          description: 'Insert, update or delete',
        },
        {
          name: 'Advanced',
          value: 'listenTrigger',
          description: 'Listen to existing Postgres channel',
        },
      ],
      default: 'createTrigger',
    },

    // ---------- Schema (for createTrigger) ----------
    {
      displayName: 'Schema Name',
      name: 'schema',
      type: 'string',
      default: 'public',
      required: true,
      placeholder: 'e.g. public',
      displayOptions: {
        show: {
          triggerMode: ['createTrigger'],
        },
      },
    },

    // ---------- Table Name (for createTrigger) ----------
    {
      displayName: 'Table Name',
      name: 'tableName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. users',
      displayOptions: {
        show: {
          triggerMode: ['createTrigger'],
        },
      },
    },

    // ---------- Channel Name (for listenTrigger) ----------
    {
      displayName: 'Channel Name',
      name: 'channelName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. n8n_channel',
      description: 'Name of the channel to listen to',
      displayOptions: {
        show: {
          triggerMode: ['listenTrigger'],
        },
      },
    },

    // ---------- Event Type ----------
    {
      displayName: 'Event to Listen For',
      name: 'firesOn',
      type: 'options',
      displayOptions: {
        show: {
          triggerMode: ['createTrigger'],
        },
      },
      options: [
        {
          name: 'Insert',
          value: 'INSERT',
        },
        {
          name: 'Update',
          value: 'UPDATE',
        },
        {
          name: 'Delete',
          value: 'DELETE',
        },
      ],
      default: 'INSERT',
    },

    // ---------- Additional Fields ----------
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          triggerMode: ['createTrigger'],
        },
      },
      options: [
        {
          displayName: 'Channel Name',
          name: 'channelName',
          type: 'string',
          placeholder: 'e.g. n8n_channel',
          description: 'Name of the channel to listen to',
          default: '',
        },
        {
          displayName: 'Function Name',
          name: 'functionName',
          type: 'string',
          description: 'Name of the function to create',
          placeholder: 'e.g. n8n_trigger_function()',
          default: '',
        },
        {
          displayName: 'Replace if Exists',
          name: 'replaceIfExists',
          type: 'boolean',
          description: 'Whether to replace an existing function and trigger with the same name',
          default: false,
        },
        {
          displayName: 'Trigger Name',
          name: 'triggerName',
          type: 'string',
          description: 'Name of the trigger to create',
          placeholder: 'e.g. n8n_trigger',
          default: '',
        },
      ],
    },

    // ---------- Options ----------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Connection Timeout',
          name: 'connectionTimeout',
          type: 'number',
          default: 30,
          description: 'Number of seconds reserved for connecting to the database',
        },
        {
          displayName: 'Delay Closing Idle Connection',
          name: 'delayClosingIdleConnection',
          type: 'number',
          default: 0,
          description: 'Number of seconds to wait before idle connection would be eligible for closing',
          typeOptions: {
            minValue: 0,
          },
        },
      ],
    },
  ],
};

export default postgresTriggerNode;