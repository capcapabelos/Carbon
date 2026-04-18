// ═══════════════════════════════════════════════════════════════════
// templates/awslambda.ts — Connector template for AWS Lambda
//
// 1 action: Invoke a function.  No fields are pre-seeded — the
// user decides which columns drive the payload and which columns
// capture the function's response via the "Add custom column"
// buttons.
//
// ── Nature of this service ──
// Lambda is a *compute / execution* surface, not a data store.
// The single exposed action (`invoke`) sends a JSON payload to a
// user-defined function and receives that function's JSON output
// back.  Think of it as a general-purpose "run my code" enrichment
// op — conceptually close to Comprehend's stateless transform, but
// where the transform is code the user owns.
//
// ── Output schema is user-defined ──
// Unlike Comprehend (known Sentiment/Entities shapes) or IAM
// (AWS-specified User/Group objects), the `payload` field of an
// Invoke response is *whatever the function returns*.  There is
// no canonical schema.  When mapping outputs, the user must know
// their own function's contract — we surface this in the action
// description so it isn't a surprise.
//
// ── Resource quirk ──
// The AWS Lambda node does not model a `resource` dimension —
// `invoke` is a bare top-level operation.  The ConnectorPicker
// normalises missing resources to `''`, and the executor uses
// `:invoke` (empty resource, literal).  We match that here with
// `resource: ''` so the registry lookup succeeds.
//
// ── Error surface ──
// The wrapper should treat a response with a non-null
// `functionError` field as a failure, even when `statusCode` is
// 200 — that is Lambda's signal that the user's code threw.  This
// is the executor's concern, not the template's, but worth
// flagging for future maintainers.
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
