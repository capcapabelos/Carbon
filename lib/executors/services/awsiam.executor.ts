// lib/executors/services/awsiam.executor.ts
// ============================================================================
// AWS IAM Executor
// ============================================================================
// Install: npm install @aws-sdk/client-iam
//
// Pagination model:
//   IAM uses the classic AWS `Marker`/`IsTruncated`/`MaxItems` trio.
//   Notably, the output field is `Marker` (NOT `NextMarker` like
//   ELB v2), and `IsTruncated` is the canonical "more pages" signal.
//   We key off BOTH — if `IsTruncated` is true but no `Marker` is
//   returned, we still stop to avoid infinite loops.  `MaxItems`
//   caps at 1000 per request.
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';

// IAM caps every list request at 1000 items.
const IAM_MAX_PAGE_SIZE = 1000;
const IAM_DEFAULT_PAGE_SIZE = 100;

// Safety net for the page loop — ≈100M users/groups before bail-out.
const MAX_PAGES = 100_000;

interface IamListSpec {
  CommandCtor: any;
  itemsField: 'Users' | 'Groups';
  /** Builds the base input (excluding MaxItems / Marker). */
  buildInput(params: Record<string, any>): Record<string, any>;
}

function getIamListSpec(opKey: string, cmds: any): IamListSpec | null {
  switch (opKey) {
    case 'user:getMany':
      return {
        CommandCtor: cmds.ListUsersCommand,
        itemsField: 'Users',
        buildInput: () => ({}),
      };
    case 'group:getMany':
      return {
        CommandCtor: cmds.ListGroupsCommand,
        itemsField: 'Groups',
        buildInput: () => ({}),
      };
    default:
      return null;
  }
}

/**
 * Shared Marker-based pagination over any IAM list command.
 *
 * Stops when `IsTruncated` is false OR no `Marker` is returned —
 * whichever comes first — so a buggy response can't drive an
 * infinite loop.  Honors AbortSignal via the AWS SDK v3 abortSignal
 * middleware.
 */
async function* paginateIam(
  client: any,
  spec: IamListSpec,
  baseInput: Record<string, any>,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(IAM_MAX_PAGE_SIZE, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let marker: string | undefined;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const input: Record<string, any> = {
      ...baseInput,
      MaxItems: clamped,
      ...(marker ? { Marker: marker } : {}),
    };

    const res = await client.send(new spec.CommandCtor(input), { abortSignal: opts.signal });
    const items: any[] = res[spec.itemsField] || [];
    const isTruncated = Boolean(res.IsTruncated);
    const nextMarker: string | undefined = res.Marker;
    const hasMore = isTruncated && Boolean(nextMarker);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    marker = nextMarker;
    pageIndex += 1;
  }
}

export const awsIamExecutor: ServiceExecutor = {
  name: 'AWS IAM',
  supportedOperations: [
    'user:create', 'user:delete', 'user:get', 'user:getMany', 'user:update',
    'user:addToGroup', 'user:removeFromGroup',
    'group:create', 'group:delete', 'group:get', 'group:getMany', 'group:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let IAMClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-iam');
      IAMClient = sdk.IAMClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-iam' };
    }

    const client = awsClient(IAMClient, credentials);

    try {
      // ── Unified list path for all getMany ops ─────────────────
      const listSpec = getIamListSpec(opKey, cmds);
      if (listSpec) {
        const baseInput = listSpec.buildInput(parameters);
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || IAM_DEFAULT_PAGE_SIZE;
        const pageSize = returnAll
          ? IAM_MAX_PAGE_SIZE
          : Math.min(IAM_MAX_PAGE_SIZE, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateIam(client, listSpec, baseInput, pageSize)) {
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
        // ══════ USER ══════
        case 'user:create': {
          const opts = parameters.options || {};
          const input: any = { UserName: parameters.userName };
          if (opts.path) input.Path = opts.path;
          if (opts.permissionsBoundary) input.PermissionsBoundary = opts.permissionsBoundary;
          if (opts.tags?.tagValues) input.Tags = opts.tags.tagValues.map((t: any) => ({ Key: t.key, Value: t.value }));
          const data = await client.send(new cmds.CreateUserCommand(input));
          return { success: true, data: data.User };
        }
        case 'user:get': {
          const data = await client.send(new cmds.GetUserCommand({ UserName: parameters.userName }));
          return { success: true, data: data.User };
        }
        case 'user:update': {
          const f = parameters.updateFields || {};
          const input: any = { UserName: parameters.userName };
          if (f.newUserName) input.NewUserName = f.newUserName;
          if (f.newPath) input.NewPath = f.newPath;
          await client.send(new cmds.UpdateUserCommand(input));
          return { success: true, data: { updated: true, userName: parameters.userName } };
        }
        case 'user:delete': {
          await client.send(new cmds.DeleteUserCommand({ UserName: parameters.userName }));
          return { success: true, data: { deleted: true, userName: parameters.userName } };
        }
        case 'user:addToGroup': {
          await client.send(new cmds.AddUserToGroupCommand({
            UserName: parameters.userName, GroupName: parameters.groupName,
          }));
          return { success: true, data: { added: true, userName: parameters.userName, groupName: parameters.groupName } };
        }
        case 'user:removeFromGroup': {
          await client.send(new cmds.RemoveUserFromGroupCommand({
            UserName: parameters.userName, GroupName: parameters.groupName,
          }));
          return { success: true, data: { removed: true, userName: parameters.userName, groupName: parameters.groupName } };
        }

        // ══════ GROUP ══════
        case 'group:create': {
          const opts = parameters.options || {};
          const input: any = { GroupName: parameters.groupName };
          if (opts.path) input.Path = opts.path;
          const data = await client.send(new cmds.CreateGroupCommand(input));
          return { success: true, data: data.Group };
        }
        case 'group:get': {
          const data = await client.send(new cmds.GetGroupCommand({ GroupName: parameters.groupName }));
          return { success: true, data: data.Group };
        }
        case 'group:update': {
          const f = parameters.updateFields || {};
          const input: any = { GroupName: parameters.groupName };
          if (f.newGroupName) input.NewGroupName = f.newGroupName;
          if (f.newPath) input.NewPath = f.newPath;
          await client.send(new cmds.UpdateGroupCommand(input));
          return { success: true, data: { updated: true, groupName: parameters.groupName } };
        }
        case 'group:delete': {
          await client.send(new cmds.DeleteGroupCommand({ GroupName: parameters.groupName }));
          return { success: true, data: { deleted: true, groupName: parameters.groupName } };
        }

        default:
          return { success: false, error: `IAM: unsupported "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `IAM ${opKey}: ${error.name || ''} ${error.message}` };
    }
  },

  /**
   * Streaming contract — iterates any IAM list operation via its
   * native Marker/IsTruncated tokens.  Batches respect the
   * AbortSignal so the wrapper can cancel mid-flight.
   *
   * `pageSize` is clamped to 1000 (AWS hard cap).  `total` is
   * always `null` — IAM exposes no cheap count primitive.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const sdk = await import('@aws-sdk/client-iam');
    const spec = getIamListSpec(opKey, sdk);
    if (!spec) {
      throw new Error(`IAM streamBatches does not support ${opKey}`);
    }

    const client = awsClient(sdk.IAMClient, credentials);
    const baseInput = spec.buildInput(parameters);

    for await (const page of paginateIam(client, spec, baseInput, opts.pageSize, { signal: opts.signal })) {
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
   * IAM does not expose a cheap count primitive.  Returning `null`
   * tells the wrapper to fall back to heuristics (returnAll /
   * limit) when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-iam');
      const client = awsClient(sdk.IAMClient, credentials);
      await client.send(new sdk.ListUsersCommand({ MaxItems: 1 }));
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
