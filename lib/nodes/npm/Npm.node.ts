// lib/nodes/npm/Npm.node.ts
// NPM Node - Consume NPM registry API
// Based on n8n-nodes-base.npm

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const npmNode: INodeTypeDescription = {
  displayName: 'Npm',
  name: 'n8n-nodes-base.npm',
  group: ['input'],
  version: 1,
  subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
  description: 'Consume NPM registry API',
  defaults: {
    name: 'npm',
  },
  icon: 'file:npm.svg',
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'npmApi',
      required: false,
    },
  ],
  properties: [
    // Resource
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Package',
          value: 'package',
        },
        {
          name: 'Distribution Tag',
          value: 'distTag',
        },
      ],
      default: 'package',
    },
    
    // ========================================
    // PACKAGE OPERATIONS
    // ========================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      default: 'getMetadata',
      displayOptions: {
        show: {
          resource: ['package'],
        },
      },
      options: [
        {
          name: 'Get Metadata',
          value: 'getMetadata',
          action: 'Returns all the metadata for a package at a specific version',
          description: 'Returns all the metadata for a package at a specific version',
        },
        {
          name: 'Get Versions',
          value: 'getVersions',
          action: 'Returns all the versions for a package',
          description: 'Returns all the versions for a package',
        },
        {
          name: 'Search',
          value: 'search',
          action: 'Search for packages',
          description: 'Search for packages',
        },
      ],
    },
    
    // Package Name (for getMetadata, getVersions)
    {
      displayName: 'Package Name',
      name: 'packageName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['package'],
          operation: ['getMetadata', 'getVersions'],
        },
      },
    },
    
    // Package Version (for getMetadata)
    {
      displayName: 'Package Version',
      name: 'packageVersion',
      type: 'string',
      required: true,
      default: 'latest',
      displayOptions: {
        show: {
          resource: ['package'],
          operation: ['getMetadata'],
        },
      },
    },
    
    // Query (for search)
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['package'],
          operation: ['search'],
        },
      },
      default: '',
      description: 'The query text used to search for packages',
    },
    
    // Limit (for search)
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 10,
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      displayOptions: {
        show: {
          resource: ['package'],
          operation: ['search'],
        },
      },
      description: 'Max number of results to return',
    },
    
    // Offset (for search)
    {
      displayName: 'Offset',
      name: 'offset',
      type: 'number',
      default: 0,
      typeOptions: {
        minValue: 0,
      },
      displayOptions: {
        show: {
          resource: ['package'],
          operation: ['search'],
        },
      },
      description: 'Offset to return results from',
    },
    
    // ========================================
    // DIST TAG OPERATIONS
    // ========================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      default: 'getMany',
      displayOptions: {
        show: {
          resource: ['distTag'],
        },
      },
      options: [
        {
          name: 'Get All',
          value: 'getMany',
          action: 'Returns all the dist-tags for a package',
          description: 'Returns all the dist-tags for a package',
        },
        {
          name: 'Update',
          value: 'update',
          action: 'Update the dist-tags for a package',
          description: 'Update the dist-tags for a package',
        },
      ],
    },
    
    // Package Name (for distTag operations)
    {
      displayName: 'Package Name',
      name: 'packageName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['distTag'],
          operation: ['getMany', 'update'],
        },
      },
    },
    
    // Package Version (for distTag update)
    {
      displayName: 'Package Version',
      name: 'packageVersion',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['distTag'],
          operation: ['update'],
        },
      },
    },
    
    // Distribution Tag Name (for distTag update)
    {
      displayName: 'Distribution Tag Name',
      name: 'distTagName',
      type: 'string',
      required: true,
      default: 'latest',
      displayOptions: {
        show: {
          resource: ['distTag'],
          operation: ['update'],
        },
      },
    },
  ],
  codex: {
    categories: ['Development'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.npm/',
        },
      ],
      credentialDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/credentials/npm/',
        },
      ],
    },
  },
};