// lib/nodes/aws/rekognition/AwsRekognition.node.ts
// Definición completa del nodo AWS Rekognition para n8n
// v1.0: Análisis de imágenes - faces, labels, text, moderation, celebrities

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import rekognitionIcon from './rekognition.svg';

/**
 * AWS Rekognition Node - Análisis de imágenes con AI
 * Resource: Image → Operation: Analyze
 * Types: Detect Faces, Detect Labels, Detect Moderation Labels, Detect Text, Recognize Celebrity
 * Input: Binary data o S3 (bucket + name)
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsRekognitionNode: INodeTypeDescription = {
  displayName: 'AWS Rekognition',
  name: 'n8n-nodes-base.awsRekognition',
  icon: rekognitionIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS Rekognition',
  defaults: {
    name: 'AWS Rekognition',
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
    alias: ['rekognition', 'image', 'face', 'label', 'text', 'celebrity', 'moderation', 'aws', 'amazon', 'ai', 'vision'],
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
          name: 'Image',
          value: 'image',
          description: 'Analyze images',
        },
      ],
      default: 'image',
    },

    // ---------- Operation ----------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Analyze',
          value: 'analyze',
          description: 'Analyze an image',
          action: 'Analyze an image',
        },
      ],
      default: 'analyze',
    },

    // ---------- Analysis Type ----------
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      options: [
        { name: 'Detect Faces', value: 'detectFaces' },
        { name: 'Detect Labels', value: 'detectLabels' },
        { name: 'Detect Moderation Labels', value: 'detectModerationLabels' },
        { name: 'Detect Text', value: 'detectText' },
        { name: 'Recognize Celebrity', value: 'recognizeCelebrity' },
      ],
      default: 'detectFaces',
      description: 'The type of analysis to perform on the image',
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'] },
      },
    },

    // ---------- Image Source ----------
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      required: true,
      description: 'Whether the image to analyze should be taken from a binary field',
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'] },
      },
    },

    // Binary input field name
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      hint: 'The name of the input binary field containing the image',
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'], binaryData: [true] },
      },
    },

    // S3 Bucket
    {
      displayName: 'Bucket',
      name: 'bucket',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-images-bucket',
      description: 'Name of the S3 bucket containing the image',
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'], binaryData: [false] },
      },
    },

    // S3 Object Name
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. photos/image.jpg',
      description: 'S3 object key name of the image',
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'], binaryData: [false] },
      },
    },

    // ---------- Additional Fields ----------
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: { operation: ['analyze'], resource: ['image'] },
      },
      options: [
        // Regions of Interest (detectText only)
        {
          displayName: 'Regions of Interest',
          name: 'regionsOfInterestUi',
          type: 'fixedCollection',
          default: {},
          placeholder: 'Add Region of Interest',
          typeOptions: { multipleValues: true },
          displayOptions: {
            show: { '/type': ['detectText'] },
          },
          options: [
            {
              name: 'regionsOfInterestValues',
              displayName: 'Region of Interest',
              values: [
                {
                  displayName: 'Height',
                  name: 'height',
                  type: 'number',
                  default: 0,
                  description: 'Height of the bounding box as a ratio of the overall image height',
                },
                {
                  displayName: 'Left',
                  name: 'left',
                  type: 'number',
                  default: 0,
                  description: 'Left coordinate of the bounding box as a ratio of overall image width',
                },
                {
                  displayName: 'Top',
                  name: 'top',
                  type: 'number',
                  default: 0,
                  description: 'Top coordinate of the bounding box as a ratio of overall image height',
                },
                {
                  displayName: 'Width',
                  name: 'width',
                  type: 'number',
                  default: 0,
                  description: 'Width of the bounding box as a ratio of the overall image width',
                },
              ],
            },
          ],
        },

        // Version (S3 only)
        {
          displayName: 'Version',
          name: 'version',
          type: 'string',
          default: '',
          description: 'If the bucket is versioning enabled, you can specify the object version',
          displayOptions: {
            show: { '/binaryData': [false] },
          },
        },

        // Word Filter (detectText only)
        {
          displayName: 'Word Filter',
          name: 'wordFilterUi',
          type: 'collection',
          default: {},
          placeholder: 'Add Word Filter',
          displayOptions: {
            show: { '/type': ['detectText'] },
          },
          options: [
            {
              displayName: 'Min Bounding Box Height',
              name: 'MinBoundingBoxHeight',
              type: 'number',
              default: 0,
              description: 'Sets the minimum height of the word bounding box (relative to frame height)',
            },
            {
              displayName: 'Min Bounding Box Width',
              name: 'MinBoundingBoxWidth',
              type: 'number',
              default: 0,
              description: 'Sets the minimum width of the word bounding box (relative to frame width)',
            },
            {
              displayName: 'Min Confidence',
              name: 'MinConfidence',
              type: 'number',
              default: 0,
              description: 'Sets the confidence of word detection. Values should be between 50 and 100.',
            },
          ],
        },

        // Max Labels (detectLabels, detectModerationLabels)
        {
          displayName: 'Max Labels',
          name: 'maxLabels',
          type: 'number',
          default: 0,
          typeOptions: { minValue: 0 },
          description: 'Maximum number of labels to return (highest confidence first)',
          displayOptions: {
            show: { '/type': ['detectModerationLabels', 'detectLabels'] },
          },
        },

        // Min Confidence (detectLabels, detectModerationLabels)
        {
          displayName: 'Min Confidence',
          name: 'minConfidence',
          type: 'number',
          default: 0,
          typeOptions: { minValue: 0, maxValue: 100 },
          description: 'Minimum confidence level for labels to return (0-100)',
          displayOptions: {
            show: { '/type': ['detectModerationLabels', 'detectLabels'] },
          },
        },

        // Attributes (detectFaces only)
        {
          displayName: 'Attributes',
          name: 'attributes',
          type: 'multiOptions',
          options: [
            { name: 'All', value: 'all' },
            { name: 'Default', value: 'default' },
          ],
          default: [],
          description: 'An array of facial attributes you want to be returned',
          displayOptions: {
            show: { '/type': ['detectFaces'] },
          },
        },
      ],
    },
  ],
};

export default awsRekognitionNode;