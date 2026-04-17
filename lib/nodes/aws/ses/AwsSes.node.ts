// lib/nodes/aws/ses/AwsSes.node.ts
// Definición completa del nodo AWS SES para n8n
// v1.0: Enviar emails, gestionar templates y custom verification emails

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

const sesIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNzQuMzc1IDg1Ij48dXNlIHhsaW5rOmhyZWY9IiNhIiB4PSIyLjE4OCIgeT0iMi41Ii8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxnIHN0cm9rZT0ibm9uZSI+PHBhdGggZmlsbD0iIzg3NjkyOSIgZD0iTTE2LjU1OCAxMi43NSAwIDM4LjU5MWwxNi41NTggMjUuODQxIDEzLjIyNy0zLjMyNC42NTQtNDQuODY5eiIvPjxwYXRoIGZpbGw9IiNkOWE3NDEiIGQ9Im0zNS4wNDkgNTkuNzg2LTE4LjQ5MSA0LjY0NVYxMi43NWwxOC40OTEgNC42NDV6Ii8+PGcgZmlsbD0iIzg3NjkyOSI+PHBhdGggZD0iTTMyLjg0OSAyMS42MTQgMzUuMDUgODAgNzAgNjIuODY3bC0uMDEtNDMuNjE1LTguOTE0IDEuNDQ4LTI4LjIyOC45MTN6Ii8+PHBhdGggZD0ibTQ2LjE4NCAzMy4xNDkgMTAuOTA2LS42MzIgMTAuNzc4LTE5LjE2NEw0MC42MTIgMCAzMC40MzkgNC4zNjR6Ii8+PC9nPjxwYXRoIGZpbGw9IiNkOWE3NDEiIGQ9Im00MC42MTIgMCAyNy4yNTYgMTMuMzUzTDU3LjA5IDMyLjUxN3oiLz48cGF0aCBmaWxsPSIjODc2OTI5IiBkPSJNMzUuMDQ5IDUuNTM5IDU3LjA5IDQ0Ljc0MmwzLjc4OCAyMi41OTVMMzUuMDQ5IDgwbC0xMC40Ni01LjEzMVY5LjY0eiIvPjxwYXRoIGZpbGw9IiNkOWE3NDEiIGQ9Ik02OS45OTEgMTkuMjUxIDcwIDYyLjg2NyAzNS4wNSA4MFY1LjUzOWwyMi4wNDEgMzkuMjAzTDY5Ljk5IDE5LjI1MXoiLz48L2c+PC9zeW1ib2w+PC9zdmc+';

/**
 * AWS SES Node - Simple Email Service
 * Resources: Email (send, sendTemplate), Template (CRUD), Custom Verification Email (CRUD + send)
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsSesNode: INodeTypeDescription = {
  displayName: 'AWS SES',
  name: 'n8n-nodes-base.awsSes',
  icon: sesIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS SES',
  defaults: {
    name: 'AWS SES',
  },

  credentials: [
    {
      name: 'aws',
      displayName: 'AWS',
      required: true,
      displayOptions: { show: { authentication: ['iam'] } },
    },
    {
      name: 'awsAssumeRole',
      displayName: 'AWS Assume Role',
      required: true,
      displayOptions: { show: { authentication: ['assumeRole'] } },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Communication', 'Development'],
    alias: ['ses', 'email', 'mail', 'send', 'template', 'aws', 'amazon'],
  },

  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        { name: 'IAM', value: 'iam', description: 'Use AWS IAM credentials' },
        { name: 'Assume Role', value: 'assumeRole', description: 'Assume an IAM role via STS' },
      ],
      default: 'iam',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Custom Verification Email', value: 'customVerificationEmail' },
        { name: 'Email', value: 'email' },
        { name: 'Template', value: 'template' },
      ],
      default: 'email',
    },

    // ============================================================================
    // CUSTOM VERIFICATION EMAIL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['customVerificationEmail'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a custom verification email template', action: 'Create a custom verification email' },
        { name: 'Delete', value: 'delete', description: 'Delete a custom verification email template', action: 'Delete a custom verification email' },
        { name: 'Get', value: 'get', description: 'Get a custom verification email template', action: 'Get a custom verification email' },
        { name: 'Get Many', value: 'getAll', description: 'Get many custom verification email templates', action: 'Get many custom verification emails' },
        { name: 'Send', value: 'send', description: 'Send a custom verification email', action: 'Send a custom verification email' },
        { name: 'Update', value: 'update', description: 'Update a custom verification email template', action: 'Update a custom verification email' },
      ],
      default: 'create',
    },

    // ============================================================================
    // EMAIL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['email'] } },
      options: [
        { name: 'Send', value: 'send', description: 'Send an email', action: 'Send an email' },
        { name: 'Send Template', value: 'sendTemplate', description: 'Send an email based on a template', action: 'Send a templated email' },
      ],
      default: 'send',
    },

    // ============================================================================
    // TEMPLATE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['template'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a template', action: 'Create a template' },
        { name: 'Delete', value: 'delete', description: 'Delete a template', action: 'Delete a template' },
        { name: 'Get', value: 'get', description: 'Get a template', action: 'Get a template' },
        { name: 'Get Many', value: 'getAll', description: 'Get many templates', action: 'Get many templates' },
        { name: 'Update', value: 'update', description: 'Update a template', action: 'Update a template' },
      ],
      default: 'create',
    },

    // ============================================================================
    // CUSTOM VERIFICATION EMAIL FIELDS
    // ============================================================================

    // Create fields
    {
      displayName: 'From Email',
      name: 'fromEmailAddress',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. verify@example.com',
      description: 'The email address that the custom verification email is sent from',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },
    {
      displayName: 'Template Name',
      name: 'templateName',
      type: 'string',
      default: '',
      required: true,
      description: 'The name of the custom verification email template',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },
    {
      displayName: 'Template Subject',
      name: 'templateSubject',
      type: 'string',
      default: '',
      required: true,
      description: 'The subject line of the custom verification email',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },
    {
      displayName: 'Template Content',
      name: 'templateContent',
      type: 'string',
      typeOptions: { rows: 4 },
      default: '',
      description: 'The content of the custom verification email (may contain HTML, max 10 MB)',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },
    {
      displayName: 'Success Redirection URL',
      name: 'successRedirectionURL',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. https://example.com/verified',
      description: 'URL the recipient is sent to if verification succeeds',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },
    {
      displayName: 'Failure Redirection URL',
      name: 'failureRedirectionURL',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. https://example.com/failed',
      description: 'URL the recipient is sent to if verification fails',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['create'] } },
    },

    // Get/Delete/Update template name
    {
      displayName: 'Template Name',
      name: 'templateName',
      type: 'string',
      default: '',
      required: true,
      description: 'The name of the custom verification email template',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['update', 'delete', 'get'] } },
    },

    // Send fields
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. user@example.com',
      description: 'The email address to verify',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['send'] } },
    },
    {
      displayName: 'Template Name',
      name: 'templateName',
      type: 'string',
      default: '',
      required: true,
      description: 'The name of the template to use',
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['send'] } },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['send'] } },
      options: [
        {
          displayName: 'Configuration Set Name',
          name: 'configurationSetName',
          type: 'string',
          default: '',
          description: 'Name of a configuration set to use when sending the verification email',
        },
      ],
    },

    // Update fields
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['customVerificationEmail'], operation: ['update'] } },
      options: [
        { displayName: 'Failure Redirection URL', name: 'failureRedirectionURL', type: 'string', default: '' },
        { displayName: 'From Email', name: 'fromEmailAddress', type: 'string', default: '' },
        { displayName: 'Success Redirection URL', name: 'successRedirectionURL', type: 'string', default: '' },
        { displayName: 'Template Content', name: 'templateContent', type: 'string', default: '' },
        { displayName: 'Template Subject', name: 'templateSubject', type: 'string', default: '' },
      ],
    },

    // ============================================================================
    // EMAIL FIELDS
    // ============================================================================

    // Send fields
    {
      displayName: 'Is Body HTML',
      name: 'isBodyHtml',
      type: 'boolean',
      default: false,
      description: 'Whether body is HTML or simple text',
      displayOptions: { show: { resource: ['email'], operation: ['send'] } },
    },
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['email'], operation: ['send'] } },
    },
    {
      displayName: 'Body',
      name: 'body',
      type: 'string',
      typeOptions: { rows: 5 },
      default: '',
      required: true,
      description: 'The message to be sent',
      displayOptions: { show: { resource: ['email'], operation: ['send'] } },
    },
    {
      displayName: 'From Email',
      name: 'fromEmail',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. admin@example.com',
      description: 'Email address of the sender',
      displayOptions: { show: { resource: ['email'], operation: ['send'] } },
    },
    {
      displayName: 'To Addresses',
      name: 'toAddresses',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. user1@example.com, user2@example.com',
      description: 'Comma-separated email addresses of the recipients',
      displayOptions: { show: { resource: ['email'], operation: ['send'] } },
    },

    // Send Template fields
    {
      displayName: 'Template Name',
      name: 'templateName',
      type: 'string',
      default: '',
      required: true,
      description: 'The name of the template to use',
      displayOptions: { show: { resource: ['email'], operation: ['sendTemplate'] } },
    },
    {
      displayName: 'From Email',
      name: 'fromEmail',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. admin@example.com',
      displayOptions: { show: { resource: ['email'], operation: ['sendTemplate'] } },
    },
    {
      displayName: 'To Addresses',
      name: 'toAddresses',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. user1@example.com, user2@example.com',
      description: 'Comma-separated email addresses of the recipients',
      displayOptions: { show: { resource: ['email'], operation: ['sendTemplate'] } },
    },
    {
      displayName: 'Template Data',
      name: 'templateDataUi',
      type: 'fixedCollection',
      placeholder: 'Add Data',
      typeOptions: { multipleValues: true },
      default: {},
      displayOptions: { show: { resource: ['email'], operation: ['sendTemplate'] } },
      options: [
        {
          displayName: 'Data',
          name: 'templateDataValues',
          values: [
            { displayName: 'Key', name: 'key', type: 'string', default: '' },
            { displayName: 'Value', name: 'value', type: 'string', default: '' },
          ],
        },
      ],
    },

    // Additional Fields for email send/sendTemplate
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['email'], operation: ['send', 'sendTemplate'] } },
      options: [
        { displayName: 'BCC Addresses', name: 'bccAddresses', type: 'string', default: '', description: 'Comma-separated BCC email addresses' },
        { displayName: 'CC Addresses', name: 'ccAddresses', type: 'string', default: '', description: 'Comma-separated CC email addresses' },
        { displayName: 'Configuration Set Name', name: 'configurationSetName', type: 'string', default: '' },
        { displayName: 'Reply To Addresses', name: 'replyToAddresses', type: 'string', default: '', description: 'Comma-separated reply-to email addresses' },
        { displayName: 'Return Path', name: 'returnPath', type: 'string', default: '', description: 'Email address that bounces and complaints will be forwarded to' },
        { displayName: 'Return Path ARN', name: 'returnPathArn', type: 'string', default: '', description: 'Used only for sending authorization' },
        { displayName: 'Source ARN', name: 'sourceArn', type: 'string', default: '', description: 'Used only for sending authorization' },
      ],
    },

    // ============================================================================
    // TEMPLATE FIELDS
    // ============================================================================
    {
      displayName: 'Template Name',
      name: 'templateName',
      type: 'string',
      default: '',
      required: true,
      description: 'The name of the template',
      displayOptions: { show: { resource: ['template'], operation: ['create', 'update', 'get', 'delete'] } },
    },
    {
      displayName: 'Subject Part',
      name: 'subjectPart',
      type: 'string',
      default: '',
      description: 'The subject line of the email',
      displayOptions: { show: { resource: ['template'], operation: ['create'] } },
    },
    {
      displayName: 'HTML Part',
      name: 'htmlPart',
      type: 'string',
      typeOptions: { rows: 5 },
      default: '',
      description: 'The HTML body of the email',
      displayOptions: { show: { resource: ['template'], operation: ['create'] } },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['template'], operation: ['create'] } },
      options: [
        { displayName: 'Text Part', name: 'textPart', type: 'string', default: '', description: 'Plain text body for non-HTML clients' },
      ],
    },
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['template'], operation: ['update'] } },
      options: [
        { displayName: 'Text Part', name: 'textPart', type: 'string', default: '' },
        { displayName: 'Subject Part', name: 'subjectPart', type: 'string', default: '' },
        { displayName: 'HTML Part', name: 'htmlPart', type: 'string', default: '' },
      ],
    },

    // ============================================================================
    // GET MANY SHARED
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: { show: { operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 20,
      description: 'Max number of results to return',
      typeOptions: { minValue: 1 },
      displayOptions: { show: { operation: ['getAll'], returnAll: [false] } },
    },
  ],
};

export default awsSesNode;
