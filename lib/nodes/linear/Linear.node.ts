// lib/nodes/linear/Linear.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const linearNode: INodeTypeDescription = {
  displayName: 'Linear',
  name: 'n8n-nodes-base.linear',
  icon: 'file:linear.svg',
  group: ['output'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Linear API',
  defaults: {
    name: 'Linear',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'linearApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['apiToken'],
        },
      },
    },
    {
      name: 'linearOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'API Token',
          value: 'apiToken',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
        },
      ],
      default: 'apiToken',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Comment',
          value: 'comment',
        },
        {
          name: 'Issue',
          value: 'issue',
        },
      ],
      default: 'issue',
    },
    // Comment Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['comment'],
        },
      },
      options: [
        {
          name: 'Add Comment',
          value: 'addComment',
          description: 'Add a comment to an issue',
          action: 'Add a comment to an issue',
        },
      ],
      default: 'addComment',
    },
    // Issue Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['issue'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new issue',
          action: 'Create an issue',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an issue',
          action: 'Delete an issue',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an issue',
          action: 'Get an issue',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many issues',
          action: 'Get many issues',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update an issue',
          action: 'Update an issue',
        },
        {
          name: 'Add Link',
          value: 'addLink',
          description: 'Add a link to an issue',
          action: 'Add link to an issue',
        },
      ],
      default: 'create',
    },
    // Comment Fields
    {
      displayName: 'Issue ID',
      name: 'issueId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['comment'],
          operation: ['addComment'],
        },
      },
      default: '',
      description: 'The ID of the issue to add the comment to',
    },
    {
      displayName: 'Comment',
      name: 'comment',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['comment'],
          operation: ['addComment'],
        },
      },
      default: '',
      description: 'The comment text',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['comment'],
          operation: ['addComment'],
        },
      },
      options: [
        {
          displayName: 'Parent Comment ID',
          name: 'parentId',
          type: 'string',
          description: 'ID of the parent comment if this is a reply',
          default: '',
        },
      ],
    },
    // Issue Fields - Create
    {
      displayName: 'Team Name or ID',
      name: 'teamId',
      type: 'options',
      description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
      typeOptions: {
        loadOptionsMethod: 'getTeams',
      },
      required: true,
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      default: '',
    },
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'The title of the issue',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Assignee Name or ID',
          name: 'assigneeId',
          type: 'options',
          description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
          typeOptions: {
            loadOptionsMethod: 'getUsers',
          },
          default: '',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'The description of the issue in markdown format',
        },
        {
          displayName: 'Priority',
          name: 'priorityId',
          type: 'options',
          options: [
            { name: 'No Priority', value: 0 },
            { name: 'Urgent', value: 1 },
            { name: 'High', value: 2 },
            { name: 'Medium', value: 3 },
            { name: 'Low', value: 4 },
          ],
          default: 0,
        },
        {
          displayName: 'State Name or ID',
          name: 'stateId',
          type: 'options',
          description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
          typeOptions: {
            loadOptionsMethod: 'getStates',
            loadOptionsDependsOn: ['teamId'],
          },
          default: '',
        },
      ],
    },
    // Issue Fields - Get/Delete/Update
    {
      displayName: 'Issue ID',
      name: 'issueId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['get', 'delete', 'update', 'addLink'],
        },
      },
      default: '',
      description: 'The identifier of the issue',
    },
    // Issue Fields - Add Link
    {
      displayName: 'Link URL',
      name: 'link',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['addLink'],
        },
      },
      default: '',
      description: 'The URL to link to the issue',
    },
    // Issue Fields - Get All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    // Issue Fields - Update
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Assignee Name or ID',
          name: 'assigneeId',
          type: 'options',
          description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
          typeOptions: {
            loadOptionsMethod: 'getUsers',
          },
          default: '',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'The description of the issue in markdown format',
        },
        {
          displayName: 'Priority',
          name: 'priorityId',
          type: 'options',
          options: [
            { name: 'No Priority', value: 0 },
            { name: 'Urgent', value: 1 },
            { name: 'High', value: 2 },
            { name: 'Medium', value: 3 },
            { name: 'Low', value: 4 },
          ],
          default: 0,
        },
        {
          displayName: 'State Name or ID',
          name: 'stateId',
          type: 'options',
          description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
          typeOptions: {
            loadOptionsMethod: 'getStates',
          },
          default: '',
        },
        {
          displayName: 'Team Name or ID',
          name: 'teamId',
          type: 'options',
          description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
          typeOptions: {
            loadOptionsMethod: 'getTeams',
          },
          default: '',
        },
        {
          displayName: 'Title',
          name: 'title',
          type: 'string',
          default: '',
          description: 'The title of the issue',
        },
      ],
    },
  ],
};