// ═══════════════════════════════════════════════════════════════════
// templates/awssqs.ts — Connector template for AWS SQS
//
// 1 action: Send Message.  No fields are pre-seeded — the user
// decides which columns drive the payload and which columns
// capture the send receipt.  `resource: ''` matches the SQS node's
// top-level (resource-less) operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsSqsTemplate: ConnectorTemplate = {
  service: 'awssqs',
  displayName: 'AWS SQS',
  description: 'Send messages to SQS queues (Standard or FIFO) for async dispatch and decoupled workflows',
  category: 'communication',
  nodeNameForIcon: 'awssqs',

  actions: [
    // ── 1. Send Message ────────────────────────────────────
    {
      resource: '',
      operation: 'sendMessage',
      displayName: 'Send a Message',
      description: 'Enqueue a message on an SQS queue — add input columns for queue URL/message/FIFO params, output columns to capture MessageId, SequenceNumber (FIFO) and MD5 for audit',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
