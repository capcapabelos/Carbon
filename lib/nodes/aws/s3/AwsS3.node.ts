// lib/nodes/aws/s3/AwsS3.node.ts
// Definición completa del nodo AWS S3 para n8n
// v2.0: Gestionar buckets y objetos en S3

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import s3Icon from './s3.svg';

/**
 * AWS S3 Node - Simple Storage Service
 * Resources: Bucket (create, delete, getAll, search), File (copy, delete, download, getAll, upload)
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsS3Node: INodeTypeDescription = {
  displayName: 'AWS S3',
  name: 'n8n-nodes-base.awsS3',
  icon: s3Icon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1, 2],
  defaultVersion: 2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS S3',
  defaults: {
    name: 'AWS S3',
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
    {
      name: 's3',
      displayName: 'S3 Compatible',
      required: true,
      displayOptions: { show: { authentication: ['s3'] } },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Data & Storage'],
    alias: ['s3', 'storage', 'bucket', 'file', 'object', 'upload', 'download', 'aws', 'amazon'],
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
        { name: 'S3 Compatible', value: 's3', description: 'Use S3-compatible credentials (MinIO, DigitalOcean Spaces, etc.)' },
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
        { name: 'Bucket', value: 'bucket', description: 'Manage S3 buckets' },
        { name: 'File', value: 'file', description: 'Manage files/objects in S3' },
        { name: 'Folder', value: 'folder', description: 'Manage folders in S3' },
      ],
      default: 'file',
    },

    // ============================================================================
    // BUCKET OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['bucket'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a bucket', action: 'Create a bucket' },
        { name: 'Delete', value: 'delete', description: 'Delete a bucket', action: 'Delete a bucket' },
        { name: 'Get Many', value: 'getAll', description: 'Get all buckets', action: 'Get all buckets' },
        { name: 'Search', value: 'search', description: 'Search buckets', action: 'Search buckets' },
      ],
      default: 'getAll',
    },

    // ============================================================================
    // FILE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['file'] } },
      options: [
        { name: 'Copy', value: 'copy', description: 'Copy a file', action: 'Copy a file' },
        { name: 'Delete', value: 'delete', description: 'Delete a file', action: 'Delete a file' },
        { name: 'Download', value: 'download', description: 'Download a file', action: 'Download a file' },
        { name: 'Get Many', value: 'getAll', description: 'Get many files', action: 'Get many files' },
        { name: 'Upload', value: 'upload', description: 'Upload a file', action: 'Upload a file' },
      ],
      default: 'upload',
    },

    // ============================================================================
    // FOLDER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['folder'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a folder', action: 'Create a folder' },
        { name: 'Delete', value: 'delete', description: 'Delete a folder', action: 'Delete a folder' },
        { name: 'Get Many', value: 'getAll', description: 'Get many folders', action: 'Get many folders' },
      ],
      default: 'getAll',
    },

    // ============================================================================
    // BUCKET FIELDS
    // ============================================================================
    {
      displayName: 'Bucket Name',
      name: 'bucketName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-bucket',
      description: 'The name of the S3 bucket',
      displayOptions: {
        show: { resource: ['bucket'], operation: ['create', 'delete'] },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: { resource: ['bucket'], operation: ['create'] },
      },
      options: [
        {
          displayName: 'ACL',
          name: 'acl',
          type: 'options',
          options: [
            { name: 'Authenticated Read', value: 'authenticatedRead' },
            { name: 'Private', value: 'private' },
            { name: 'Public Read', value: 'publicRead' },
            { name: 'Public Read Write', value: 'publicReadWrite' },
          ],
          default: 'private',
          description: 'The canned ACL to apply to the bucket',
        },
        {
          displayName: 'Bucket Object Lock',
          name: 'bucketObjectLockEnabled',
          type: 'boolean',
          default: false,
          description: 'Whether to enable object lock on the bucket',
        },
        {
          displayName: 'Grant Full Control',
          name: 'grantFullControl',
          type: 'string',
          default: '',
          description: 'Allows grantee the read, write, read ACP, and write ACP permissions on the bucket',
        },
        {
          displayName: 'Grant Read',
          name: 'grantRead',
          type: 'string',
          default: '',
          description: 'Allows grantee to list the objects in the bucket',
        },
        {
          displayName: 'Grant Read ACP',
          name: 'grantReadAcp',
          type: 'string',
          default: '',
          description: 'Allows grantee to read the bucket ACL',
        },
        {
          displayName: 'Grant Write',
          name: 'grantWrite',
          type: 'string',
          default: '',
          description: 'Allows grantee to create, overwrite, and delete any object in the bucket',
        },
        {
          displayName: 'Grant Write ACP',
          name: 'grantWriteAcp',
          type: 'string',
          default: '',
          description: 'Allows grantee to write the ACL for the applicable bucket',
        },
        {
          displayName: 'Region',
          name: 'region',
          type: 'string',
          default: '',
          placeholder: 'e.g. us-east-1',
          description: 'The region to create the bucket in (overrides credential region)',
        },
      ],
    },

    // ============================================================================
    // FILE FIELDS
    // ============================================================================

    // Bucket Name for file operations
    {
      displayName: 'Bucket Name',
      name: 'bucketName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-bucket',
      description: 'The name of the S3 bucket',
      displayOptions: {
        show: { resource: ['file'] },
      },
    },

    // File Key (for copy, delete, download)
    {
      displayName: 'File Key',
      name: 'fileKey',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. folder/my-file.pdf',
      description: 'The key (path) of the file in the bucket',
      displayOptions: {
        show: { resource: ['file'], operation: ['copy', 'delete', 'download'] },
      },
    },

    // Destination Key (for copy)
    {
      displayName: 'Destination Key',
      name: 'destinationKey',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. backup/my-file.pdf',
      description: 'The destination key for the copied file',
      displayOptions: {
        show: { resource: ['file'], operation: ['copy'] },
      },
    },

    // Destination Bucket (for copy)
    {
      displayName: 'Destination Bucket',
      name: 'destinationBucket',
      type: 'string',
      default: '',
      placeholder: 'e.g. my-other-bucket (leave empty for same bucket)',
      description: 'The destination bucket. Leave empty to copy within the same bucket.',
      displayOptions: {
        show: { resource: ['file'], operation: ['copy'] },
      },
    },

    // Binary Property Name (for download)
    {
      displayName: 'Output Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      description: 'The name of the binary property to write the downloaded file to',
      displayOptions: {
        show: { resource: ['file'], operation: ['download'] },
      },
    },

    // Upload: Binary or Text
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: true,
      description: 'Whether to upload binary data or text content',
      displayOptions: {
        show: { resource: ['file'], operation: ['upload'] },
      },
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      description: 'The name of the binary property containing the file to upload',
      displayOptions: {
        show: { resource: ['file'], operation: ['upload'], binaryData: [true] },
      },
    },
    {
      displayName: 'File Key',
      name: 'fileKey',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. uploads/my-file.pdf',
      description: 'The key (path) to store the file under',
      displayOptions: {
        show: { resource: ['file'], operation: ['upload'] },
      },
    },
    {
      displayName: 'File Content',
      name: 'fileContent',
      type: 'string',
      typeOptions: { rows: 4 },
      default: '',
      description: 'The text content to upload',
      displayOptions: {
        show: { resource: ['file'], operation: ['upload'], binaryData: [false] },
      },
    },

    // Upload Additional Fields
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: { resource: ['file'], operation: ['upload'] },
      },
      options: [
        {
          displayName: 'ACL',
          name: 'acl',
          type: 'options',
          options: [
            { name: 'Authenticated Read', value: 'authenticatedRead' },
            { name: 'AWS Exec Read', value: 'awsExecRead' },
            { name: 'Bucket Owner Full Control', value: 'bucketOwnerFullControl' },
            { name: 'Bucket Owner Read', value: 'bucketOwnerRead' },
            { name: 'Private', value: 'private' },
            { name: 'Public Read', value: 'publicRead' },
            { name: 'Public Read Write', value: 'publicReadWrite' },
          ],
          default: 'private',
        },
        {
          displayName: 'Content Type',
          name: 'contentType',
          type: 'string',
          default: '',
          placeholder: 'e.g. application/pdf',
          description: 'The MIME type of the file',
        },
        {
          displayName: 'Server Side Encryption',
          name: 'serverSideEncryption',
          type: 'options',
          options: [
            { name: 'None', value: '' },
            { name: 'AES-256', value: 'AES256' },
            { name: 'AWS KMS', value: 'aws:kms' },
          ],
          default: '',
        },
        {
          displayName: 'Storage Class',
          name: 'storageClass',
          type: 'options',
          options: [
            { name: 'Deep Archive', value: 'DEEP_ARCHIVE' },
            { name: 'Glacier', value: 'GLACIER' },
            { name: 'Intelligent Tiering', value: 'INTELLIGENT_TIERING' },
            { name: 'One Zone IA', value: 'ONEZONE_IA' },
            { name: 'Standard', value: 'STANDARD' },
            { name: 'Standard IA', value: 'STANDARD_IA' },
            { name: 'Reduced Redundancy', value: 'REDUCED_REDUNDANCY' },
          ],
          default: 'STANDARD',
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
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
      ],
    },

    // ============================================================================
    // FOLDER FIELDS
    // ============================================================================
    {
      displayName: 'Bucket Name',
      name: 'bucketName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-bucket',
      description: 'The name of the S3 bucket',
      displayOptions: {
        show: { resource: ['folder'] },
      },
    },
    {
      displayName: 'Folder Key',
      name: 'folderKey',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-folder/',
      description: 'The folder path (must end with /)',
      displayOptions: {
        show: { resource: ['folder'], operation: ['create', 'delete'] },
      },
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
      displayOptions: {
        show: { operation: ['getAll'] },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: { minValue: 1, maxValue: 1000 },
      displayOptions: {
        show: { operation: ['getAll'], returnAll: [false] },
      },
    },

    // Prefix filter for file/folder getAll
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: { resource: ['file', 'folder'], operation: ['getAll'] },
      },
      options: [
        {
          displayName: 'Prefix',
          name: 'prefix',
          type: 'string',
          default: '',
          placeholder: 'e.g. uploads/',
          description: 'Limits the response to keys that begin with the specified prefix',
        },
        {
          displayName: 'Fetch Owner',
          name: 'fetchOwner',
          type: 'boolean',
          default: false,
          description: 'Whether to include the owner information in the results',
        },
      ],
    },
  ],
};

export default awsS3Node;