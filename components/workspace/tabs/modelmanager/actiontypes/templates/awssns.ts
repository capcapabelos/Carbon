// ═══════════════════════════════════════════════════════════════════
// templates/awssns.ts — Connector template for AWS SNS
//
// 3 actions: Create Topic, Delete Topic, Publish Message.  No fields
// are pre-seeded — the user decides which columns travel in each
// direction via the "Add custom column" buttons.
//
// ── Nature of this service ──
// SNS is AWS's *pub/sub messaging* surface — publishers post to
// Topics, subscribers receive via HTTP, email, SMS, SQS, Lambda…
// The node exposed in this codebase is deliberately narrow: three
// operations aimed at outbound messaging and basic topic lifecycle.
// Subscription management, topic listing, SMS direct publish,
// FIFO message group parameters and platform-endpoint (mobile push)
// operations are NOT covered — extending them is a node-level
// enhancement, not a template change.
//
// ── Resource quirk ──
// Like the AWS Lambda node, SNS does not model a `resource`
// dimension — operations are top-level.  The ConnectorPicker
// normalises missing resources to `''` and the executor uses
// `:create`, `:delete`, `:publish` (empty resource, literal).  We
// match that here with `resource: ''` so the registry lookup
// succeeds.
//
// ── Identity ──
//   • `TopicArn`   — stable PK of a Topic (globally unique)
//   • `MessageId`  — receipt returned by Publish; useful for audit
//                    logs but NOT a persistent entity PK
// No composite keys.
//
// ── Direction rationale ──
//   • `create`  → readwrite.  AWS generates the TopicArn, which
//                 users typically want to capture back into the OT
//                 row that drove the creation.
//   • `delete`  → write.      Pure destructive; the executor echoes
//                 `{deleted: true, topicArn}` — no new info to read.
//   • `publish` → readwrite.  MessageId is AWS-generated receipt;
//                 mapping it into an audit log OT is the natural
//                 pattern.  Users who don't want it just leave the
//                 output section empty.
//
// ── Operational notes ──
//   • Message payload cap: 256 KB per publish (AWS-imposed).
//   • Email / SMS subscriptions follow double-opt-in; any
//     subscribe flow (once implemented) will return a pending-
//     confirmation ARN until the subscriber confirms.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsSnsTemplate: ConnectorTemplate = {
  service: 'awssns',
  displayName: 'AWS SNS',
  description: 'Publish messages to SNS topics and manage topic lifecycle for pub/sub notification flows',
  category: 'communication',
  nodeNameForIcon: 'awssns',

  actions: [
    // ── 1. Create Topic ────────────────────────────────────
    {
      resource: '',
      operation: 'create',
      displayName: 'Create a Topic',
      description: 'Provision a new SNS topic — add input columns for name/displayName/fifoTopic, output columns to capture the returned TopicArn',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Topic ────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete a Topic',
      description: 'Retire an SNS topic by ARN — add input columns to drive the TopicArn from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Publish Message ─────────────────────────────────
    {
      resource: '',
      operation: 'publish',
      displayName: 'Publish a Message',
      description: 'Send a message to an SNS topic (256 KB max) — add input columns for topicArn/message/subject, output columns to capture the returned MessageId for audit',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
