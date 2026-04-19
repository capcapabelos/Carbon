// ═══════════════════════════════════════════════════════════════════
// templates/awscomprehend.ts — Connector template for AWS Comprehend
//
// 3 enrichment actions on the Text resource.  No fields are
// pre-seeded — the user decides which columns travel in each
// direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsComprehendTemplate: ConnectorTemplate = {
  service: 'awscomprehend',
  displayName: 'AWS Comprehend',
  description: 'Enrich text with language, sentiment and entity analysis via AWS Comprehend NLP',
  category: 'analytics',
  nodeNameForIcon: 'awscomprehend',

  actions: [
    // ── 1. Detect Dominant Language ────────────────────────
    {
      resource: 'text',
      operation: 'detectDominantLanguage',
      displayName: 'Detect Dominant Language',
      description: 'Identify the dominant language of a text — add an input column for the text to analyze, output columns to capture the language code and confidence score',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Detect Sentiment ────────────────────────────────
    {
      resource: 'text',
      operation: 'detectSentiment',
      displayName: 'Detect Sentiment',
      description: 'Classify sentiment as positive, negative, neutral or mixed — add an input column for the text, output columns for the label and per-class scores',
      direction: 'readwrite',
      fields: [],
    },

    // ── 3. Detect Entities ─────────────────────────────────
    {
      resource: 'text',
      operation: 'detectEntities',
      displayName: 'Detect Entities',
      description: 'Extract named entities (people, places, organizations, dates…) from a text — add an input column for the text, output columns to capture the entity list',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
