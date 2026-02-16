// lib/nodes/dynamics/MicrosoftDynamicsCrm.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftDynamicsCrmNode: INodeTypeDescription = {
  displayName: 'Microsoft Dynamics CRM',
  name: 'n8n-nodes-base.microsoftDynamicsCrm',
  icon: 'file:microsoftDynamicsCrm.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Microsoft Dynamics CRM API',
  defaults: {
    name: 'Microsoft Dynamics CRM',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftDynamicsOAuth2Api',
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
          name: 'Account',
          value: 'account',
        },
      ],
      default: 'account',
    },
    // Account Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['account'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create an account',
          action: 'Create an account',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an account',
          action: 'Delete an account',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an account',
          action: 'Get an account',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many accounts',
          action: 'Get many accounts',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update an account',
          action: 'Update an account',
        },
      ],
      default: 'create',
    },
    // Account Name (Create)
    {
      displayName: 'Account Name',
      name: 'name',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['create'],
        },
      },
      description: 'The name of the account',
    },
    // Account ID (Get, Update, Delete)
    {
      displayName: 'Account ID',
      name: 'accountId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['delete', 'get', 'update'],
        },
      },
      description: 'The ID of the account',
    },
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['account'],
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
          resource: ['account'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },
    // Additional Fields (Create)
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Account Category',
          name: 'accountcategorycode',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getAccountCategories',
          },
          default: '',
          description: 'Category of the account',
        },
        {
          displayName: 'Account Number',
          name: 'accountnumber',
          type: 'string',
          default: '',
          description: 'Account number',
        },
        {
          displayName: 'Annual Revenue',
          name: 'revenue',
          type: 'number',
          default: 0,
          description: 'Annual revenue of the account',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'Description of the account',
        },
        {
          displayName: 'Email',
          name: 'emailaddress1',
          type: 'string',
          default: '',
          description: 'Primary email address',
        },
        {
          displayName: 'Fax',
          name: 'fax',
          type: 'string',
          default: '',
          description: 'Fax number',
        },
        {
          displayName: 'Industry',
          name: 'industrycode',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getIndustryCodes',
          },
          default: '',
          description: 'Industry of the account',
        },
        {
          displayName: 'Number of Employees',
          name: 'numberofemployees',
          type: 'number',
          default: 0,
          description: 'Number of employees',
        },
        {
          displayName: 'Phone',
          name: 'telephone1',
          type: 'string',
          default: '',
          description: 'Main phone number',
        },
        {
          displayName: 'Website',
          name: 'websiteurl',
          type: 'string',
          default: '',
          description: 'Website URL',
        },
        {
          displayName: 'Addresses',
          name: 'addresses',
          placeholder: 'Add Address',
          type: 'fixedCollection',
          default: {},
          typeOptions: {
            multipleValues: true,
          },
          options: [
            {
              name: 'address',
              displayName: 'Address',
              values: [
                {
                  displayName: 'Address Type',
                  name: 'addresstypecode',
                  type: 'options',
                  typeOptions: {
                    loadOptionsMethod: 'getAddressTypes',
                  },
                  default: '',
                },
                {
                  displayName: 'Street 1',
                  name: 'line1',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Street 2',
                  name: 'line2',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'City',
                  name: 'city',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'State/Province',
                  name: 'stateorprovince',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Postal Code',
                  name: 'postalcode',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Country',
                  name: 'country',
                  type: 'string',
                  default: '',
                },
              ],
            },
          ],
        },
      ],
    },
    // Update Fields
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Account Category',
          name: 'accountcategorycode',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getAccountCategories',
          },
          default: '',
          description: 'Category of the account',
        },
        {
          displayName: 'Account Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'Name of the account',
        },
        {
          displayName: 'Account Number',
          name: 'accountnumber',
          type: 'string',
          default: '',
          description: 'Account number',
        },
        {
          displayName: 'Annual Revenue',
          name: 'revenue',
          type: 'number',
          default: 0,
          description: 'Annual revenue of the account',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'Description of the account',
        },
        {
          displayName: 'Email',
          name: 'emailaddress1',
          type: 'string',
          default: '',
          description: 'Primary email address',
        },
        {
          displayName: 'Fax',
          name: 'fax',
          type: 'string',
          default: '',
          description: 'Fax number',
        },
        {
          displayName: 'Industry',
          name: 'industrycode',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getIndustryCodes',
          },
          default: '',
          description: 'Industry of the account',
        },
        {
          displayName: 'Number of Employees',
          name: 'numberofemployees',
          type: 'number',
          default: 0,
          description: 'Number of employees',
        },
        {
          displayName: 'Phone',
          name: 'telephone1',
          type: 'string',
          default: '',
          description: 'Main phone number',
        },
        {
          displayName: 'Website',
          name: 'websiteurl',
          type: 'string',
          default: '',
          description: 'Website URL',
        },
        {
          displayName: 'Addresses',
          name: 'addresses',
          placeholder: 'Add Address',
          type: 'fixedCollection',
          default: {},
          typeOptions: {
            multipleValues: true,
          },
          options: [
            {
              name: 'address',
              displayName: 'Address',
              values: [
                {
                  displayName: 'Address Type',
                  name: 'addresstypecode',
                  type: 'options',
                  typeOptions: {
                    loadOptionsMethod: 'getAddressTypes',
                  },
                  default: '',
                },
                {
                  displayName: 'Street 1',
                  name: 'line1',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Street 2',
                  name: 'line2',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'City',
                  name: 'city',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'State/Province',
                  name: 'stateorprovince',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Postal Code',
                  name: 'postalcode',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Country',
                  name: 'country',
                  type: 'string',
                  default: '',
                },
              ],
            },
          ],
        },
      ],
    },
    // Filters (GetAll)
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Query',
          name: 'query',
          type: 'string',
          default: '',
          description: 'OData filter query. Example: name eq \'Contoso\'.',
        },
      ],
    },
    // Options (Get, GetAll)
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['account'],
          operation: ['create', 'get', 'getAll', 'update'],
        },
      },
      options: [
        {
          displayName: 'Return Fields',
          name: 'returnFields',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getAccountFields',
          },
          default: [],
          description: 'Fields to return',
        },
        {
          displayName: 'Expand Fields',
          name: 'expandFields',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getExpandableAccountFields',
          },
          default: [],
          displayOptions: {
            show: {
              '/operation': ['get', 'getAll'],
            },
          },
          description: 'Related fields to expand',
        },
      ],
    },
  ],
  codex: {
    categories: ['Marketing', 'Sales'],
    subcategories: {
      Marketing: ['CRM'],
      Sales: ['CRM'],
    },
    alias: ['dynamics', 'microsoft', 'crm', 'd365', 'dynamics365'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftdynamicscrm/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftDynamicsCrmNode;