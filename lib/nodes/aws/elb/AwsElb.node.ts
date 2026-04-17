// lib/nodes/aws/elb/AwsElb.node.ts
// Definición completa del nodo AWS ELB para n8n
// v1.0: Gestionar Load Balancers y Listener Certificates

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

const elbIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNzQuMzc1IDg1Ij48c3R5bGU+LkJ7ZmlsbDojZjU4NTM2fS5De2ZpbGw6IzlkNTAyNX08L3N0eWxlPjx1c2UgeGxpbms6aHJlZj0iI0EiIHg9IjIuMTg4IiB5PSIyLjUiLz48c3ltYm9sIGlkPSJBIiBvdmVyZmxvdz0idmlzaWJsZSI+PGcgc3Ryb2tlPSJub25lIj48cGF0aCBkPSJNMy41MTEgMTQuODk4IDAgMTYuNTZ2NDYuODhsMy41MTEgMS42NjJMMTcuNDIzIDQweiIgY2xhc3M9IkMiLz48cGF0aCBkPSJtMTEuNjk0IDYzLjI4NS04LjE4MyAxLjgxN1YxNC44OThsOC4xODMgMS43Njl6IiBjbGFzcz0iQiIvPjxwYXRoIGQ9Im03LjM4MiAxMy4wNjEgNC4zMTItMi4wMzFMMjEuODk5IDQwIDExLjY5NCA2OC45N2wtNC4zMTItMi4wMzF6IiBjbGFzcz0iQyIvPjxwYXRoIGQ9Ik0yMS44OTkgNjYuMjM5IDExLjY5NCA2OC45N1YxMS4wM2wxMC4yMDUgMi43NDF6IiBjbGFzcz0iQiIvPjxwYXRoIGQ9Im0xNi40OTkgOC43NDcgNS40LTIuNTU2TDU1LjYxNiA0MCAyMS44OTkgNzMuOGwtNS40LTIuNTQ2eiIgY2xhc3M9IkMiLz48cGF0aCBkPSJNNTguMzU3IDYxLjAzMSAyMS44OTkgNzMuOFY2LjE5MWwzNi40NTggMTIuNjE0eiIgY2xhc3M9IkIiLz48cGF0aCBmaWxsPSIjNmIzYTE5IiBkPSJtNTMuNjM0IDMzLjY5My02LjgwNy40MTgtMTguODE5LTEuNTA2TDM0Ljk5IDBsMTguNjQ1IDMzLjY5M3oiLz48cGF0aCBkPSJNMzQuOTkgMzEuOTM0VjBsLTYuOTgyIDMuMzA0djI5LjN6IiBjbGFzcz0iQyIvPjxwYXRoIGQ9Ik01My42MzUgMzMuNjkzVjguODI0TDM0Ljk5IDB2MzEuOTM0eiIgY2xhc3M9IkIiLz48cGF0aCBmaWxsPSIjZmJiZjkzIiBkPSJtNTMuNjM0IDQ2LjA5NC02LjQ0OC0uMzg5LTE5LjE3OSAxLjUzNkwzNC45OSA4MGwxOC42NDUtMzMuOTA3eiIvPjxwYXRoIGQ9Ik0yOC4wMDggNDcuMjR2MjkuNDY1TDM0Ljk5IDgwVjQ3Ljg0MnoiIGNsYXNzPSJDIi8+PHBhdGggZD0iTTM0Ljk5IDQ3Ljg0MlY4MGwxOC42NDUtOC44MjRWNDYuMDkzeiIgY2xhc3M9IkIiLz48cGF0aCBmaWxsPSIjZmJiZjkzIiBkPSJtNzAgNDQuNTU4LTQuMDA0LS4xNTYtMTAuMzguODY1IDQuMzk0IDIyLjg5NnoiLz48cGF0aCBkPSJNNjAuMDEgNDUuNDkxdjIyLjY3Mkw3MCA2My40MzFWNDQuNTU4eiIgY2xhc3M9IkIiLz48cGF0aCBmaWxsPSIjNmIzYTE5IiBkPSJtNzAgMzUuMjQ4LTQuMDA0LjE1NS0xMC4zOC0uODc1IDQuMzk0LTIyLjY5MnoiLz48cGF0aCBkPSJNNzAgMzUuMjQ4VjE2LjU3bC05Ljk5LTQuNzMzdjIyLjQ1OXoiIGNsYXNzPSJCIi8+PHBhdGggZD0ibTU1LjYxNiA2Ny4wNjUgNC4zOTQgMS4wOThWNDUuNDkxbC00LjM5NC0uMjI0em0wLTU0LjEzIDQuMzk0LTEuMDk4djIyLjQ1OWwtNC4zOTQuMjMzeiIgY2xhc3M9IkMiLz48L2c+PC9zeW1ib2w+PC9zdmc+';

/**
 * AWS ELB Node - Elastic Load Balancing
 * Resources: Load Balancer (create, delete, get, getMany), Listener Certificate (add, getMany, remove)
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsElbNode: INodeTypeDescription = {
  displayName: 'AWS ELB',
  name: 'n8n-nodes-base.awsElb',
  icon: elbIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS ELB API',
  defaults: {
    name: 'AWS ELB',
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
    categories: ['Development'],
    alias: ['elb', 'load balancer', 'alb', 'nlb', 'aws', 'amazon', 'elastic'],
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
        {
          name: 'Listener Certificate',
          value: 'listenerCertificate',
          description: 'Manage SSL certificates on listeners',
        },
        {
          name: 'Load Balancer',
          value: 'loadBalancer',
          description: 'Manage load balancers',
        },
      ],
      default: 'loadBalancer',
    },

    // ============================================================================
    // LOAD BALANCER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['loadBalancer'] },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a load balancer',
          action: 'Create a load balancer',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a load balancer',
          action: 'Delete a load balancer',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a load balancer',
          action: 'Get a load balancer',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many load balancers',
          action: 'Get many load balancers',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // LISTENER CERTIFICATE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['listenerCertificate'] },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add an SSL certificate to a HTTPS/TLS listener',
          action: 'Add a listener certificate',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many listener certificates',
          action: 'Get many listener certificates',
        },
        {
          name: 'Remove',
          value: 'remove',
          description: 'Remove an SSL certificate from a HTTPS/TLS listener',
          action: 'Remove a listener certificate',
        },
      ],
      default: 'add',
    },

    // ============================================================================
    // LOAD BALANCER: CREATE FIELDS
    // ============================================================================
    {
      displayName: 'IP Address Type',
      name: 'ipAddressType',
      type: 'options',
      required: true,
      options: [
        { name: 'IPv4', value: 'ipv4' },
        { name: 'Dualstack', value: 'dualstack' },
      ],
      default: 'ipv4',
      description: 'The type of IP addresses used by the subnets for your load balancer',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
    },
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. my-load-balancer',
      description: 'The name of the load balancer (max 32 characters, unique per region per account)',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
    },
    {
      displayName: 'Schema',
      name: 'schema',
      type: 'options',
      required: true,
      options: [
        { name: 'Internal', value: 'internal' },
        { name: 'Internet Facing', value: 'internet-facing' },
      ],
      default: 'internet-facing',
      description: 'Whether the load balancer is internal or internet-facing',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
    },
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      required: true,
      options: [
        { name: 'Application', value: 'application' },
        { name: 'Network', value: 'network' },
      ],
      default: 'application',
      description: 'The type of load balancer',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
    },
    {
      displayName: 'Subnet IDs',
      name: 'subnets',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. subnet-abc123,subnet-def456',
      description: 'Comma-separated list of subnet IDs for the load balancer',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
    },
    // Create Additional Fields
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['create'] },
      },
      options: [
        {
          displayName: 'Security Group IDs',
          name: 'securityGroups',
          type: 'string',
          default: '',
          placeholder: 'e.g. sg-abc123,sg-def456',
          description: 'Comma-separated list of security group IDs',
        },
        {
          displayName: 'Tags',
          name: 'tagsUi',
          type: 'fixedCollection',
          placeholder: 'Add Tag',
          default: {},
          typeOptions: { multipleValues: true },
          options: [
            {
              name: 'tagValues',
              displayName: 'Tag',
              values: [
                {
                  displayName: 'Key',
                  name: 'key',
                  type: 'string',
                  default: '',
                },
                {
                  displayName: 'Value',
                  name: 'value',
                  type: 'string',
                  default: '',
                },
              ],
            },
          ],
        },
      ],
    },

    // ============================================================================
    // LOAD BALANCER: GET / DELETE FIELDS
    // ============================================================================
    {
      displayName: 'Load Balancer ARN',
      name: 'loadBalancerId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/my-lb/abc123',
      description: 'The ARN of the load balancer',
      displayOptions: {
        show: {
          resource: ['loadBalancer'],
          operation: ['get', 'delete'],
        },
      },
    },

    // ============================================================================
    // LOAD BALANCER: GET MANY FIELDS
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['getMany'] },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 100,
      description: 'Max number of results to return',
      typeOptions: { minValue: 1, maxValue: 400 },
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['getMany'], returnAll: [false] },
      },
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: { resource: ['loadBalancer'], operation: ['getMany'], returnAll: [true] },
      },
      options: [
        {
          displayName: 'Names',
          name: 'names',
          type: 'string',
          default: '',
          placeholder: 'e.g. my-lb-1,my-lb-2',
          description: 'Comma-separated list of load balancer names to filter by',
        },
      ],
    },

    // ============================================================================
    // LISTENER CERTIFICATE: COMMON FIELDS
    // ============================================================================

    // Load Balancer ARN (for all listener cert operations)
    {
      displayName: 'Load Balancer ARN',
      name: 'loadBalancerId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. arn:aws:elasticloadbalancing:...:loadbalancer/app/my-lb/abc123',
      description: 'The ARN of the load balancer',
      displayOptions: {
        show: { resource: ['listenerCertificate'] },
      },
    },

    // Listener ARN (for all listener cert operations)
    {
      displayName: 'Listener ARN',
      name: 'listenerId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. arn:aws:elasticloadbalancing:...:listener/app/my-lb/abc123/def456',
      description: 'The ARN of the listener',
      displayOptions: {
        show: { resource: ['listenerCertificate'] },
      },
    },

    // Certificate ARN (for add and remove)
    {
      displayName: 'Certificate ARN',
      name: 'certificateId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. arn:aws:acm:us-east-1:123456789012:certificate/abc123',
      description: 'The ARN of the SSL certificate',
      displayOptions: {
        show: {
          resource: ['listenerCertificate'],
          operation: ['add', 'remove'],
        },
      },
    },

    // ============================================================================
    // LISTENER CERTIFICATE: GET MANY FIELDS
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: { resource: ['listenerCertificate'], operation: ['getMany'] },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 100,
      description: 'Max number of results to return',
      typeOptions: { minValue: 1, maxValue: 400 },
      displayOptions: {
        show: { resource: ['listenerCertificate'], operation: ['getMany'], returnAll: [false] },
      },
    },
  ],
};

export default awsElbNode;
