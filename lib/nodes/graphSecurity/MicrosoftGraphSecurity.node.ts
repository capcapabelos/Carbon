// lib/nodes/graphSecurity/MicrosoftGraphSecurity.node.ts

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const microsoftGraphSecurityNode: INodeTypeDescription = {
  displayName: 'Microsoft Graph Security',
  name: 'n8n-nodes-base.microsoftGraphSecurity',
  icon: 'file:microsoftGraph.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume the Microsoft Graph Security API',
  defaults: {
    name: 'Microsoft Graph Security',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftGraphSecurityOAuth2Api',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Secure Score',
          value: 'secureScore',
        },
        {
          name: 'Secure Score Control Profile',
          value: 'secureScoreControlProfile',
        },
      ],
      default: 'secureScore',
    },
    // ==================== SECURE SCORE OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['secureScore'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a secure score',
          action: 'Get a secure score',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many secure scores',
          action: 'Get many secure scores',
        },
      ],
      default: 'getAll',
    },
    // ==================== SECURE SCORE CONTROL PROFILE OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a secure score control profile',
          action: 'Get a secure score control profile',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many secure score control profiles',
          action: 'Get many secure score control profiles',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a secure score control profile',
          action: 'Update a secure score control profile',
        },
      ],
      default: 'getAll',
    },
    // ==================== SECURE SCORE FIELDS ====================
    // Secure Score ID (Get)
    {
      displayName: 'Secure Score ID',
      name: 'secureScoreId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['secureScore'],
          operation: ['get'],
        },
      },
      description: 'The ID of the secure score to retrieve',
    },
    // Secure Score Filters (GetAll)
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['secureScore'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Filter',
          name: 'filter',
          type: 'string',
          default: '',
          placeholder: "e.g. createdDateTime gt 2019-02-01T00:00:00Z",
          description: 'OData filter query. <a href="https://docs.microsoft.com/en-us/graph/query-parameters#filter-parameter">Learn more</a>.',
        },
        {
          displayName: 'Include Control Scores',
          name: 'includeControlScores',
          type: 'boolean',
          default: false,
          description: 'Whether to include control scores in the response',
        },
      ],
    },
    // ==================== SECURE SCORE CONTROL PROFILE FIELDS ====================
    // Secure Score Control Profile ID (Get, Update)
    {
      displayName: 'Secure Score Control Profile ID',
      name: 'secureScoreControlProfileId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
          operation: ['get', 'update'],
        },
      },
      description: 'The ID of the secure score control profile',
    },
    // Provider (Update)
    {
      displayName: 'Provider',
      name: 'provider',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
          operation: ['update'],
        },
      },
      description: 'Name of the control provider (e.g. SecureScore)',
    },
    // Vendor (Update)
    {
      displayName: 'Vendor',
      name: 'vendor',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
          operation: ['update'],
        },
      },
      description: 'Name of the control vendor (e.g. Microsoft)',
    },
    // Update Fields (Update)
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Assigned To',
          name: 'assignedTo',
          type: 'string',
          default: '',
          description: 'Name of the analyst the alert is assigned to for triage, investigation, or remediation',
        },
        {
          displayName: 'Comment',
          name: 'comment',
          type: 'string',
          default: '',
          description: 'Analyst comment on the control',
        },
        {
          displayName: 'State',
          name: 'state',
          type: 'options',
          options: [
            {
              name: 'Default',
              value: 'Default',
            },
            {
              name: 'Ignored',
              value: 'Ignored',
            },
            {
              name: 'Third Party',
              value: 'ThirdParty',
            },
          ],
          default: 'Default',
          description: 'Analyst-driven setting for the control',
        },
        {
          displayName: 'Tenant Note',
          name: 'tenantNote',
          type: 'string',
          default: '',
          description: 'Tenant notes for the control',
        },
      ],
    },
    // Secure Score Control Profile Filters (GetAll)
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['secureScoreControlProfile'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Filter',
          name: 'filter',
          type: 'string',
          default: '',
          placeholder: "e.g. vendor/provider eq 'SecureScore'",
          description: 'OData filter query. <a href="https://docs.microsoft.com/en-us/graph/query-parameters#filter-parameter">Learn more</a>.',
        },
      ],
    },
    // ==================== COMMON FIELDS ====================
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },
  ],
  codex: {
    categories: ['Development'],
    subcategories: {
      Development: ['Security'],
    },
    alias: ['microsoft', 'graph', 'security', 'secure score', 'compliance'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftgraphsecurity/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftGraphSecurityNode;