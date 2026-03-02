// lib/nodes/aws/comprehend/AwsComprehend.node.ts
// Definición completa del nodo AWS Comprehend para n8n
// v1.0: Análisis de texto con NLP - idioma, sentimiento, entidades

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import comprehendIcon from './comprehend.svg';

/**
 * AWS Comprehend Node - Análisis de lenguaje natural
 * Operaciones: Detect Dominant Language, Detect Sentiment, Detect Entities
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsComprehendNode: INodeTypeDescription = {
  displayName: 'AWS Comprehend',
  name: 'n8n-nodes-base.awsComprehend',
  icon: comprehendIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to Amazon Comprehend',
  defaults: {
    name: 'AWS Comprehend',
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
    alias: ['comprehend', 'nlp', 'sentiment', 'language', 'entities', 'aws', 'amazon', 'ai'],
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
          name: 'Text',
          value: 'text',
          description: 'Analyze text using NLP',
        },
      ],
      default: 'text',
    },

    // ---------- Operation ----------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Detect Dominant Language',
          value: 'detectDominantLanguage',
          description: 'Identify the dominant language',
          action: 'Identify the dominant language',
        },
        {
          name: 'Detect Entities',
          value: 'detectEntities',
          description: 'Inspects text for named entities and returns information about them',
          action: 'Inspect text for named entities',
        },
        {
          name: 'Detect Sentiment',
          value: 'detectSentiment',
          description: 'Analyse the sentiment of the text',
          action: 'Analyze the sentiment of the text',
        },
      ],
      default: 'detectDominantLanguage',
    },

    // ---------- Language Code ----------
    {
      displayName: 'Language Code',
      name: 'languageCode',
      type: 'options',
      options: [
        { name: 'Arabic', value: 'ar' },
        { name: 'Chinese', value: 'zh' },
        { name: 'Chinese (Traditional)', value: 'zh-TW' },
        { name: 'English', value: 'en' },
        { name: 'French', value: 'fr' },
        { name: 'German', value: 'de' },
        { name: 'Hindi', value: 'hi' },
        { name: 'Italian', value: 'it' },
        { name: 'Japanese', value: 'ja' },
        { name: 'Korean', value: 'ko' },
        { name: 'Portuguese', value: 'pt' },
        { name: 'Spanish', value: 'es' },
      ],
      default: 'en',
      description: 'The language code for the text',
      displayOptions: {
        show: {
          resource: ['text'],
          operation: ['detectSentiment', 'detectEntities'],
        },
      },
    },

    // ---------- Text ----------
    {
      displayName: 'Text',
      name: 'text',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      placeholder: 'Enter text to analyze...',
      description: 'The text to send for analysis',
      displayOptions: {
        show: {
          resource: ['text'],
        },
      },
    },

    // ---------- Simplify (detectDominantLanguage only) ----------
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      default: true,
      description: 'Whether to return a simplified version of the response instead of the raw data',
      displayOptions: {
        show: {
          resource: ['text'],
          operation: ['detectDominantLanguage'],
        },
      },
    },

    // ---------- Additional Fields (detectEntities only) ----------
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['text'],
          operation: ['detectEntities'],
        },
      },
      options: [
        {
          displayName: 'Endpoint ARN',
          name: 'endpointArn',
          type: 'string',
          default: '',
          placeholder: 'e.g. arn:aws:comprehend:us-east-1:123456789012:entity-recognizer-endpoint/my-endpoint',
          description:
            'The Amazon Resource Name of an endpoint associated with a custom entity recognition model',
        },
      ],
    },
  ],
};

export default awsComprehendNode;