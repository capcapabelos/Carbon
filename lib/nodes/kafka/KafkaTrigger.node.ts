// lib/nodes/kafka/KafkaTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const kafkaTriggerNode: INodeTypeDescription = {
  displayName: 'Kafka Trigger',
  name: 'kafkaTrigger',
  icon: 'file:kafka.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["topic"]}}',
  description: 'Consume messages from Apache Kafka topics',
  defaults: {
    name: 'Kafka Trigger',
  },
  inputs: [],
  outputs: ['main'],
  credentials: [
    {
      name: 'kafka',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Topic',
      name: 'topic',
      type: 'string',
      default: '',
      required: true,
      description: 'The Kafka topic to consume from',
    },
    {
      displayName: 'Group ID',
      name: 'groupId',
      type: 'string',
      default: 'n8n-consumer-group',
      required: true,
      description: 'Consumer group ID',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'From Beginning',
          name: 'fromBeginning',
          type: 'boolean',
          default: false,
          description: 'Whether to read messages from the beginning of the topic',
        },
        {
          displayName: 'Auto Commit',
          name: 'autoCommit',
          type: 'boolean',
          default: true,
          description: 'Whether to automatically commit offsets',
        },
        {
          displayName: 'Auto Commit Interval (ms)',
          name: 'autoCommitInterval',
          type: 'number',
          default: 5000,
          displayOptions: {
            show: {
              autoCommit: [true],
            },
          },
          description: 'Interval between offset commits',
        },
        {
          displayName: 'Session Timeout (ms)',
          name: 'sessionTimeout',
          type: 'number',
          default: 30000,
          description: 'Session timeout in milliseconds',
        },
        {
          displayName: 'Max Bytes Per Partition',
          name: 'maxBytesPerPartition',
          type: 'number',
          default: 1048576,
          description: 'Maximum bytes to fetch per partition',
        },
        {
          displayName: 'Parse JSON',
          name: 'parseJson',
          type: 'boolean',
          default: true,
          description: 'Whether to parse message value as JSON',
        },
        {
          displayName: 'Return Headers',
          name: 'returnHeaders',
          type: 'boolean',
          default: false,
          description: 'Whether to include message headers in output',
        },
        {
          displayName: 'Only Message',
          name: 'onlyMessage',
          type: 'boolean',
          default: false,
          description: 'Whether to return only the message value (without metadata)',
        },
      ],
    },
  ],
  codex: {
    categories: ['Development'],
    subcategories: {
      Development: ['Message Queue'],
    },
    alias: ['message queue', 'mq', 'stream', 'event', 'consumer'],
  },
};

export default kafkaTriggerNode;
