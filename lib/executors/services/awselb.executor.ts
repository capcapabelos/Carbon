// lib/executors/services/awselb.executor.ts
// ============================================================================
// AWS ELB (Elastic Load Balancing) Executor
// ============================================================================
// Install: npm install @aws-sdk/client-elastic-load-balancing-v2

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsElbExecutor: ServiceExecutor = {
  name: 'AWS ELB',

  supportedOperations: [
    'loadBalancer:create', 'loadBalancer:delete', 'loadBalancer:get', 'loadBalancer:getMany',
    'listenerCertificate:add', 'listenerCertificate:getMany', 'listenerCertificate:remove',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let ELBClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-elastic-load-balancing-v2');
      ELBClient = sdk.ElasticLoadBalancingV2Client;
      cmds = sdk;
    } catch {
      return { success: false, error: 'AWS SDK not installed. Run: npm install @aws-sdk/client-elastic-load-balancing-v2' };
    }

    const client = awsClient(ELBClient, credentials);

    try {
      switch (opKey) {
        // ══════════════ LOAD BALANCER ══════════════
        case 'loadBalancer:create': {
          const subnets = (parameters.subnets || '').split(',').map((s: string) => s.trim()).filter(Boolean);
          const input: any = {
            Name: parameters.name,
            Type: parameters.type || 'application',
            Scheme: parameters.schema || 'internet-facing',
            IpAddressType: parameters.ipAddressType || 'ipv4',
            Subnets: subnets,
          };

          const addFields = parameters.additionalFields || {};
          if (addFields.securityGroups) {
            input.SecurityGroups = addFields.securityGroups.split(',').map((s: string) => s.trim()).filter(Boolean);
          }
          if (addFields.tagsUi?.tagValues) {
            input.Tags = addFields.tagsUi.tagValues.map((t: any) => ({ Key: t.key, Value: t.value }));
          }

          const data = await client.send(new cmds.CreateLoadBalancerCommand(input));
          return { success: true, data: data.LoadBalancers?.[0] || data };
        }

        case 'loadBalancer:get': {
          const data = await client.send(new cmds.DescribeLoadBalancersCommand({
            LoadBalancerArns: [parameters.loadBalancerId],
          }));
          return { success: true, data: data.LoadBalancers?.[0] || null };
        }

        case 'loadBalancer:getMany': {
          const input: any = {};
          if (!parameters.returnAll && parameters.limit) {
            input.PageSize = parameters.limit;
          }
          const filters = parameters.filters || {};
          if (filters.names) {
            input.Names = filters.names.split(',').map((s: string) => s.trim()).filter(Boolean);
          }
          const data = await client.send(new cmds.DescribeLoadBalancersCommand(input));
          const lbs = data.LoadBalancers || [];
          const limit = parameters.returnAll ? lbs.length : (parameters.limit || 100);
          return { success: true, data: lbs.slice(0, limit) };
        }

        case 'loadBalancer:delete': {
          await client.send(new cmds.DeleteLoadBalancerCommand({
            LoadBalancerArn: parameters.loadBalancerId,
          }));
          return { success: true, data: { deleted: true, arn: parameters.loadBalancerId } };
        }

        // ══════════════ LISTENER CERTIFICATE ══════════════
        case 'listenerCertificate:add': {
          const data = await client.send(new cmds.AddListenerCertificatesCommand({
            ListenerArn: parameters.listenerId,
            Certificates: [{ CertificateArn: parameters.certificateId }],
          }));
          return { success: true, data: data.Certificates || [] };
        }

        case 'listenerCertificate:getMany': {
          const data = await client.send(new cmds.DescribeListenerCertificatesCommand({
            ListenerArn: parameters.listenerId,
            PageSize: parameters.returnAll ? undefined : (parameters.limit || 100),
          }));
          return { success: true, data: data.Certificates || [] };
        }

        case 'listenerCertificate:remove': {
          await client.send(new cmds.RemoveListenerCertificatesCommand({
            ListenerArn: parameters.listenerId,
            Certificates: [{ CertificateArn: parameters.certificateId }],
          }));
          return { success: true, data: { removed: true, certificateArn: parameters.certificateId } };
        }

        default:
          return { success: false, error: `ELB: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `ELB ${opKey} failed: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-elastic-load-balancing-v2');
      const client = awsClient(sdk.ElasticLoadBalancingV2Client, credentials);
      await client.send(new sdk.DescribeLoadBalancersCommand({ PageSize: 1 }));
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
