// lib/nodes/kafka/Kafka.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const kafkaNode: INodeTypeDescription = {
  displayName: 'Kafka',
  name: 'kafka',
  icon: 'file:kafka.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Send messages to Apache Kafka topics',
  defaults: {
    name: 'Kafka',
  },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    {
      name: 'kafka',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Send Message',
          value: 'sendMessage',
          description: 'Send a message to a topic',
          action: 'Send a message',
        },
        {
          name: 'Send Batch',
          value: 'sendBatch',
          description: 'Send multiple messages to a topic',
          action: 'Send batch messages',
        },
      ],
      default: 'sendMessage',
    },
    {
      displayName: 'Topic',
      name: 'topic',
      type: 'string',
      default: '',
      required: true,
      description: 'The Kafka topic to send to',
    },
    {
      displayName: 'Message',
      name: 'message',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['sendMessage'],
        },
      },
      description: 'The message to send (string or JSON)',
    },
    {
      displayName: 'Messages',
      name: 'messages',
      type: 'json',
      default: '[]',
      required: true,
      displayOptions: {
        show: {
          operation: ['sendBatch'],
        },
      },
      description: 'Array of messages. Each message can have: value, key, headers, partition',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Message Key',
          name: 'key',
          type: 'string',
          default: '',
          description: 'Key for message partitioning',
        },
        {
          displayName: 'Partition',
          name: 'partition',
          type: 'number',
          default: -1,
          description: 'Specific partition to send to (-1 for auto)',
        },
        {
          displayName: 'Headers',
          name: 'headers',
          type: 'json',
          default: '{}',
          description: 'Message headers as JSON object',
        },
        {
          displayName: 'Acks',
          name: 'acks',
          type: 'options',
          options: [
            { name: 'None (0)', value: 0 },
            { name: 'Leader (1)', value: 1 },
            { name: 'All (-1)', value: -1 },
          ],
          default: -1,
          description: 'Number of acknowledgments required',
        },
        {
          displayName: 'Timeout (ms)',
          name: 'timeout',
          type: 'number',
          default: 30000,
          description: 'Request timeout in milliseconds',
        },
      ],
    },
  ],
  codex: {
    categories: ['Development'],
    subcategories: {
      Development: ['Message Queue'],
    },
    alias: ['message queue', 'mq', 'stream', 'event'],
  },
};

export default kafkaNode;
