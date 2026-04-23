// lib/executors/services/awselb.executor.ts
// ============================================================================
// AWS ELB (Elastic Load Balancing v2) Executor
// ============================================================================
// Install: npm install @aws-sdk/client-elastic-load-balancing-v2
//
// Pagination model:
//   ELB v2 is consistent across list operations — `Marker` input /
//   `NextMarker` output / `PageSize` limit — so we centralise it in
//   `getElbListSpec()` and share one `paginateElb()` generator
//   between the sync `execute()` path (for returnAll / limit) and
//   the streaming path (`streamBatches`).  Per-op `maxPageSize`
//   caps what AWS will accept:
//       DescribeLoadBalancers         → 400
//       DescribeListenerCertificates  → 100
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';

// Absolute safety net for the page loop — ≈40M load balancers or
// ≈10M certificates before we bail out.  Real accounts will never
// come anywhere near; this just guards against runaway tokens.
const MAX_PAGES = 100_000;

interface ElbListSpec {
  CommandCtor: any;
  itemsField: 'LoadBalancers' | 'Certificates';
  /** AWS-imposed max PageSize for this particular command. */
  maxPageSize: number;
  /** Default when the user does not specify a limit. */
  defaultPageSize: number;
  /** Builds the base input (excluding PageSize / Marker). */
  buildInput(params: Record<string, any>): Record<string, any>;
}

function getElbListSpec(opKey: string, cmds: any): ElbListSpec | null {
  switch (opKey) {
    case 'loadBalancer:getMany':
      return {
        CommandCtor: cmds.DescribeLoadBalancersCommand,
        itemsField: 'LoadBalancers',
        maxPageSize: 400,
        defaultPageSize: 100,
        buildInput: (p) => {
          const names = (p.filters?.names || '').split(',').map((s: string) => s.trim()).filter(Boolean);
          return names.length > 0 ? { Names: names } : {};
        },
      };
    case 'listenerCertificate:getMany':
      return {
        CommandCtor: cmds.DescribeListenerCertificatesCommand,
        itemsField: 'Certificates',
        maxPageSize: 100,
        defaultPageSize: 50,
        buildInput: (p) => ({ ListenerArn: p.listenerId }),
      };
    default:
      return null;
  }
}

/**
 * Shared Marker-based pagination over any ELB v2 list command.
 *
 * Yields one page at a time so both the aggregated (returnAll) and
 * streaming paths can consume it without buffering the whole set.
 * Honours AbortSignal through the AWS SDK v3 abortSignal middleware.
 */
async function* paginateElb(
  client: any,
  spec: ElbListSpec,
  baseInput: Record<string, any>,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(spec.maxPageSize, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let marker: string | undefined;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const input: Record<string, any> = {
      ...baseInput,
      PageSize: clamped,
      ...(marker ? { Marker: marker } : {}),
    };

    const res = await client.send(new spec.CommandCtor(input), { abortSignal: opts.signal });
    const items: any[] = res[spec.itemsField] || [];
    const nextMarker: string | undefined = res.NextMarker;
    const hasMore = Boolean(nextMarker);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    marker = nextMarker;
    pageIndex += 1;
  }
}

export const awsElbExecutor: ServiceExecutor = {
  name: 'AWS ELB',

  supportedOperations: [
    'loadBalancer:create', 'loadBalancer:delete', 'loadBalancer:get', 'loadBalancer:getMany',
    'listenerCertificate:add', 'listenerCertificate:getMany', 'listenerCertificate:remove',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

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
      // ── Unified list path for all getMany ops ─────────────────
      const listSpec = getElbListSpec(opKey, cmds);
      if (listSpec) {
        const baseInput = listSpec.buildInput(parameters);
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || listSpec.defaultPageSize;
        const pageSize = returnAll
          ? listSpec.maxPageSize
          : Math.min(listSpec.maxPageSize, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateElb(client, listSpec, baseInput, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return {
          success: true,
          data,
          meta: {
            total: data.length,
            truncated: !returnAll && all.length >= requestedLimit,
          },
        };
      }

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

  /**
   * Streaming contract — iterates any ELB list operation via its
   * native Marker/NextMarker tokens.  Each yielded batch respects
   * the AbortSignal so the wrapper can cancel mid-flight.
   *
   * `pageSize` is clamped to the per-op AWS maximum (400 for load
   * balancers, 100 for listener certificates).  `total` is always
   * `null` — ELB exposes no cheap count primitive.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const sdk = await import('@aws-sdk/client-elastic-load-balancing-v2');
    const spec = getElbListSpec(opKey, sdk);
    if (!spec) {
      throw new Error(`ELB streamBatches does not support ${opKey}`);
    }

    const client = awsClient(sdk.ElasticLoadBalancingV2Client, credentials);
    const baseInput = spec.buildInput(parameters);

    for await (const page of paginateElb(client, spec, baseInput, opts.pageSize, { signal: opts.signal })) {
      const batch: StreamBatch = {
        items: page.items,
        pageIndex: page.pageIndex,
        total: null,
        hasMore: page.hasMore,
      };
      yield batch;
    }
  },

  /**
   * ELB does not expose a cheap count primitive for any list
   * operation.  Returning `null` tells the wrapper to fall back to
   * heuristics (returnAll / limit) when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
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
