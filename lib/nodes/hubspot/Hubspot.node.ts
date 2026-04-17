// lib/nodes/hubspot/Hubspot.node.ts
// Definición completa del nodo HubSpot para n8n
// v2.2: CRM completo - Contacts, Companies, Deals, Tickets, Forms, Engagements
// Basado en HubspotV2 de n8n-nodes-base

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const hubspotIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNjIuODgzIDY5Ljg4MyI+PHVzZSB4bGluazpocmVmPSIjYSIgeD0iMi40NDIiIHk9IjIuNDQyIi8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxwYXRoIGZpbGw9IiNmODc2MWYiIGZpbGwtcnVsZT0ibm9uemVybyIgc3Ryb2tlPSJub25lIiBkPSJNNTUuNTA0IDMwLjQwMWExNi4yNiAxNi4yNiAwIDAgMC01LjkwNC01Ljg2NGMtMS44NjUtMS4wODQtMy43OTQtMS43NzMtNS45NzItMi4wN3YtNy43OThhNS43MSA1LjcxIDAgMCAwIDMuNTI1LTUuMzU3IDUuODYgNS44NiAwIDAgMC01Ljg1OS01Ljg4OSA1LjkxIDUuOTEgMCAwIDAtNS45MDggNS44ODljMCAyLjM5MyAxLjI3IDQuNDM0IDMuNDUyIDUuMzU3djcuNzU0YTE3IDE3IDAgMCAwLTUuMTk1IDEuNjMxTDEyLjc2OSA4LjI0N2MuMTQ2LS41NTIuMjczLTEuMTIzLjI3My0xLjcyNEE2LjUyIDYuNTIgMCAwIDAgNi41MTkgMCA2LjUyIDYuNTIgMCAwIDAgMCA2LjUyNGE2LjUyMyA2LjUyMyAwIDAgMCA2LjUyNCA2LjUyNCA2LjQ3IDYuNDcgMCAwIDAgMy4zNS0uOTUybDEuMzY3IDEuMDM1IDE4LjcyNiAxMy41MDFjLS45OTEuOTA4LTEuOTE0IDEuOTQzLTIuNjUxIDMuMTA1LTEuNDk0IDIuMzY4LTIuNDA3IDQuOTcxLTIuNDA3IDcuODEzdi41ODZhMTYuNCAxNi40IDAgMCAwIDEuMDI1IDUuNjQ1QzI2LjUgNDUuMzI0IDI3LjMzIDQ2LjczIDI4LjM2MSA0OGwtNi4yMjEgNi4yMzVhNS4wMSA1LjAxIDAgMCAwLTUuMjk4IDEuMTYyYy0uOTQ3Ljk0Mi0xLjQ4IDIuMjI3LTEuNDc1IDMuNTY1cy41MjcgMi42MTIgMS40NzkgMy41NjQgMi4yMjcgMS40OCAzLjU2NSAxLjQ4YTUgNSAwIDAgMCAzLjU2NS0xLjQ4IDUuMDUgNS4wNSAwIDAgMCAxLjQ3NS0zLjU2NCA1IDUgMCAwIDAtLjIzNC0xLjUxNGw2LjQyNi02LjQyNmExNiAxNiAwIDAgMCAyLjg1NiAxLjU2MyAxNi43IDE2LjcgMCAwIDAgNi42ODUgMS40MDZoLjQzOWExNS43NiAxNS43NiAwIDAgMCA3LjYyNy0xLjkyOSAxNS43NyAxNS43NyAwIDAgMCA1Ljk3Ny01LjYzYzEuNDk5LTIuMzkzIDIuMzE5LTUuMDQ0IDIuMzE5LTcuOTU5di0uMTQ2YzAtMi44NjYtLjY2NC01LjUwOC0yLjA1MS03Ljkzem0tNy44NDcgMTMuNDg3Yy0xLjc0MyAxLjkzOC0zLjc1IDMuMTM1LTYuMDE2IDMuMTM1aC0uNDNjLTEuMjk0IDAtMi41NjQtLjM1Ni0zLjc5OS0xLjAxMWE4LjggOC44IDAgMCAxLTMuMzMtMy4wMzJjLS44OTgtMS4yNy0xLjM4Ny0yLjY1Ni0xLjM4Ny00LjEyNnYtLjQzOWMwLTEuNDQ1LjI3OC0yLjgxNy45NzctNC4xMTEuNzQ3LTEuNDY1IDEuNzU4LTIuNTE1IDMuMTAxLTMuMzg5YTcuNiA3LjYgMCAwIDEgNC4yOTctMS4yOTRoLjE0N2MxLjQxNiAwIDIuNzY5LjI3OCA0LjAzOC45MjhhOC41NiA4LjU2IDAgMCAxIDMuMTc0IDIuODg2IDkuMiA5LjIgMCAwIDEgMS40MjEgNC4wNTNsLjAzNC45MTNjMCAxLjk4Ny0uNzYyIDMuODI4LTIuMjggNS40OTh6Ii8+PC9zeW1ib2w+PC9zdmc+';

/**
 * HubSpot Node - CRM completo
 * Soporta: API Key (legacy), App Token (recomendado)
 */
export const hubspotNode: INodeTypeDescription = {
  displayName: 'HubSpot',
  name: 'n8n-nodes-base.hubspot',
  icon: hubspotIcon,
  iconColor: '#FF7A59',
  group: ['output'],
  version: [1, 2, 2.1, 2.2],
  defaultVersion: 2.2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume HubSpot API',
  defaults: {
    name: 'HubSpot',
  },

  // Credentials
  credentials: [
    {
      name: 'hubspotApi',
      displayName: 'HubSpot API Key (Deprecated)',
      required: true,
      displayOptions: {
        show: {
          authentication: ['apiKey'],
        },
      },
    },
    {
      name: 'hubspotAppToken',
      displayName: 'HubSpot App Token',
      required: true,
      displayOptions: {
        show: {
          authentication: ['appToken'],
        },
      },
    },
    {
      name: 'hubspotOAuth2Api',
      displayName: 'HubSpot OAuth2',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Sales'],
    alias: ['crm', 'contact', 'company', 'deal', 'ticket', 'form', 'marketing'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'App Token',
          value: 'appToken',
          description: 'Use a HubSpot Private App Token (recommended)',
        },
        {
          name: 'API Key (Deprecated)',
          value: 'apiKey',
          description: 'Use a HubSpot API key (deprecated Nov 2022)',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
          description: 'Use OAuth2 authentication',
        },
      ],
      default: 'appToken',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Contact',
          value: 'contact',
          description: 'Manage CRM contacts',
        },
        {
          name: 'Company',
          value: 'company',
          description: 'Manage CRM companies',
        },
        {
          name: 'Deal',
          value: 'deal',
          description: 'Manage CRM deals',
        },
        {
          name: 'Ticket',
          value: 'ticket',
          description: 'Manage support tickets',
        },
        {
          name: 'Form',
          value: 'form',
          description: 'Manage forms and submissions',
        },
        {
          name: 'Engagement',
          value: 'engagement',
          description: 'Manage engagements (calls, emails, meetings, notes, tasks)',
        },
      ],
      default: 'contact',
    },

    // ============================================================================
    // CONTACT OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['contact'],
        },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a contact', action: 'Create a contact' },
        { name: 'Delete', value: 'delete', description: 'Delete a contact', action: 'Delete a contact' },
        { name: 'Get', value: 'get', description: 'Get a contact', action: 'Get a contact' },
        { name: 'Get Many', value: 'getAll', description: 'Get many contacts', action: 'Get many contacts' },
        { name: 'Search', value: 'search', description: 'Search contacts', action: 'Search contacts' },
        { name: 'Update', value: 'update', description: 'Update a contact', action: 'Update a contact' },
      ],
      default: 'create',
    },

    // ============================================================================
    // COMPANY OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['company'],
        },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a company', action: 'Create a company' },
        { name: 'Delete', value: 'delete', description: 'Delete a company', action: 'Delete a company' },
        { name: 'Get', value: 'get', description: 'Get a company', action: 'Get a company' },
        { name: 'Get Many', value: 'getAll', description: 'Get many companies', action: 'Get many companies' },
        { name: 'Search', value: 'search', description: 'Search companies', action: 'Search companies' },
        { name: 'Update', value: 'update', description: 'Update a company', action: 'Update a company' },
      ],
      default: 'create',
    },

    // ============================================================================
    // DEAL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['deal'],
        },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a deal', action: 'Create a deal' },
        { name: 'Delete', value: 'delete', description: 'Delete a deal', action: 'Delete a deal' },
        { name: 'Get', value: 'get', description: 'Get a deal', action: 'Get a deal' },
        { name: 'Get Many', value: 'getAll', description: 'Get many deals', action: 'Get many deals' },
        { name: 'Search', value: 'search', description: 'Search deals', action: 'Search deals' },
        { name: 'Update', value: 'update', description: 'Update a deal', action: 'Update a deal' },
      ],
      default: 'create',
    },

    // ============================================================================
    // TICKET OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['ticket'],
        },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a ticket', action: 'Create a ticket' },
        { name: 'Delete', value: 'delete', description: 'Delete a ticket', action: 'Delete a ticket' },
        { name: 'Get', value: 'get', description: 'Get a ticket', action: 'Get a ticket' },
        { name: 'Get Many', value: 'getAll', description: 'Get many tickets', action: 'Get many tickets' },
        { name: 'Update', value: 'update', description: 'Update a ticket', action: 'Update a ticket' },
      ],
      default: 'create',
    },

    // ============================================================================
    // FORM OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['form'],
        },
      },
      options: [
        { name: 'Get', value: 'get', description: 'Get a form', action: 'Get a form' },
        { name: 'Get Many', value: 'getAll', description: 'Get many forms', action: 'Get many forms' },
        { name: 'Get Submissions', value: 'getSubmissions', description: 'Get form submissions', action: 'Get form submissions' },
      ],
      default: 'getAll',
    },

    // ============================================================================
    // ENGAGEMENT OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['engagement'],
        },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create an engagement', action: 'Create an engagement' },
        { name: 'Delete', value: 'delete', description: 'Delete an engagement', action: 'Delete an engagement' },
        { name: 'Get', value: 'get', description: 'Get an engagement', action: 'Get an engagement' },
        { name: 'Get Many', value: 'getAll', description: 'Get many engagements', action: 'Get many engagements' },
      ],
      default: 'create',
    },

    // ============================================================================
    // CONTACT FIELDS
    // ============================================================================

    // ---- contact:create / contact:update ----
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. john@example.com',
      description: 'The email address of the contact',
      displayOptions: {
        show: {
          resource: ['contact'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Contact ID',
      name: 'contactId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 12345',
      description: 'The ID of the contact',
      displayOptions: {
        show: {
          resource: ['contact'],
          operation: ['update', 'get', 'delete'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['contact'],
          operation: ['create', 'update'],
        },
      },
      options: [
        { displayName: 'First Name', name: 'firstname', type: 'string', default: '' },
        { displayName: 'Last Name', name: 'lastname', type: 'string', default: '' },
        { displayName: 'Phone', name: 'phone', type: 'string', default: '' },
        { displayName: 'Company', name: 'company', type: 'string', default: '' },
        { displayName: 'Website', name: 'website', type: 'string', default: '' },
        { displayName: 'Job Title', name: 'jobtitle', type: 'string', default: '' },
        { displayName: 'Lifecycle Stage', name: 'lifecyclestage', type: 'options', options: [
          { name: 'Subscriber', value: 'subscriber' },
          { name: 'Lead', value: 'lead' },
          { name: 'Marketing Qualified Lead', value: 'marketingqualifiedlead' },
          { name: 'Sales Qualified Lead', value: 'salesqualifiedlead' },
          { name: 'Opportunity', value: 'opportunity' },
          { name: 'Customer', value: 'customer' },
          { name: 'Evangelist', value: 'evangelist' },
          { name: 'Other', value: 'other' },
        ], default: 'subscriber' },
        { displayName: 'Lead Status', name: 'hs_lead_status', type: 'string', default: '' },
        { displayName: 'City', name: 'city', type: 'string', default: '' },
        { displayName: 'State', name: 'state', type: 'string', default: '' },
        { displayName: 'Country', name: 'country', type: 'string', default: '' },
        { displayName: 'Zip Code', name: 'zip', type: 'string', default: '' },
      ],
    },

    // ---- contact:getAll ----
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          resource: ['contact', 'company', 'deal', 'ticket', 'form', 'engagement'],
          operation: ['getAll'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 250,
      },
      displayOptions: {
        show: {
          resource: ['contact', 'company', 'deal', 'ticket', 'form', 'engagement'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
    },

    // ---- contact:search / company:search / deal:search ----
    {
      displayName: 'Search Term',
      name: 'searchTerm',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. john@example.com',
      description: 'The term to search for',
      displayOptions: {
        show: {
          resource: ['contact', 'company', 'deal'],
          operation: ['search'],
        },
      },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['contact', 'company', 'deal'],
          operation: ['search'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1, maxValue: 250 },
      displayOptions: {
        show: {
          resource: ['contact', 'company', 'deal'],
          operation: ['search'],
          returnAll: [false],
        },
      },
    },

    // ============================================================================
    // COMPANY FIELDS
    // ============================================================================
    {
      displayName: 'Company Name',
      name: 'name',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Acme Corp',
      description: 'The name of the company',
      displayOptions: {
        show: {
          resource: ['company'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Company ID',
      name: 'companyId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 12345',
      description: 'The ID of the company',
      displayOptions: {
        show: {
          resource: ['company'],
          operation: ['update', 'get', 'delete'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['company'],
          operation: ['create', 'update'],
        },
      },
      options: [
        { displayName: 'Domain', name: 'domain', type: 'string', default: '', placeholder: 'e.g. acme.com' },
        { displayName: 'Industry', name: 'industry', type: 'string', default: '' },
        { displayName: 'Phone', name: 'phone', type: 'string', default: '' },
        { displayName: 'City', name: 'city', type: 'string', default: '' },
        { displayName: 'State', name: 'state', type: 'string', default: '' },
        { displayName: 'Country', name: 'country', type: 'string', default: '' },
        { displayName: 'Number of Employees', name: 'numberofemployees', type: 'number', default: 0 },
        { displayName: 'Annual Revenue', name: 'annualrevenue', type: 'number', default: 0 },
        { displayName: 'Description', name: 'description', type: 'string', default: '' },
        { displayName: 'Website', name: 'website', type: 'string', default: '' },
        { displayName: 'Lifecycle Stage', name: 'lifecyclestage', type: 'options', options: [
          { name: 'Subscriber', value: 'subscriber' },
          { name: 'Lead', value: 'lead' },
          { name: 'Marketing Qualified Lead', value: 'marketingqualifiedlead' },
          { name: 'Sales Qualified Lead', value: 'salesqualifiedlead' },
          { name: 'Opportunity', value: 'opportunity' },
          { name: 'Customer', value: 'customer' },
          { name: 'Evangelist', value: 'evangelist' },
          { name: 'Other', value: 'other' },
        ], default: 'subscriber' },
      ],
    },

    // ============================================================================
    // DEAL FIELDS
    // ============================================================================
    {
      displayName: 'Deal Name',
      name: 'dealName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Enterprise Contract Q1',
      description: 'The name of the deal',
      displayOptions: {
        show: {
          resource: ['deal'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Deal Stage',
      name: 'stage',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. appointmentscheduled',
      description: 'The deal stage. Use internal value from your pipeline settings.',
      displayOptions: {
        show: {
          resource: ['deal'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Deal ID',
      name: 'dealId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 12345',
      description: 'The ID of the deal',
      displayOptions: {
        show: {
          resource: ['deal'],
          operation: ['update', 'get', 'delete'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['deal'],
          operation: ['create', 'update'],
        },
      },
      options: [
        { displayName: 'Amount', name: 'amount', type: 'number', default: 0, description: 'The deal amount' },
        { displayName: 'Close Date', name: 'closedate', type: 'dateTime', default: '' },
        { displayName: 'Pipeline', name: 'pipeline', type: 'string', default: 'default', description: 'The pipeline ID' },
        { displayName: 'Deal Type', name: 'dealtype', type: 'options', options: [
          { name: 'New Business', value: 'newbusiness' },
          { name: 'Existing Business', value: 'existingbusiness' },
        ], default: 'newbusiness' },
        { displayName: 'Description', name: 'description', type: 'string', default: '' },
        { displayName: 'Deal Owner', name: 'hubspot_owner_id', type: 'string', default: '' },
        { displayName: 'Priority', name: 'hs_priority', type: 'options', options: [
          { name: 'Low', value: 'low' },
          { name: 'Medium', value: 'medium' },
          { name: 'High', value: 'high' },
        ], default: 'medium' },
      ],
    },

    // ============================================================================
    // TICKET FIELDS
    // ============================================================================
    {
      displayName: 'Ticket Name',
      name: 'ticketName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Customer cannot login',
      description: 'The name/subject of the ticket',
      displayOptions: {
        show: {
          resource: ['ticket'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Pipeline ID',
      name: 'pipelineId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 0',
      description: 'The ID of the ticket pipeline',
      displayOptions: {
        show: {
          resource: ['ticket'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Stage ID',
      name: 'stageId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 1',
      description: 'The ID of the ticket stage within the pipeline',
      displayOptions: {
        show: {
          resource: ['ticket'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Ticket ID',
      name: 'ticketId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 12345',
      description: 'The ID of the ticket',
      displayOptions: {
        show: {
          resource: ['ticket'],
          operation: ['update', 'get', 'delete'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['ticket'],
          operation: ['create', 'update'],
        },
      },
      options: [
        { displayName: 'Description', name: 'content', type: 'string', default: '', typeOptions: { rows: 4 } },
        { displayName: 'Priority', name: 'hs_ticket_priority', type: 'options', options: [
          { name: 'Low', value: 'LOW' },
          { name: 'Medium', value: 'MEDIUM' },
          { name: 'High', value: 'HIGH' },
        ], default: 'MEDIUM' },
        { displayName: 'Category', name: 'hs_ticket_category', type: 'string', default: '' },
        { displayName: 'Owner', name: 'hubspot_owner_id', type: 'string', default: '' },
      ],
    },

    // ============================================================================
    // FORM FIELDS
    // ============================================================================
    {
      displayName: 'Form ID',
      name: 'formId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. abc123-def456',
      description: 'The ID of the form',
      displayOptions: {
        show: {
          resource: ['form'],
          operation: ['get', 'getSubmissions'],
        },
      },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['form'],
          operation: ['getSubmissions'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1, maxValue: 250 },
      displayOptions: {
        show: {
          resource: ['form'],
          operation: ['getSubmissions'],
          returnAll: [false],
        },
      },
    },

    // ============================================================================
    // ENGAGEMENT FIELDS
    // ============================================================================
    {
      displayName: 'Engagement Type',
      name: 'engagementType',
      type: 'options',
      options: [
        { name: 'Call', value: 'CALL' },
        { name: 'Email', value: 'EMAIL' },
        { name: 'Meeting', value: 'MEETING' },
        { name: 'Note', value: 'NOTE' },
        { name: 'Task', value: 'TASK' },
      ],
      default: 'NOTE',
      description: 'The type of engagement',
      displayOptions: {
        show: {
          resource: ['engagement'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Engagement ID',
      name: 'engagementId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 12345',
      description: 'The ID of the engagement',
      displayOptions: {
        show: {
          resource: ['engagement'],
          operation: ['get', 'delete'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['engagement'],
          operation: ['create'],
        },
      },
      options: [
        { displayName: 'Body/Note', name: 'body', type: 'string', default: '', typeOptions: { rows: 4 }, description: 'The body content of the engagement' },
        { displayName: 'Subject', name: 'subject', type: 'string', default: '', description: 'Subject for emails/meetings/tasks' },
        { displayName: 'Timestamp', name: 'timestamp', type: 'dateTime', default: '', description: 'When the engagement occurred' },
        { displayName: 'Owner ID', name: 'ownerId', type: 'string', default: '' },
        { displayName: 'Contact IDs', name: 'contactIds', type: 'string', default: '', description: 'Comma-separated list of contact IDs to associate' },
        { displayName: 'Company IDs', name: 'companyIds', type: 'string', default: '', description: 'Comma-separated list of company IDs to associate' },
        { displayName: 'Deal IDs', name: 'dealIds', type: 'string', default: '', description: 'Comma-separated list of deal IDs to associate' },
      ],
    },
  ],
};

export default hubspotNode;
