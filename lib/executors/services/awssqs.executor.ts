// lib/executors/services/awssqs.executor.ts
// Install: npm install @aws-sdk/client-sqs

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsSqsExecutor: ServiceExecutor = {
  name: 'AWS SQS',
  supportedOperations: [':sendMessage'],

  // Fase 8.8 — SQS message queue:
  //   · sendMessage → outbound. OT `Job.queued` → sendMessage a worker
  //                   queue con payload desde OT (jobId, priority, params).
  //                   Consumer worker lo procesa asincrónicamente.
  //                   Mapping OT → message body reusable como plantilla.
  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    ':sendMessage': 'outbound', // OT enqueue trabajo al worker pool
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    if (operation !== 'sendMessage') {
      return { success: false, error: `SQS: unsupported operation "${operation}"` };
    }
    if (!parameters.queue) return { success: false, error: 'queue URL is required' };

    let SQSClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-sqs');
      SQSClient = sdk.SQSClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-sqs' };
    }

    const client = awsClient(SQSClient, credentials);
    const opts = parameters.options || {};

    try {
      // Build message body
      let messageBody: string;
      if (parameters.sendInputData) {
        // In execution context, this would be the input data JSON
        messageBody = parameters.message || JSON.stringify(parameters);
      } else {
        messageBody = parameters.message || '';
      }

      const input: any = {
        QueueUrl: parameters.queue,
        MessageBody: messageBody,
      };

      // FIFO fields
      if (parameters.queueType === 'fifo') {
        if (parameters.messageGroupId) input.MessageGroupId = parameters.messageGroupId;
        if (opts.messageDeduplicationId) input.MessageDeduplicationId = opts.messageDeduplicationId;
      }

      // Standard queue delay
      if (parameters.queueType === 'standard' && opts.delaySeconds) {
        input.DelaySeconds = opts.delaySeconds;
      }

      // Message attributes
      if (opts.messageAttributes) {
        const attrs: Record<string, any> = {};
        for (const strAttr of (opts.messageAttributes.string || [])) {
          attrs[strAttr.name] = { DataType: 'String', StringValue: strAttr.value };
        }
        for (const numAttr of (opts.messageAttributes.number || [])) {
          attrs[numAttr.name] = { DataType: 'Number', StringValue: String(numAttr.value) };
        }
        if (Object.keys(attrs).length > 0) input.MessageAttributes = attrs;
      }

      const data = await client.send(new cmds.SendMessageCommand(input));
      return {
        success: true,
        data: {
          messageId: data.MessageId,
          sequenceNumber: data.SequenceNumber || null,
          md5: data.MD5OfMessageBody,
        },
      };
    } catch (error: any) {
      return { success: false, error: `SQS sendMessage: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-sqs');
      const client = awsClient(sdk.SQSClient, credentials);
      await client.send(new sdk.ListQueuesCommand({ MaxResults: 1 }));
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
