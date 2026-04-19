// ═══════════════════════════════════════════════════════════════════
// templates/awssns.ts — Connector template for AWS SNS
//
// 3 actions: Create Topic, Delete Topic, Publish Message.  No fields
// are pre-seeded — the user decides which columns travel in each
// direction via the "Add custom column" buttons.  `resource: ''`
// matches the SNS node's top-level (resource-less) operation shape.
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
