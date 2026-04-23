// lib/executors/services/awscomprehend.executor.ts
// ============================================================================
// AWS Comprehend Executor — NLP text analysis
// ============================================================================
// Install: npm install @aws-sdk/client-comprehend

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsComprehendExecutor: ServiceExecutor = {
  name: 'AWS Comprehend',

  supportedOperations: [
    'text:detectDominantLanguage',
    'text:detectEntities',
    'text:detectSentiment',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let ComprehendClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-comprehend');
      ComprehendClient = sdk.ComprehendClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'AWS SDK not installed. Run: npm install @aws-sdk/client-comprehend' };
    }

    const client = awsClient(ComprehendClient, credentials);
    const text = parameters.text;

    if (!text) return { success: false, error: 'text is required' };

    try {
      switch (opKey) {
        case 'text:detectDominantLanguage': {
          const data = await client.send(new cmds.DetectDominantLanguageCommand({ Text: text }));
          if (parameters.simple && data.Languages?.length) {
            const top = data.Languages.reduce((a: any, b: any) =>
              (a.Score || 0) > (b.Score || 0) ? a : b
            );
            return { success: true, data: { languageCode: top.LanguageCode, score: top.Score } };
          }
          return { success: true, data: data.Languages || [] };
        }

        case 'text:detectSentiment': {
          const lang = parameters.languageCode || 'en';
          const data = await client.send(new cmds.DetectSentimentCommand({
            Text: text, LanguageCode: lang,
          }));
          return {
            success: true,
            data: {
              sentiment: data.Sentiment,
              scores: data.SentimentScore,
            },
          };
        }

        case 'text:detectEntities': {
          const lang = parameters.languageCode || 'en';
          const input: any = { Text: text, LanguageCode: lang };
          const addFields = parameters.additionalFields || {};
          if (addFields.endpointArn) input.EndpointArn = addFields.endpointArn;

          const data = await client.send(new cmds.DetectEntitiesCommand(input));
          return { success: true, data: data.Entities || [] };
        }

        default:
          return { success: false, error: `Comprehend: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Comprehend ${opKey} failed: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-comprehend');
      const client = awsClient(sdk.ComprehendClient, credentials);
      await client.send(new sdk.DetectDominantLanguageCommand({ Text: 'hello' }));
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

function awsClient(ClientClass: any, creds: ResolvedCredentials) {
  return new ClientClass({
    credentials: {
      accessKeyId: creds.accessKeyId || '',
      secretAccessKey: creds.secretAccessKey || '',
      ...(creds.sessionToken && { sessionToken: creds.sessionToken }),
    },
    region: creds.region || 'us-east-1',
  });
}
