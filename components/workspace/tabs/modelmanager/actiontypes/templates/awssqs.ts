// ═══════════════════════════════════════════════════════════════════
// templates/awssqs.ts — Connector template for AWS SQS
//
// 1 action: Send Message.  No fields are pre-seeded — the user
// decides which columns drive the payload and which columns
// capture the send receipt via the "Add custom column" buttons.
//
// ── Nature of this service ──
// SQS is AWS's *message queue* surface.  The node exposed in this
// codebase is deliberately narrow: a single `sendMessage` action
// aimed at outbound dispatch.  Queue lifecycle (create/delete/
// list/getAttributes), inbound consumption (receive/delete with
// ReceiptHandle), visibility-timeout controls, long polling and
// DLQ setup are NOT covered — consume patterns belong in a
// dedicated trigger node, queue management in a future extension.
//
// ── Resource quirk ──
// Like AWS Lambda and AWS SNS, the SQS node does not model a
// `resource` dimension — `sendMessage` is a bare top-level
// operation.  The ConnectorPicker normalises missing resources to
// `''` and the executor uses `:sendMessage` (empty resource,
// literal).  We match that here with `resource: ''` so the
// registry lookup succeeds.
//
// ── Identity ──
//   • `QueueUrl`                  — stable PK of a Queue (no CRUD
//                                   exposed here, so this matters
//                                   only when mapping the URL IN)
//   • `MessageId` + `ReceiptHandle` — ephemeral per send/receive;
//                                   MessageId is fine for audit
//                                   logs, never a persistent PK
//   • `MessageDeduplicationId`    — user-set (FIFO only); an
//                                   idempotency key, not an OT PK
// No composite keys.
//
// ── Direction rationale ──
// `sendMessage` is `readwrite`.  The AWS response returns three
// non-trivial fields — `MessageId`, `SequenceNumber` (FIFO order
// counter) and `MD5` (body hash) — all worth capturing into an
// audit OT.  Users who don't want any of them just leave the
// output section empty; the UI won't populate anything.
//
// ── Operational notes ──
//   • Standard vs FIFO queues: FIFO queues end in `.fifo` and
//     require `messageGroupId` (+ optional `messageDeduplicationId`).
//     The executor gates these fields by `queueType`.
//   • Standard queues accept `delaySeconds` (0–900) for deferred
//     visibility.  FIFO queues do NOT accept a per-message delay.
//   • Message attributes: Name/Value/Type triples with Type ∈
//     {String, Number, Binary}.  All three supported by the node.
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
