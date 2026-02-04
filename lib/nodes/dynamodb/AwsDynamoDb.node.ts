// lib/nodes/dynamodb/AwsDynamoDb.node.ts

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const awsDynamoDbNode: INodeTypeDescription = {
  displayName: 'AWS DynamoDB',
  name: 'n8n-nodes-base.awsDynamoDb',
  icon: 'file:dynamodb.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume the AWS DynamoDB API',
  defaults: {
    name: 'AWS DynamoDB',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'aws',
      required: true,
      displayOptions: {
        show: {
          authentication: ['iam'],
        },
      },
    },
    {
      name: 'awsAssumeRole',
      required: true,
      displayOptions: {
        show: {
          authentication: ['assumeRole'],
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
          name: 'IAM',
          value: 'iam',
          description: 'Use IAM credentials (Access Key ID and Secret)',
        },
        {
          name: 'Assume Role',
          value: 'assumeRole',
          description: 'Assume a role using STS',
        },
      ],
      default: 'iam',
      description: 'The method to authenticate with AWS',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Item',
          value: 'item',
        },
      ],
      default: 'item',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['item'],
        },
      },
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an item from a table',
          action: 'Delete an item',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an item from a table',
          action: 'Get an item',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many items from a table',
          action: 'Get many items',
        },
        {
          name: 'Upsert',
          value: 'upsert',
          description: 'Create or update an item (upsert)',
          action: 'Upsert an item',
        },
      ],
      default: 'get',
    },
    // ========== Upsert Fields ==========
    {
      displayName: 'Table Name',
      name: 'tableName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['upsert'],
        },
      },
      default: '',
      required: true,
      description: 'The name of the table to insert/update data in',
    },
    {
      displayName: 'Data to Send',
      name: 'dataToSend',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['upsert'],
        },
      },
      options: [
        {
          name: 'Auto-Map Input Data',
          value: 'autoMapInputData',
          description: 'Use input data keys as attribute names',
        },
        {
          name: 'Define Below',
          value: 'defineBelow',
          description: 'Define the data manually',
        },
      ],
      default: 'autoMapInputData',
    },
    {
      displayName: 'Inputs to Ignore',
      name: 'inputsToIgnore',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['upsert'],
          dataToSend: ['autoMapInputData'],
        },
      },
      default: '',
      placeholder: 'id, createdAt',
      description: 'Comma-separated list of input properties to ignore when auto-mapping',
    },
    {
      displayName: 'Fields',
      name: 'fieldsUi',
      type: 'fixedCollection',
      placeholder: 'Add Field',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['upsert'],
          dataToSend: ['defineBelow'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Field Values',
          name: 'fieldValues',
          values: [
            {
              displayName: 'Field ID',
              name: 'fieldId',
              type: 'string',
              default: '',
              description: 'The attribute name',
            },
            {
              displayName: 'Field Value',
              name: 'fieldValue',
              type: 'string',
              default: '',
              description: 'The attribute value',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['upsert'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Condition Expression',
          name: 'conditionExpression',
          type: 'string',
          default: '',
          placeholder: 'attribute_not_exists(id)',
          description: 'A condition that must be satisfied for a conditional put operation to succeed',
        },
      ],
    },
    // ========== Get Fields ==========
    {
      displayName: 'Table Name',
      name: 'tableName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['get'],
        },
      },
      default: '',
      required: true,
      description: 'The name of the table containing the item',
    },
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['get'],
        },
      },
      default: true,
      description: 'Whether to simplify the response (remove DynamoDB type descriptors)',
    },
    {
      displayName: 'Select',
      name: 'select',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['get'],
        },
      },
      options: [
        { name: 'All Attributes', value: 'ALL_ATTRIBUTES' },
        { name: 'All Projected Attributes', value: 'ALL_PROJECTED_ATTRIBUTES' },
        { name: 'Specific Attributes', value: 'SPECIFIC_ATTRIBUTES' },
      ],
      default: 'ALL_ATTRIBUTES',
    },
    {
      displayName: 'Keys',
      name: 'keysUi',
      type: 'fixedCollection',
      placeholder: 'Add Key',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['get'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Key Values',
          name: 'keyValues',
          values: [
            {
              displayName: 'Key',
              name: 'key',
              type: 'string',
              default: '',
              description: 'The attribute name for the key',
            },
            {
              displayName: 'Type',
              name: 'type',
              type: 'options',
              options: [
                { name: 'String', value: 'S' },
                { name: 'Number', value: 'N' },
                { name: 'Binary', value: 'B' },
              ],
              default: 'S',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'The value for the key',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['get'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Read Type',
          name: 'readType',
          type: 'options',
          options: [
            { name: 'Eventually Consistent Read', value: 'eventuallyConsistentRead' },
            { name: 'Strongly Consistent Read', value: 'stronglyConsistentRead' },
          ],
          default: 'eventuallyConsistentRead',
          description: 'The type of read to perform',
        },
        {
          displayName: 'Projection Expression',
          name: 'projectionExpression',
          type: 'string',
          default: '',
          placeholder: 'id, name, #status',
          description: 'A string that identifies the attributes to retrieve',
        },
      ],
    },
    // ========== Get All Fields ==========
    {
      displayName: 'Table Name',
      name: 'tableName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      default: '',
      required: true,
      description: 'The name of the table to scan/query',
    },
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      default: true,
      description: 'Whether to simplify the response (remove DynamoDB type descriptors)',
    },
    {
      displayName: 'Scan',
      name: 'scan',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      default: true,
      description: 'Whether to use Scan instead of Query (Scan reads every item in the table)',
    },
    {
      displayName: 'Key Condition Expression',
      name: 'keyConditionExpression',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
          scan: [false],
        },
      },
      default: '',
      required: true,
      placeholder: 'id = :id AND createdAt > :date',
      description: 'The condition that specifies the key values for items to be retrieved (required for Query)',
    },
    {
      displayName: 'Filter Expression',
      name: 'filterExpression',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
          scan: [true],
        },
      },
      default: '',
      placeholder: 'status = :status',
      description: 'A string that contains conditions for a scan operation',
    },
    {
      displayName: 'Select',
      name: 'select',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      options: [
        { name: 'All Attributes', value: 'ALL_ATTRIBUTES' },
        { name: 'All Projected Attributes', value: 'ALL_PROJECTED_ATTRIBUTES' },
        { name: 'Count', value: 'COUNT' },
        { name: 'Specific Attributes', value: 'SPECIFIC_ATTRIBUTES' },
      ],
      default: 'ALL_ATTRIBUTES',
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['item'],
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
          resource: ['item'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Expression Attribute Values',
      name: 'eavUi',
      type: 'fixedCollection',
      placeholder: 'Add Attribute Value',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Attribute Values',
          name: 'eavValues',
          values: [
            {
              displayName: 'Key',
              name: 'key',
              type: 'string',
              default: '',
              placeholder: ':status',
            },
            {
              displayName: 'Type',
              name: 'type',
              type: 'options',
              options: [
                { name: 'String', value: 'S' },
                { name: 'Number', value: 'N' },
                { name: 'Boolean', value: 'BOOL' },
              ],
              default: 'S',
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
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['getAll'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Index Name',
          name: 'indexName',
          type: 'string',
          default: '',
          description: 'The name of a secondary index to scan',
        },
        {
          displayName: 'Projection Expression',
          name: 'projectionExpression',
          type: 'string',
          default: '',
          placeholder: 'id, name, #status',
          description: 'A string that identifies the attributes to retrieve',
        },
      ],
    },
    // ========== Delete Fields ==========
    {
      displayName: 'Table Name',
      name: 'tableName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: 'The name of the table containing the item to delete',
    },
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['delete'],
        },
      },
      default: true,
      description: 'Whether to simplify the response',
    },
    {
      displayName: 'Return Values',
      name: 'returnValues',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['delete'],
        },
      },
      options: [
        { name: 'None', value: 'NONE' },
        { name: 'All Old', value: 'ALL_OLD' },
      ],
      default: 'NONE',
      description: 'What to return after delete',
    },
    {
      displayName: 'Keys',
      name: 'keysUi',
      type: 'fixedCollection',
      placeholder: 'Add Key',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['delete'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Key Values',
          name: 'keyValues',
          values: [
            {
              displayName: 'Key',
              name: 'key',
              type: 'string',
              default: '',
              description: 'The attribute name for the key',
            },
            {
              displayName: 'Type',
              name: 'type',
              type: 'options',
              options: [
                { name: 'String', value: 'S' },
                { name: 'Number', value: 'N' },
                { name: 'Binary', value: 'B' },
              ],
              default: 'S',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'The value for the key',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      displayOptions: {
        show: {
          resource: ['item'],
          operation: ['delete'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Condition Expression',
          name: 'conditionExpression',
          type: 'string',
          default: '',
          placeholder: 'attribute_exists(id)',
          description: 'A condition that must be satisfied for a conditional delete to succeed',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.awsdynamodb/' },
      ],
    },
  },
};

export default awsDynamoDbNode;