// lib/nodes/redis/Redis.node.ts
// Nodo Redis para n8n - Get, send and update data in Redis

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const redisIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MCIgaGVpZ2h0PSI2MCI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGZpbGw9IiNBNDFFMTEiIGQ9Ik01Ny42NTYgNDMuOTljLTMuMjAxIDEuNjgzLTE5Ljc4NyA4LjU2MS0yMy4zMTggMTAuNDE3cy01LjQ5NCAxLjgzOC04LjI4My40OTRjLTIuNzktMS4zNDMtMjAuNDQ5LTguNTM1LTIzLjYyOS0xMC4wNjdDLjgzNCA0NC4wNjYuMDAyIDQzLjQyMi4wMDIgNDIuODExdi02LjExN3MyMi45OC01LjA0NSAyNi42OS02LjM4OCA0Ljk5NS0xLjM5IDguMTU0LS4yMjVjMy4xNiAxLjE2NSAyMi4wMzUgNC42MDMgMjUuMTU0IDUuNzU2djYuMDMyYzAgLjYwNS0uNzIgMS4yODMtMi4zNSAyLjEyNHoiLz48cGF0aCBmaWxsPSIjRDgyQzIwIiBkPSJNNTcuNjU2IDM3Ljg3MmMtMy4yMDEgMS42ODUtMTkuNzg3IDguNTYtMjMuMzE4IDEwLjQxN3MtNS40OTQgMS44MzgtOC4yODMuNDk0Yy0yLjc5LTEuMzQzLTIwLjQ0OS04LjUzNC0yMy42My0xMC4wNjhzLTMuMjQzLTIuNTg4LS4xMjItMy44MmwyNC4zODgtOS41MmMzLjcxLTEuMzQgNC45OTQtMS4zOSA4LjE1My0uMjI1czE5LjY0MyA3Ljc4IDIyLjc0NyA4Ljk1MWMzLjEwMyAxLjE3IDMuMjQgMi4wODYuMDM3IDMuNzg2eiIvPjxwYXRoIGZpbGw9IiNBNDFFMTEiIGQ9Ik01Ny42NTYgMzQuMDE1Yy0zLjIwMSAxLjY4My0xOS43ODcgOC41NjEtMjMuMzE4IDEwLjQxN3MtNS40OTQgMS44MzgtOC4yODMuNDk1Yy0yLjc5LTEuMzQ0LTIwLjQ0OS04LjUzNi0yMy42MjktMTAuMDY3Qy44MzQgMzQuMDkyLjAwMiAzMy40NDcuMDAyIDMyLjgzNlYyNi43MnMyMi45OC01LjA0NSAyNi42OS02LjM4N2MzLjcxMS0xLjM0MyA0Ljk5NS0xLjM5IDguMTU0LS4yMjUgMy4xNiAxLjE2NSAyMi4wMzUgNC42MDIgMjUuMTU0IDUuNzU2djYuMDMyYzAgLjYwNS0uNzIgMS4yODMtMi4zNSAyLjEyM3oiLz48cGF0aCBmaWxsPSIjRDgyQzIwIiBkPSJNNTcuNjU2IDI3Ljg5OGMtMy4yMDEgMS42ODUtMTkuNzg3IDguNTYxLTIzLjMxOCAxMC40MTdzLTUuNDk0IDEuODM4LTguMjgzLjQ5NWMtMi43OS0xLjM0NC0yMC40NDktOC41MzQtMjMuNjMtMTAuMDY3LTMuMTgtMS41MzQtMy4yNDMtMi41ODgtLjEyMi0zLjgybDI0LjM4OC05LjUyYzMuNzEtMS4zNDMgNC45OTQtMS4zOSA4LjE1My0uMjI1IDMuMTYgMS4xNjYgMTkuNjQ0IDcuNzg1IDIyLjc2NSA4LjkzNXMzLjI0IDIuMDg1LjAzOCAzLjc4NXoiLz48cGF0aCBmaWxsPSIjQTQxRTExIiBkPSJNNTcuNjU2IDIzLjY3MWMtMy4yMDEgMS42ODMtMTkuNzg3IDguNTYxLTIzLjMxOCAxMC40MTlzLTUuNDk0IDEuODM4LTguMjgzLjQ5NWMtMi43OS0xLjM0NC0yMC40NDktOC41MzUtMjMuNjI5LTEwLjA2OS0xLjU5Mi0uNzY1LTIuNDI0LTEuNDExLTIuNDI0LTIuMDJ2LTYuMTFzMjIuOTgtNS4wNDUgMjYuNjktNi4zODggNC45OTUtMS4zOSA4LjE1NC0uMjI1YzMuMTYgMS4xNjUgMjIuMDM1IDQuNTkxIDI1LjE1NCA1Ljc0NXY2LjAzMmMwIC42MDUtLjcyIDEuMjgzLTIuMzUgMi4xMjN6Ii8+PHBhdGggZmlsbD0iI0Q4MkMyMCIgZD0iTTU3LjY1NiAxNy41NTNjLTMuMjAxIDEuNjg1LTE5Ljc4NyA4LjU2MS0yMy4zMTggMTAuNDE3cy01LjQ5NCAxLjgzOC04LjI4My40OTVjLTIuNzktMS4zNDQtMjAuNDQ5LTguNTM0LTIzLjYzLTEwLjA2OHMtMy4yNDMtMi41ODctLjEyMi0zLjgybDI0LjM4OC05LjUyYzMuNzEtMS4zNDMgNC45OTQtMS4zOSA4LjE1My0uMjI2IDMuMTYgMS4xNjUgMTkuNjQzIDcuNzg1IDIyLjc2NSA4LjkzNnMzLjI0IDIuMDg1LjAzOCAzLjc4NXoiLz48cGF0aCBmaWxsPSIjRkZGIiBkPSJtMzEuNDk3IDE1LjAzMi0xLjg4LTMuMTUzLTYuMDAyLS41NDUgNC40OC0xLjYzTDI2Ljc1IDcuMmw0LjE5MiAxLjY1MyAzLjk1NS0xLjMwNS0xLjA3IDIuNTg2IDQuMDMyIDEuNTI0LTUuMTk4LjU0NnptLTEwLjAxNCA2LjI3NSAxMy45MDMtMi4xNTMtNC4yIDYuMjExem0tMTEuMTctNS4xNjdjMC0xLjYxIDMuMzE0LTIuOTA2IDcuNDMxLTIuOTA2IDQuMTE4IDAgNy40MzIgMS4yOTYgNy40MzIgMi45MDZzLTMuMzE0IDIuOTA1LTcuNDMyIDIuOTA1Yy00LjExNyAwLTcuNDMxLTEuMjk1LTcuNDMxLTIuOTA1Ii8+PHBhdGggZmlsbD0iIzdBMEMwMCIgZD0ibTUyLjIzMyAxNS43MTQtOC4yMjQgMy4yNzYtLjAwNy02LjU1NnoiLz48cGF0aCBmaWxsPSIjQUQyMTE1IiBkPSJtNDQuMDEgMTguOTkxLS44OS4zNTMtOC4yMTctMy4yNzYgOS4wOTQtMy42M3oiLz48L2c+PC9zdmc+';

/**
 * Redis Node - Get, send and update data in Redis
 */
export const redisNode: INodeTypeDescription = {
  displayName: 'Redis',
  name: 'n8n-nodes-base.redis',
  icon: redisIcon,
  iconColor: '#D82C20',
  group: ['input'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Get, send and update data in Redis',
  defaults: {
    name: 'Redis',
  },

  credentials: [
    {
      name: 'redis',
      displayName: 'Redis',
      required: true,
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Data & Storage'],
    alias: ['cache', 'database', 'key-value', 'memory'],
  },

  properties: [
    // ---------- Operation ----------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a key from Redis',
          action: 'Delete a key from Redis',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get the value of a key from Redis',
          action: 'Get the value of a key from Redis',
        },
        {
          name: 'Increment',
          value: 'incr',
          description: 'Atomically increments a key by 1. Creates the key if it does not exist.',
          action: 'Atomically increment a key by 1',
        },
        {
          name: 'Info',
          value: 'info',
          description: 'Returns generic information about the Redis instance',
          action: 'Return generic information about the Redis instance',
        },
        {
          name: 'Keys',
          value: 'keys',
          description: 'Returns all the keys matching a pattern',
          action: 'Return all keys matching a pattern',
        },
        {
          name: 'List Length',
          value: 'llen',
          description: 'Returns the length of a list',
          action: 'Return the length of a list',
        },
        {
          name: 'Pop',
          value: 'pop',
          description: 'Pop data from a redis list',
          action: 'Pop data from a redis list',
        },
        {
          name: 'Publish',
          value: 'publish',
          description: 'Publish message to redis channel',
          action: 'Publish message to redis channel',
        },
        {
          name: 'Push',
          value: 'push',
          description: 'Push data to a redis list',
          action: 'Push data to a redis list',
        },
        {
          name: 'Set',
          value: 'set',
          description: 'Set the value of a key in redis',
          action: 'Set the value of a key in redis',
        },
      ],
      default: 'info',
    },

    // ============================================================================
    // DELETE
    // ============================================================================
    {
      displayName: 'Key',
      name: 'key',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the key to delete from Redis',
    },

    // ============================================================================
    // GET
    // ============================================================================
    {
      displayName: 'Name',
      name: 'propertyName',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['get'],
        },
      },
      default: 'propertyName',
      required: true,
      description: 'Name of the property to write received data to. Supports dot-notation.',
    },
    {
      displayName: 'Key',
      name: 'key',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['get'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the key to get from Redis',
    },
    {
      displayName: 'Key Type',
      name: 'keyType',
      type: 'options',
      displayOptions: {
        show: {
          operation: ['get'],
        },
      },
      options: [
        {
          name: 'Automatic',
          value: 'automatic',
          description: 'Requests the type before requesting the data (slower)',
        },
        {
          name: 'Hash',
          value: 'hash',
          description: "Data in key is of type 'hash'",
        },
        {
          name: 'List',
          value: 'list',
          description: "Data in key is of type 'list'",
        },
        {
          name: 'Sets',
          value: 'sets',
          description: "Data in key is of type 'sets'",
        },
        {
          name: 'String',
          value: 'string',
          description: "Data in key is of type 'string'",
        },
      ],
      default: 'automatic',
      description: 'The type of the key to get',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      displayOptions: {
        show: {
          operation: ['get'],
        },
      },
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'Dot Notation',
          name: 'dotNotation',
          type: 'boolean',
          default: true,
          description: 'Whether to use dot-notation in property names (a.b sets nested property)',
        },
      ],
    },

    // ============================================================================
    // INCREMENT
    // ============================================================================
    {
      displayName: 'Key',
      name: 'key',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['incr'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the key to increment',
    },
    {
      displayName: 'Expire',
      name: 'expire',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['incr'],
        },
      },
      default: false,
      description: 'Whether to set a timeout on key',
    },
    {
      displayName: 'TTL',
      name: 'ttl',
      type: 'number',
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['incr'],
          expire: [true],
        },
      },
      default: 60,
      description: 'Number of seconds before key expiration',
    },

    // ============================================================================
    // KEYS
    // ============================================================================
    {
      displayName: 'Key Pattern',
      name: 'keyPattern',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['keys'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. user:*',
      description: 'The key pattern for the keys to return',
    },
    {
      displayName: 'Get Values',
      name: 'getValues',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['keys'],
        },
      },
      default: true,
      description: 'Whether to get the value of matching keys',
    },

    // ============================================================================
    // LIST LENGTH (llen)
    // ============================================================================
    {
      displayName: 'List',
      name: 'list',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['llen'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the list in Redis',
    },

    // ============================================================================
    // SET
    // ============================================================================
    {
      displayName: 'Key',
      name: 'key',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['set'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the key to set in Redis',
    },
    {
      displayName: 'Value',
      name: 'value',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['set'],
        },
      },
      default: '',
      description: 'The value to write in Redis',
    },
    {
      displayName: 'Key Type',
      name: 'keyType',
      type: 'options',
      displayOptions: {
        show: {
          operation: ['set'],
        },
      },
      options: [
        {
          name: 'Automatic',
          value: 'automatic',
          description: 'Tries to figure out the type automatically depending on the data',
        },
        {
          name: 'Hash',
          value: 'hash',
          description: "Data in key is of type 'hash'",
        },
        {
          name: 'List',
          value: 'list',
          description: "Data in key is of type 'list'",
        },
        {
          name: 'Sets',
          value: 'sets',
          description: "Data in key is of type 'sets'",
        },
        {
          name: 'String',
          value: 'string',
          description: "Data in key is of type 'string'",
        },
      ],
      default: 'automatic',
      description: 'The type of the key to set',
    },
    {
      displayName: 'Value Is JSON',
      name: 'valueIsJSON',
      type: 'boolean',
      displayOptions: {
        show: {
          keyType: ['hash'],
        },
      },
      default: true,
      description: 'Whether the value is JSON or key value pairs',
    },
    {
      displayName: 'Expire',
      name: 'expire',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['set'],
        },
      },
      default: false,
      description: 'Whether to set a timeout on key',
    },
    {
      displayName: 'TTL',
      name: 'ttl',
      type: 'number',
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['set'],
          expire: [true],
        },
      },
      default: 60,
      description: 'Number of seconds before key expiration',
    },

    // ============================================================================
    // PUBLISH
    // ============================================================================
    {
      displayName: 'Channel',
      name: 'channel',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['publish'],
        },
      },
      default: '',
      required: true,
      description: 'Channel name',
    },
    {
      displayName: 'Data',
      name: 'messageData',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['publish'],
        },
      },
      default: '',
      required: true,
      description: 'Data to publish',
    },

    // ============================================================================
    // PUSH / POP
    // ============================================================================
    {
      displayName: 'List',
      name: 'list',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['push', 'pop'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the list in Redis',
    },
    {
      displayName: 'Data',
      name: 'messageData',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['push'],
        },
      },
      default: '',
      required: true,
      description: 'Data to push',
    },
    {
      displayName: 'Tail',
      name: 'tail',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['push', 'pop'],
        },
      },
      default: false,
      description: 'Whether to push or pop data from the end of the list',
    },
    {
      displayName: 'Name',
      name: 'propertyName',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['pop'],
        },
      },
      default: 'propertyName',
      description: 'Optional name of the property to write received data to',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      displayOptions: {
        show: {
          operation: ['pop'],
        },
      },
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'Dot Notation',
          name: 'dotNotation',
          type: 'boolean',
          default: true,
          description: 'Whether to use dot-notation in property names',
        },
      ],
    },
  ],
};

export default redisNode;
