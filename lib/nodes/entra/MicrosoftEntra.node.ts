// lib/nodes/entra/MicrosoftEntra.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftEntraNode: INodeTypeDescription = {
  displayName: 'Microsoft Entra ID',
  name: 'n8n-nodes-base.microsoftEntra',
  icon: 'file:microsoftEntra.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Interact with Microsoft Entra ID API',
  defaults: {
    name: 'Microsoft Entra ID',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftEntraOAuth2Api',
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
          name: 'Group',
          value: 'group',
        },
        {
          name: 'User',
          value: 'user',
        },
      ],
      default: 'user',
    },
    // ==================== GROUP OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['group'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a group',
          action: 'Create a group',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a group',
          action: 'Delete a group',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a group',
          action: 'Get a group',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many groups',
          action: 'Get many groups',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a group',
          action: 'Update a group',
        },
      ],
      default: 'getAll',
    },
    // ==================== USER OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['user'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a user',
          action: 'Create a user',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a user',
          action: 'Delete a user',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a user',
          action: 'Get a user',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many users',
          action: 'Get many users',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a user',
          action: 'Update a user',
        },
      ],
      default: 'getAll',
    },
    // ==================== GROUP FIELDS ====================
    // Group ID (Get, Update, Delete)
    {
      displayName: 'Group',
      name: 'groupId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['delete', 'get', 'update'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getGroups',
            searchable: true,
          },
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 02bd9fd6-8f93-4758-87c3-1fb73740a315',
        },
      ],
      description: 'Select the group',
    },
    // Group Display Name (Create)
    {
      displayName: 'Display Name',
      name: 'displayName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
      description: 'The name to display in the address book for the group',
    },
    // Group Type (Create)
    {
      displayName: 'Group Type',
      name: 'groupType',
      type: 'options',
      required: true,
      default: 'security',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
      options: [
        {
          name: 'Microsoft 365',
          value: 'microsoft365',
        },
        {
          name: 'Security',
          value: 'security',
        },
      ],
      description: 'The type of group to create',
    },
    // Group Additional Fields (Create)
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An optional description for the group',
        },
        {
          displayName: 'Mail Enabled',
          name: 'mailEnabled',
          type: 'boolean',
          default: false,
          description: 'Whether the group is mail-enabled',
        },
        {
          displayName: 'Mail Nickname',
          name: 'mailNickname',
          type: 'string',
          default: '',
          description: 'The mail alias for the group',
        },
        {
          displayName: 'Security Enabled',
          name: 'securityEnabled',
          type: 'boolean',
          default: true,
          description: 'Whether the group is a security group',
        },
        {
          displayName: 'Visibility',
          name: 'visibility',
          type: 'options',
          options: [
            {
              name: 'Private',
              value: 'Private',
            },
            {
              name: 'Public',
              value: 'Public',
            },
          ],
          default: 'Private',
          description: 'Specifies the visibility of a Microsoft 365 group',
        },
      ],
    },
    // Group Update Fields
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An optional description for the group',
        },
        {
          displayName: 'Display Name',
          name: 'displayName',
          type: 'string',
          default: '',
          description: 'The name to display in the address book for the group',
        },
        {
          displayName: 'Mail Nickname',
          name: 'mailNickname',
          type: 'string',
          default: '',
          description: 'The mail alias for the group',
        },
        {
          displayName: 'Visibility',
          name: 'visibility',
          type: 'options',
          options: [
            {
              name: 'Private',
              value: 'Private',
            },
            {
              name: 'Public',
              value: 'Public',
            },
          ],
          default: 'Private',
          description: 'Specifies the visibility of a Microsoft 365 group',
        },
      ],
    },
    // ==================== USER FIELDS ====================
    // User ID (Get, Update, Delete)
    {
      displayName: 'User',
      name: 'userId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['delete', 'get', 'update'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getUsers',
            searchable: true,
          },
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 02bd9fd6-8f93-4758-87c3-1fb73740a315',
        },
        {
          displayName: 'By Principal Name',
          name: 'principalName',
          type: 'string',
          placeholder: 'e.g. john@example.com',
        },
      ],
      description: 'Select the user',
    },
    // User Display Name (Create)
    {
      displayName: 'Display Name',
      name: 'displayName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      description: 'The name to display in the address book for the user',
    },
    // User Principal Name (Create)
    {
      displayName: 'User Principal Name',
      name: 'userPrincipalName',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. john@example.com',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      description: 'The user principal name (UPN) of the user',
    },
    // Mail Nickname (Create)
    {
      displayName: 'Mail Nickname',
      name: 'mailNickname',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      description: 'The mail alias for the user',
    },
    // Password (Create)
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      description: 'The password for the user',
    },
    // User Additional Fields (Create)
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Account Enabled',
          name: 'accountEnabled',
          type: 'boolean',
          default: true,
          description: 'Whether the account is enabled',
        },
        {
          displayName: 'Department',
          name: 'department',
          type: 'string',
          default: '',
          description: 'The name of the department in which the user works',
        },
        {
          displayName: 'First Name',
          name: 'givenName',
          type: 'string',
          default: '',
          description: 'The given name (first name) of the user',
        },
        {
          displayName: 'Force Change Password Next Sign In',
          name: 'forceChangePasswordNextSignIn',
          type: 'boolean',
          default: false,
          description: 'Whether the user must change their password on the next login',
        },
        {
          displayName: 'Job Title',
          name: 'jobTitle',
          type: 'string',
          default: '',
          description: 'The user\'s job title',
        },
        {
          displayName: 'Last Name',
          name: 'surname',
          type: 'string',
          default: '',
          description: 'The user\'s surname (family name or last name)',
        },
        {
          displayName: 'Mobile Phone',
          name: 'mobilePhone',
          type: 'string',
          default: '',
          description: 'The primary cellular telephone number for the user',
        },
        {
          displayName: 'Office Location',
          name: 'officeLocation',
          type: 'string',
          default: '',
          description: 'The office location in the user\'s place of business',
        },
        {
          displayName: 'Usage Location',
          name: 'usageLocation',
          type: 'string',
          default: '',
          description: 'A two letter country code (ISO standard 3166)',
        },
      ],
    },
    // User Update Fields
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Account Enabled',
          name: 'accountEnabled',
          type: 'boolean',
          default: true,
          description: 'Whether the account is enabled',
        },
        {
          displayName: 'Department',
          name: 'department',
          type: 'string',
          default: '',
          description: 'The name of the department in which the user works',
        },
        {
          displayName: 'Display Name',
          name: 'displayName',
          type: 'string',
          default: '',
          description: 'The name to display in the address book for the user',
        },
        {
          displayName: 'First Name',
          name: 'givenName',
          type: 'string',
          default: '',
          description: 'The given name (first name) of the user',
        },
        {
          displayName: 'Job Title',
          name: 'jobTitle',
          type: 'string',
          default: '',
          description: 'The user\'s job title',
        },
        {
          displayName: 'Last Name',
          name: 'surname',
          type: 'string',
          default: '',
          description: 'The user\'s surname (family name or last name)',
        },
        {
          displayName: 'Mail Nickname',
          name: 'mailNickname',
          type: 'string',
          default: '',
          description: 'The mail alias for the user',
        },
        {
          displayName: 'Mobile Phone',
          name: 'mobilePhone',
          type: 'string',
          default: '',
          description: 'The primary cellular telephone number for the user',
        },
        {
          displayName: 'Office Location',
          name: 'officeLocation',
          type: 'string',
          default: '',
          description: 'The office location in the user\'s place of business',
        },
        {
          displayName: 'Usage Location',
          name: 'usageLocation',
          type: 'string',
          default: '',
          description: 'A two letter country code (ISO standard 3166)',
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
    // Options (Get, GetAll)
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['get', 'getAll'],
        },
      },
      options: [
        {
          displayName: 'Fields',
          name: 'select',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getUserProperties',
          },
          displayOptions: {
            show: {
              '/resource': ['user'],
            },
          },
          default: [],
          description: 'The fields to add to the output',
        },
        {
          displayName: 'Fields',
          name: 'select',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getGroupProperties',
          },
          displayOptions: {
            show: {
              '/resource': ['group'],
            },
          },
          default: [],
          description: 'The fields to add to the output',
        },
        {
          displayName: 'Filter',
          name: 'filter',
          type: 'string',
          default: '',
          placeholder: "e.g. startsWith(displayName, 'a')",
          displayOptions: {
            show: {
              '/operation': ['getAll'],
            },
          },
          description: 'OData filter query',
        },
      ],
    },
  ],
  codex: {
    categories: ['Development', 'Developer Tools'],
    subcategories: {
      Development: ['Identity & Access'],
    },
    alias: ['azure', 'active directory', 'ad', 'entra', 'microsoft', 'identity'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftentra/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftEntraNode;