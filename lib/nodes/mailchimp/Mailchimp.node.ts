// lib/nodes/mailchimp/Mailchimp.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const mailchimpNode: INodeTypeDescription = {
  displayName: 'Mailchimp',
  name: 'n8n-nodes-base.mailchimp',
  icon: 'file:mailchimp.svg',
  group: ['output'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Mailchimp API',
  defaults: {
    name: 'Mailchimp',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'mailchimpApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['apiKey'],
        },
      },
    },
    {
      name: 'mailchimpOAuth2Api',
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
          name: 'API Key',
          value: 'apiKey',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
        },
      ],
      default: 'apiKey',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Campaign',
          value: 'campaign',
        },
        {
          name: 'List Group',
          value: 'listGroup',
        },
        {
          name: 'Member',
          value: 'member',
        },
        {
          name: 'Member Tag',
          value: 'memberTag',
        },
      ],
      default: 'member',
      required: true,
    },
    // Member Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      required: true,
      displayOptions: {
        show: {
          resource: ['member'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new member on list',
          action: 'Create a member',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a member on list',
          action: 'Delete a member',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a member on list',
          action: 'Get a member',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many members on a list',
          action: 'Get many members',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a new member on list',
          action: 'Update a member',
        },
      ],
      default: 'create',
    },
    // Member Tag Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      required: true,
      displayOptions: {
        show: {
          resource: ['memberTag'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Add tags from a list member',
          action: 'Create a member tag',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Remove tags from a list member',
          action: 'Delete a member tag',
        },
      ],
      default: 'create',
    },
    // List Group Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      required: true,
      displayOptions: {
        show: {
          resource: ['listGroup'],
        },
      },
      options: [
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many groups',
          action: 'Get many list groups',
        },
      ],
      default: 'getAll',
    },
    // Campaign Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      required: true,
      displayOptions: {
        show: {
          resource: ['campaign'],
        },
      },
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a campaign',
          action: 'Delete a campaign',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a campaign',
          action: 'Get a campaign',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many campaigns',
          action: 'Get many campaigns',
        },
        {
          name: 'Replicate',
          value: 'replicate',
          description: 'Replicate a campaign',
          action: 'Replicate a campaign',
        },
        {
          name: 'Resend',
          value: 'resend',
          description: 'Creates a Resend to Non-Openers version of this campaign',
          action: 'Resend a campaign',
        },
        {
          name: 'Send',
          value: 'send',
          description: 'Send a campaign',
          action: 'Send a campaign',
        },
      ],
      default: 'getAll',
    },
    // Member Create Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      required: true,
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'Email address for a subscriber',
    },
    {
      displayName: 'Status',
      name: 'status',
      type: 'options',
      required: true,
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['create'],
        },
      },
      options: [
        { name: 'Cleaned', value: 'cleaned' },
        { name: 'Pending', value: 'pending' },
        { name: 'Subscribed', value: 'subscribed' },
        { name: 'Transactional', value: 'transactional' },
        { name: 'Unsubscribed', value: 'unsubscribed' },
      ],
      default: '',
      description: "Subscriber's current status",
    },
    {
      displayName: 'JSON Parameters',
      name: 'jsonParameters',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Email Type',
          name: 'emailType',
          type: 'options',
          options: [
            { name: 'HTML', value: 'html' },
            { name: 'Text', value: 'text' },
          ],
          default: '',
          description: 'Type of email this member asked to get',
        },
        {
          displayName: 'Language',
          name: 'language',
          type: 'string',
          default: '',
          description: "If set/detected, the subscriber's language",
        },
        {
          displayName: 'Opt-in IP',
          name: 'ipOptIn',
          type: 'string',
          default: '',
          description: 'The IP address the subscriber used to confirm their opt-in status',
        },
        {
          displayName: 'Signup IP',
          name: 'ipSignup',
          type: 'string',
          default: '',
          description: 'IP address the subscriber signed up from',
        },
        {
          displayName: 'Signup Timestamp',
          name: 'timestampSignup',
          type: 'dateTime',
          default: '',
          description: 'The date and time the subscriber signed up for the list in ISO 8601 format',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'The tags that are associated with a member separated by ,',
        },
        {
          displayName: 'Vip',
          name: 'vip',
          type: 'boolean',
          default: false,
          description: 'Vip status for subscribers',
        },
        {
          displayName: 'Opt-in Timestamp',
          name: 'timestampOpt',
          type: 'dateTime',
          default: '',
          description: 'The date and time the subscribe confirmed their opt-in status in ISO 8601 format',
        },
      ],
    },
    // Member Delete Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: "Member's email",
    },
    // Member Get Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['get'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['get'],
        },
      },
      default: '',
      required: true,
      description: "Member's email",
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['get'],
        },
      },
      options: [
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'A comma-separated list of fields to return',
        },
        {
          displayName: 'Exclude Fields',
          name: 'excludeFields',
          type: 'string',
          default: '',
          description: 'A comma-separated list of fields to exclude',
        },
      ],
    },
    // Member Get All Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['getAll'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['member'],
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
          resource: ['member'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 1000,
      },
      default: 500,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Before Last Changed',
          name: 'beforeLastChanged',
          type: 'dateTime',
          default: '',
          description: 'Restrict results to subscribers whose information changed before the set timeframe',
        },
        {
          displayName: 'Before Timestamp Opt',
          name: 'beforeTimestampOpt',
          type: 'dateTime',
          default: '',
          description: 'Restrict results to subscribers who opted-in before the set timeframe',
        },
        {
          displayName: 'Email Type',
          name: 'emailType',
          type: 'options',
          options: [
            { name: 'HTML', value: 'html' },
            { name: 'Text', value: 'text' },
          ],
          default: '',
          description: 'Type of email this member asked to get',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Cleaned', value: 'cleaned' },
            { name: 'Pending', value: 'pending' },
            { name: 'Subscribed', value: 'subscribed' },
            { name: 'Transactional', value: 'transactional' },
            { name: 'Unsubscribed', value: 'unsubscribed' },
          ],
          default: '',
          description: "Subscriber's current status",
        },
        {
          displayName: 'Since Last Changed',
          name: 'sinceLastChanged',
          type: 'dateTime',
          default: '',
          description: 'Restrict results to subscribers whose information changed after the set timeframe',
        },
      ],
    },
    // Member Update Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['update'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      required: true,
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['update'],
        },
      },
      default: '',
      description: 'Email address of the subscriber',
    },
    {
      displayName: 'JSON Parameters',
      name: 'jsonParameters',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['update'],
        },
      },
    },
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['member'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Email Type',
          name: 'emailType',
          type: 'options',
          options: [
            { name: 'HTML', value: 'html' },
            { name: 'Text', value: 'text' },
          ],
          default: '',
          description: 'Type of email this member asked to get',
        },
        {
          displayName: 'Language',
          name: 'language',
          type: 'string',
          default: '',
          description: "If set/detected, the subscriber's language",
        },
        {
          displayName: 'Opt-in IP',
          name: 'ipOptIn',
          type: 'string',
          default: '',
          description: 'The IP address the subscriber used to confirm their opt-in status',
        },
        {
          displayName: 'Signup IP',
          name: 'ipSignup',
          type: 'string',
          default: '',
          description: 'IP address the subscriber signed up from',
        },
        {
          displayName: 'Signup Timestamp',
          name: 'timestampSignup',
          type: 'dateTime',
          default: '',
          description: 'The date and time the subscriber signed up for the list in ISO 8601 format',
        },
        {
          displayName: 'Skip Merge Validation',
          name: 'skipMergeValidation',
          type: 'boolean',
          default: false,
          description: 'Whether member data will be accepted without merge field values, even if the merge field is usually required',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Cleaned', value: 'cleaned' },
            { name: 'Pending', value: 'pending' },
            { name: 'Subscribed', value: 'subscribed' },
            { name: 'Transactional', value: 'transactional' },
            { name: 'Unsubscribed', value: 'unsubscribed' },
          ],
          default: '',
          description: "Subscriber's current status",
        },
        {
          displayName: 'Vip',
          name: 'vip',
          type: 'boolean',
          default: false,
          description: 'Vip status for subscribers',
        },
        {
          displayName: 'Opt-in Timestamp',
          name: 'timestampOpt',
          type: 'dateTime',
          default: '',
          description: 'The date and time the subscribe confirmed their opt-in status in ISO 8601 format',
        },
      ],
    },
    // Member Tag Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['memberTag'],
          operation: ['create', 'delete'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      required: true,
      displayOptions: {
        show: {
          resource: ['memberTag'],
          operation: ['create', 'delete'],
        },
      },
      default: '',
      description: 'Email address of the subscriber',
    },
    {
      displayName: 'Tags',
      name: 'tags',
      type: 'string',
      typeOptions: {
        multipleValues: true,
        multipleValueButtonText: 'Add Tag',
      },
      displayOptions: {
        show: {
          resource: ['memberTag'],
          operation: ['create', 'delete'],
        },
      },
      default: [],
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['memberTag'],
          operation: ['create', 'delete'],
        },
      },
      options: [
        {
          displayName: 'Is Syncing',
          name: 'isSyncing',
          type: 'boolean',
          default: false,
          description: 'Whether automations based on the tags in the request will not fire',
        },
      ],
    },
    // List Group Get All Fields
    {
      displayName: 'List Name or ID',
      name: 'list',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getLists',
      },
      displayOptions: {
        show: {
          resource: ['listGroup'],
          operation: ['getAll'],
        },
      },
      default: '',
      required: true,
      description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    {
      displayName: 'Group Category Name or ID',
      name: 'groupCategory',
      type: 'options',
      description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
      typeOptions: {
        loadOptionsMethod: 'getGroupCategories',
        loadOptionsDependsOn: ['list'],
      },
      displayOptions: {
        show: {
          resource: ['listGroup'],
          operation: ['getAll'],
        },
      },
      default: '',
      required: true,
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['listGroup'],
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
          resource: ['listGroup'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 1000,
      },
      default: 500,
      description: 'Max number of results to return',
    },
    // Campaign Get All Fields
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['campaign'],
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
          resource: ['campaign'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 1000,
      },
      default: 10,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['campaign'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Before Create Time',
          name: 'beforeCreateTime',
          type: 'dateTime',
          default: '',
          description: 'Restrict the response to campaigns created before the set time',
        },
        {
          displayName: 'Before Send Time',
          name: 'beforeSendTime',
          type: 'dateTime',
          default: '',
          description: 'Restrict the response to campaigns sent before the set time',
        },
        {
          displayName: 'List Name or ID',
          name: 'listId',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getLists',
          },
          default: '',
          description: 'List of lists. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
        },
        {
          displayName: 'Since Create Time',
          name: 'sinceCreateTime',
          type: 'dateTime',
          default: '',
          description: 'Restrict the response to campaigns created after the set time',
        },
        {
          displayName: 'Since Send Time',
          name: 'sinceSendTime',
          type: 'dateTime',
          default: '',
          description: 'Restrict the response to campaigns sent after the set time',
        },
        {
          displayName: 'Sort Direction',
          name: 'sortDirection',
          type: 'options',
          options: [
            { name: 'ASC', value: 'ASC' },
            { name: 'DESC', value: 'DESC' },
          ],
          default: '',
          description: 'Determines the order direction for sorted results',
        },
        {
          displayName: 'Sort Field',
          name: 'sortField',
          type: 'options',
          options: [
            { name: 'Create Time', value: 'create_time' },
            { name: 'Send Time', value: 'send_time' },
          ],
          default: '',
          description: 'Returns files sorted by the specified field',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Save', value: 'save' },
            { name: 'Sending', value: 'sending' },
            { name: 'Sent', value: 'sent' },
            { name: 'Schedule', value: 'schedule' },
          ],
          default: '',
          description: 'The status of the campaign',
        },
      ],
    },
    // Campaign ID for send, get, delete, replicate, resend
    {
      displayName: 'Campaign ID',
      name: 'campaignId',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['campaign'],
          operation: ['send', 'get', 'delete', 'replicate', 'resend'],
        },
      },
      required: true,
      default: '',
      description: 'The unique ID for the campaign',
    },
  ],
};