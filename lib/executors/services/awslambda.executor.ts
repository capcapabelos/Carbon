// lib/executors/services/awslambda.executor.ts
// Install: npm install @aws-sdk/client-lambda

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsLambdaExecutor: ServiceExecutor = {
  name: 'AWS Lambda',
  supportedOperations: [':invoke'],  // No resource, just operation

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    if (operation !== 'invoke') {
      return { success: false, error: `Lambda: unsupported operation "${operation}"` };
    }
    if (!parameters.function) return { success: false, error: 'function is required' };

    let LambdaClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-lambda');
      LambdaClient = sdk.LambdaClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-lambda' };
    }

    const client = awsClient(LambdaClient, credentials);

    try {
      const input: any = {
        FunctionName: parameters.function,
        InvocationType: parameters.invocationType || 'RequestResponse',
        Qualifier: parameters.qualifier || '$LATEST',
      };

      if (parameters.payload) {
        input.Payload = typeof parameters.payload === 'string'
          ? parameters.payload
          : JSON.stringify(parameters.payload);
      }

      const data = await client.send(new cmds.InvokeCommand(input));

      const responsePayload = data.Payload
        ? new TextDecoder().decode(data.Payload)
        : null;

      let parsed: any = responsePayload;
      try { parsed = JSON.parse(responsePayload || ''); } catch { /* keep as string */ }

      return {
        success: !data.FunctionError,
        data: {
          statusCode: data.StatusCode,
          functionError: data.FunctionError || null,
          payload: parsed,
          executedVersion: data.ExecutedVersion,
          logResult: data.LogResult || null,
        },
        ...(data.FunctionError && { error: `Lambda function error: ${data.FunctionError}` }),
      };
    } catch (error: any) {
      return { success: false, error: `Lambda invoke: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-lambda');
      const client = awsClient(sdk.LambdaClient, credentials);
      await client.send(new sdk.ListFunctionsCommand({ MaxItems: 1 }));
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
