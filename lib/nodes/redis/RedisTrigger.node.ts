// lib/nodes/redis/RedisTrigger.node.ts
// Redis Trigger - Subscribe to redis channel

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

// 🔥 Importar SVG directamente
import redisIcon from './redis.svg';

/**
 * Redis Trigger Node - Subscribe to redis channel
 */
export const redisTriggerNode: INodeTypeDescription = {
  displayName: 'Redis Trigger',
  name: 'n8n-nodes-base.redisTrigger',
  icon: redisIcon,
  iconColor: '#D82C20',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["channels"]}}',
  description: 'Subscribe to redis channel',
  defaults: {
    name: 'Redis Trigger',
  },

  credentials: [
    {
      name: 'redis',
      displayName: 'Redis',
      required: true,
    },
  ],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Communication', 'Development', 'Data & Storage'],
    alias: ['cache', 'pubsub', 'subscribe', 'message'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: 'Redis Trigger',
    executionsHelp: {
      inactive: 'Waiting for Redis messages...\n\nThis trigger will start the workflow when a message is published to the subscribed channels.',
      active: 'Listening for messages on the configured Redis channels.',
    },
    activationHint: 'Subscribe to Redis channels to trigger the workflow when messages are published.',
  },

  properties: [
    // ---------- Channels ----------
    {
      displayName: 'Channels',
      name: 'channels',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. channel1, channel2, notifications:*',
      description: 'Channels to subscribe to, multiple channels can be defined with comma. Wildcard character(*) is supported.',
    },

    // ---------- Options ----------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'JSON Parse Body',
          name: 'jsonParseBody',
          type: 'boolean',
          default: false,
          description: 'Whether to try to parse the message to an object',
        },
        {
          displayName: 'Only Message',
          name: 'onlyMessage',
          type: 'boolean',
          default: false,
          description: 'Whether to return only the message property',
        },
      ],
    },
  ],
};

export default redisTriggerNode;