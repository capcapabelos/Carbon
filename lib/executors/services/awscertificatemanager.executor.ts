// lib/executors/services/awscertificatemanager.executor.ts
// ============================================================================
// AWS Certificate Manager (ACM) Executor
// ============================================================================
//
// Uses @aws-sdk/client-acm — install: npm install @aws-sdk/client-acm
//
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsCertificateManagerExecutor: ServiceExecutor = {
  name: 'AWS Certificate Manager',

  supportedOperations: [
    'certificate:delete',
    'certificate:get',
    'certificate:getMany',
    'certificate:getMetadata',
    'certificate:renew',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let ACMClient: any, commands: any;
    try {
      const sdk = await import('@aws-sdk/client-acm');
      ACMClient = sdk.ACMClient;
      commands = sdk;
    } catch {
      return {
        success: false,
        error: 'AWS SDK not installed. Run: npm install @aws-sdk/client-acm',
      };
    }

    const client = createClient(ACMClient, credentials);

    try {
      switch (opKey) {
        case 'certificate:get': {
          if (!parameters.certificateArn) return { success: false, error: 'certificateArn is required' };
          const cmd = new commands.GetCertificateCommand({
            CertificateArn: parameters.certificateArn,
          });
          const data = await client.send(cmd);
          return {
            success: true,
            data: {
              Certificate: data.Certificate,
              CertificateChain: data.CertificateChain,
            },
          };
        }

        case 'certificate:getMetadata': {
          if (!parameters.certificateArn) return { success: false, error: 'certificateArn is required' };
          const cmd = new commands.DescribeCertificateCommand({
            CertificateArn: parameters.certificateArn,
          });
          const data = await client.send(cmd);
          return { success: true, data: data.Certificate };
        }

        case 'certificate:getMany': {
          const filters: any = {};
          const opts = parameters.options || {};

          if (opts.certificateStatuses?.length) {
            filters.CertificateStatuses = opts.certificateStatuses;
          }
          if (opts.keyTypes?.length) {
            filters.KeyTypes = opts.keyTypes;
          }
          if (opts.extendedKeyUsage?.length) {
            filters.ExtendedKeyUsage = opts.extendedKeyUsage;
          }
          if (opts.keyUsage?.length) {
            filters.KeyUsage = opts.keyUsage;
          }

          const cmdInput: any = {
            MaxItems: parameters.returnAll ? 1000 : (parameters.limit || 100),
            ...(Object.keys(filters).length > 0 && { Includes: filters }),
          };

          const cmd = new commands.ListCertificatesCommand(cmdInput);
          const data = await client.send(cmd);
          return { success: true, data: data.CertificateSummaryList || [] };
        }

        case 'certificate:delete': {
          if (!parameters.certificateArn) return { success: false, error: 'certificateArn is required' };
          const cmd = new commands.DeleteCertificateCommand({
            CertificateArn: parameters.certificateArn,
          });
          await client.send(cmd);
          return { success: true, data: { deleted: true, arn: parameters.certificateArn } };
        }

        case 'certificate:renew': {
          if (!parameters.certificateArn) return { success: false, error: 'certificateArn is required' };
          const cmd = new commands.RenewCertificateCommand({
            CertificateArn: parameters.certificateArn,
          });
          await client.send(cmd);
          return { success: true, data: { renewed: true, arn: parameters.certificateArn } };
        }

        default:
          return { success: false, error: `ACM: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return {
        success: false,
        error: `ACM ${opKey} failed: ${error.name || ''} ${error.message}`,
      };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-acm');
      const client = createClient(sdk.ACMClient, credentials);
      await client.send(new sdk.ListCertificatesCommand({ MaxItems: 1 }));
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function createClient(ACMClient: any, credentials: ResolvedCredentials) {
  return new ACMClient({
    credentials: {
      accessKeyId: credentials.accessKeyId || '',
      secretAccessKey: credentials.secretAccessKey || '',
      ...(credentials.sessionToken && { sessionToken: credentials.sessionToken }),
    },
    region: credentials.region || 'us-east-1',
  });
}
