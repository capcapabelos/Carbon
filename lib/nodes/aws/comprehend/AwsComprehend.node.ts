// lib/nodes/aws/comprehend/AwsComprehend.node.ts
// Definición completa del nodo AWS Comprehend para n8n
// v1.0: Análisis de texto con NLP - idioma, sentimiento, entidades

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

const comprehendIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA3NSA3NSI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJhIiB4MT0iNjE3LjQ2IiB4Mj0iNzIzLjUzIiB5MT0iLTY3NC41MyIgeTI9Ii01NjguNDYiIGdyYWRpZW50VHJhbnNmb3JtPSJyb3RhdGUoLTkwIDY4My41IDI0LjUpIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+PHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjMDU1ZjRlIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjNTZjMGE3Ii8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHBhdGggZmlsbD0idXJsKCNhKSIgZD0iTTAgMGg3NXY3NUgweiIgZGF0YS1uYW1lPSJUdXJxdW9pc2UgR3JhZGllbnQiLz48cGF0aCBmaWxsPSIjZmZmIiBkPSJNNDQuNSAzNC4ydi05LjdhMSAxIDAgMCAwLS4yOS0uNzFsLTExLTExYTEgMSAwIDAgMC0uNzEtLjI5aC0xOWExIDEgMCAwIDAtMSAxdjQzYTEgMSAwIDAgMCAxIDFoMzBhMSAxIDAgMCAwIDEtMXYtNC40NGExMS44IDExLjggMCAwIDEtMi0yLjN2NS43NGgtMjh2LTQxaDE3djEwYTEgMSAwIDAgMCAxIDFoMTB2MTFhMTEuNiAxMS42IDAgMCAxIDItMi4zbS0xMS0xMC43di03LjU5bDcuNTkgNy41OXptLTEwIDhoLTZ2LTJoNnptMTYgMGgtMTR2LTJoMTR6bTAgNmgtMjJ2LTJoMjJ6bTE1LjQ0IDI1aC00Ljg4YTEgMSAwIDAgMS0uOTMtLjYybC0xLjIxLTNhMSAxIDAgMCAxIC4wOS0uOTQgMSAxIDAgMCAxIC44My0uNDRoNy4zMmExIDEgMCAwIDEgLjgzLjQ0IDEgMSAwIDAgMSAuMDkuOTRsLTEuMjEgM2ExIDEgMCAwIDEtLjkzLjYybS00LjIxLTJoMy41NGwuNC0xaC00LjM0em0xMS42NC0xOWExMCAxMCAwIDAgMC0xOS44NyAxLjYyIDEwIDEwIDAgMCAwIDQuMjggOC4yIDQgNCAwIDAgMSAuNzIuNTl2My41OWExIDEgMCAwIDAgMSAxaDhhMSAxIDAgMCAwIDEtMXYtMy42YTQuMyA0LjMgMCAwIDEgLjcxLS41NyA5LjkyIDkuOTIgMCAwIDAgNC4yOS04LjIgMTAgMTAgMCAwIDAtLjEzLTEuNjV6bS01LjMyIDguMmMtLjU4LjQtMS41NSAxLjA3LTEuNTUgMi4xdjIuN2gtMnYtN2gydi0yaC02djJoMnY3aC0ydi0yLjY4YzAtMS0xLTEuNzMtMS41OC0yLjE0QTggOCAwIDEgMSA1OCAzNy4zMmE3LjkgNy45IDAgMCAxIDIuMzkgNC40NyA4IDggMCAwIDEtMy4zNCA3LjkxTTI4LjUgMjUuNWgtMTF2LTJoMTF6bTEgMThoLTEydi0yaDEyem0xMCAwaC04di0yaDh6bS05IDZoLTEzdi0yaDEzeiIgZGF0YS1uYW1lPSJJY29uIFRlc3QiLz48L3N2Zz4=';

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
