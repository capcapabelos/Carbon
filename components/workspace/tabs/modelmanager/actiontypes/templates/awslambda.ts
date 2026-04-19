// ═══════════════════════════════════════════════════════════════════
// templates/awslambda.ts — Connector template for AWS Lambda
//
// 1 action: Invoke a function.  No fields are pre-seeded — the
// user decides which columns drive the payload and which columns
// capture the function's response.  `resource: ''` matches the
// Lambda node's top-level (resource-less) operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsLambdaTemplate: ConnectorTemplate = {
  service: 'awslambda',
  displayName: 'AWS Lambda',
  description: 'Invoke Lambda functions — send a JSON payload and capture the result for enrichment or side-effect workflows',
  category: 'cloud',
  nodeNameForIcon: 'awslambda',

  actions: [
    // ── 1. Invoke ──────────────────────────────────────────
    {
      resource: '',
      operation: 'invoke',
      displayName: 'Invoke a Function',
      description: 'Run a Lambda function — add input columns to build the JSON payload, output columns to capture fields from the function\'s response. Output shape depends on your function\'s code',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
