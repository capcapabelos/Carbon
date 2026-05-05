// lib/nodes/aiTransform/AiTransform.node.ts
// AI Transform Node - Modify data based on plain english instructions
// Based on n8n-nodes-base.aiTransform

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const aiTransformNode: INodeTypeDescription = {
  displayName: 'AI Transform',
  name: 'n8n-nodes-base.aiTransform',
  group: ['transform'],
  version: 1,
  description: 'Modify data based on instructions written in plain english',
  subtitle: 'AI Transform',
  defaults: {
    name: 'AI Transform',
  },
  icon: 'fa:magic',
  iconColor: 'violet',
  inputs: ['main'],
  outputs: ['main'],
  parameterPane: 'wide',
  hints: [
    {
      message:
        "This node doesn't have access to the contents of binary files. To use those contents here, use the 'Extract from File' node first.",
      displayCondition: '={{ $input.all().some(i => i.binary) }}',
      location: 'outputPane',
    },
  ],
  properties: [
    // Instructions
    {
      displayName: 'Instructions',
      name: 'instructions',
      type: 'string',
      default: '',
      description:
        "Provide instructions on how you want to transform the data, then click 'Generate code'. Use dot notation to refer to nested fields (e.g. address.street).",
      placeholder:
        "Example: Merge 'firstname' and 'lastname' into a field 'details.name' and sort by 'email'",
      typeOptions: {
        rows: 5,
      },
    },
    // Generated JavaScript (read-only)
    {
      displayName: 'Generated JavaScript',
      name: 'jsCode',
      type: 'string',
      typeOptions: {
        editor: 'jsEditor',
        rows: 10,
      },
      default: '',
      hint: 'Read-only. To edit this code, adjust the instructions or copy and paste it into a Code node.',
      noDataExpression: true,
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'AI Model',
          name: 'aiModel',
          type: 'options',
          default: 'auto',
          options: [
            {
              name: 'Auto',
              value: 'auto',
              description: 'Automatically selects the best model for the transformation',
            },
            {
              name: 'GPT-4',
              value: 'gpt-4',
              description: 'Best quality, slower',
            },
            {
              name: 'GPT-3.5',
              value: 'gpt-3.5',
              description: 'Faster, good for simple transformations',
            },
          ],
          description: 'Which AI model to use for generating the code',
        },
      ],
    },
  ],
  codex: {
    categories: ['AI', 'Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['GPT', 'LLM', 'Transform', 'AI Code', 'Natural Language', 'Generate'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.aitransform/',
        },
      ],
    },
  },
};
