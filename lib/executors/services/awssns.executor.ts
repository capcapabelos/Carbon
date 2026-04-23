// lib/executors/services/awssns.executor.ts
// Install: npm install @aws-sdk/client-sns
// Covers both AwsSns.node.ts and AwsSnsTrigger.node.ts

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsSnsExecutor: ServiceExecutor = {
  name: 'AWS SNS',
  supportedOperations: [':create', ':delete', ':publish'],

  // Fase 8.8 — SNS revertido a governed-only tras recalibración.
  // En producción real ~90% de uses de SNS son infra-to-infra
  // (CloudWatch alarms, S3 events, Lambda fanout) — NO workflows de
  // negocio que publiquen a topics desde OT. El caso "OT → topic"
  // existe en microservicios pero es minoría clara. Governed cubre
  // perfectamente: audit de publicaciones + versioning + kill-switch
  // para freeze emergente. La composición OT → message se hace con
  // expressions en el canvas node cuando aplique.
  supportedContracts: ['governed'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    let SNSClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-sns');
      SNSClient = sdk.SNSClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-sns' };
    }

    const client = awsClient(SNSClient, credentials);

    try {
      switch (operation) {
        case 'create': {
          if (!parameters.name) return { success: false, error: 'name is required' };
          const input: any = { Name: parameters.name };
          const opts = parameters.options || {};
          if (opts.fifoTopic) {
            input.Attributes = { FifoTopic: 'true' };
            if (!input.Name.endsWith('.fifo')) input.Name += '.fifo';
          }
          if (opts.displayName) {
            input.Attributes = { ...(input.Attributes || {}), DisplayName: opts.displayName };
          }
          const data = await client.send(new cmds.CreateTopicCommand(input));
          return { success: true, data: { topicArn: data.TopicArn } };
        }

        case 'delete': {
          if (!parameters.topic) return { success: false, error: 'topic ARN is required' };
          await client.send(new cmds.DeleteTopicCommand({ TopicArn: parameters.topic }));
          return { success: true, data: { deleted: true, topicArn: parameters.topic } };
        }

        case 'publish': {
          if (!parameters.topic) return { success: false, error: 'topic ARN is required' };
          if (!parameters.message) return { success: false, error: 'message is required' };
          const input: any = {
            TopicArn: parameters.topic,
            Message: parameters.message,
          };
          if (parameters.subject) input.Subject = parameters.subject;
          const data = await client.send(new cmds.PublishCommand(input));
          return { success: true, data: { messageId: data.MessageId } };
        }

        default:
          return { success: false, error: `SNS: unsupported operation "${operation}"` };
      }
    } catch (error: any) {
      return { success: false, error: `SNS ${operation}: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-sns');
      const client = awsClient(sdk.SNSClient, credentials);
      await client.send(new sdk.ListTopicsCommand({}));
      return { success: true };
    } catch (error: any) { return { success: false, error: error.message }; }
  },
};

function awsClient(C: any, creds: ResolvedCredentials) {
  return new C({
    credentials: { accessKeyId: creds.accessKeyId || '', secretAccessKey: creds.secretAccessKey || '', ...(creds.sessionToken && { sessionToken: creds.sessionToken }) },
    region: creds.region || 'us-east-1',
  });
}
