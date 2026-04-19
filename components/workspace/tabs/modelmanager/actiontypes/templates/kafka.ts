// ═══════════════════════════════════════════════════════════════════
// templates/kafka.ts — Connector template for Apache Kafka
//
// 2 actions: Send Message, Send Batch.  No fields are pre-seeded —
// the user decides which columns drive the payload and which
// columns capture the send receipt.  `resource: ''` matches the
// Kafka node's top-level (resource-less) operation shape.
// Consume patterns belong in the Kafka trigger node, not here.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const kafkaTemplate: ConnectorTemplate = {
  service: 'kafka',
  displayName: 'Apache Kafka',
  description: 'Publish events to Kafka topics — single message or batch. Consumption is handled by the Kafka trigger node',
  category: 'communication',
  nodeNameForIcon: 'kafka',

  actions: [
    // ── 1. Send Message ────────────────────────────────────
    {
      resource: '',
      operation: 'sendMessage',
      displayName: 'Send a Message',
      description: 'Produce a single record to a topic — add input columns for topic/message/key/partition/headers, output columns to capture the returned topic/partition/offset/timestamp receipt for audit',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Send Batch ──────────────────────────────────────
    {
      resource: '',
      operation: 'sendBatch',
      displayName: 'Send a Batch',
      description: 'Produce an array of records to a topic in a single call — add input columns for topic/messages array, output columns to capture messagesSent and the partitions baseOffsets',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
