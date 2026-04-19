// ═══════════════════════════════════════════════════════════════════
// templates/awsrekognition.ts — Connector template for AWS Rekognition
//
// 1 action on the Image resource.  No fields are pre-seeded — the
// user decides which columns drive the image source (S3 or binary)
// and the analysis `type` (detectFaces / detectLabels / …) via the
// "Add custom column" buttons.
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
