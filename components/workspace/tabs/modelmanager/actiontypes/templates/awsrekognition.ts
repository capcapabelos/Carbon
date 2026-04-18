// ═══════════════════════════════════════════════════════════════════
// templates/awsrekognition.ts — Connector template for AWS Rekognition
//
// 1 action on the Image resource.  No fields are pre-seeded — the
// user decides which columns drive the image source and which
// columns capture the analysis results via the "Add custom column"
// buttons.
//
// ── Nature of this service ──
// Rekognition is *computer-vision enrichment* — stateless, like
// Comprehend.  Each call analyses a single image (by S3 reference
// or binary payload) and returns a structured detection object.
// No CRUD, no stored records.
//
// ── Single-action design rationale ──
// The underlying node exposes one operation, `analyze`, with a
// secondary `type` parameter that switches among five analyses:
//
//   • detectFaces              — faces, age, emotions, landmarks
//   • detectLabels             — objects, scenes, concepts
//   • detectModerationLabels   — NSFW / unsafe content flags
//   • detectText               — OCR-style text regions
//   • recognizeCelebrity       — known-celebrity matches
//
// Because the registry matches actions by `(resource, operation)`
// and each `type` value would collide with the same key, we ship
// one template action and let the user set `type` through the
// mapping UI (typically a static input row, occasionally a direct
// mapping from an OT column for per-row dynamic analysis).
//
// If we later split these into five discrete actions, that's a
// ConnectorPicker enhancement (treat `type` as a synthetic
// operation dimension), not a template change.
//
// ── Output shapes are type-dependent ──
// The response structure varies with the chosen `type`:
//   detectFaces              → { faceDetails[], count }
//   detectLabels             → [ { Name, Confidence, Instances[], Parents[] } ]
//   detectModerationLabels   → [ { Name, Confidence, ParentName } ]
//   detectText               → [ { DetectedText, Type, Confidence, Geometry } ]
//   recognizeCelebrity       → { celebrities[], unrecognized[] }
//
// The user's output mapping must reflect whichever type this
// particular action type is pinned to.
//
// ── Image source ──
// Two input modes, selected via the `binaryData` boolean param:
//   • S3      (`binaryData=false`) → `bucket` + `name` (+ `version`)
//   • binary  (`binaryData=true`)  → `binaryPropertyName` points
//                                    at an upstream binary field
//
// For per-row enrichment (OT column → image) the S3 pattern is
// the natural fit — map OT columns to `bucket` and `name`.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsRekognitionTemplate: ConnectorTemplate = {
  service: 'awsrekognition',
  displayName: 'AWS Rekognition',
  description: 'Run computer-vision analyses (faces, labels, text, moderation, celebrities) over images by S3 reference or binary payload',
  category: 'cloud',
  nodeNameForIcon: 'awsrekognition',

  actions: [
    // ── 1. Analyze Image ───────────────────────────────────
    {
      resource: 'image',
      operation: 'analyze',
      displayName: 'Analyze an Image',
      description: 'Send an image and receive a structured analysis — add an input column for the analysis type (detectFaces / detectLabels / detectModerationLabels / detectText / recognizeCelebrity), input columns for the image source (S3 bucket+name or binary field), and output columns for the detections',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
