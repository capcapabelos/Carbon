// lib/nodes/aws/elb/AwsElb.node.ts
// Definición completa del nodo AWS ELB para n8n
// v1.0: Gestionar Load Balancers y Listener Certificates

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import elbIcon from './elb.svg';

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