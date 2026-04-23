// lib/executors/services/awscognito.executor.ts
// ============================================================================
// AWS Cognito Executor
// ============================================================================
// Install: npm install @aws-sdk/client-cognito-identity-provider
//
// Pagination model:
//   AWS Cognito hard-caps every list request to 60 items and returns a
//   continuation token when more exist.  The token field name is
//   inconsistent across commands (ListUsers → PaginationToken,
//   ListGroups / ListUserPools → NextToken), so we centralise it in
//   `LIST_SPECS` and share one `paginateList` generator between the
//   sync `execute()` path (for returnAll / limit) and the streaming
//   path (`streamBatches`).
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';

// Cognito caps every list call at 60 items — not negotiable.
const COGNITO_MAX_PAGE_SIZE = 60;
// Absolute safety net on page iteration (≈6M items at 60/page).
const MAX_PAGES = 100_000;

type TokenField = 'PaginationToken' | 'NextToken';
type PageSizeField = 'Limit' | 'MaxResults';

interface ListSpec {
  CommandCtor: any;
  tokenField: TokenField;
  itemsField: 'Users' | 'Groups' | 'UserPools';
  pageSizeField: PageSizeField;
  /** Builds the base input (excluding pagination fields). */
  buildInput(params: Record<string, any>): Record<string, any>;
}

function getListSpec(opKey: string, cmds: any): ListSpec | null {
  switch (opKey) {
    case 'user:getMany':
      return {
        CommandCtor: cmds.ListUsersCommand,
        tokenField: 'PaginationToken',
        itemsField: 'Users',
        pageSizeField: 'Limit',
        buildInput: (p) => ({
          UserPoolId: p.userPoolId,
          ...(p.filter ? { Filter: p.filter } : {}),
        }),
      };
    case 'group:getMany':
      return {
        CommandCtor: cmds.ListGroupsCommand,
        tokenField: 'NextToken',
        itemsField: 'Groups',
        pageSizeField: 'Limit',
        buildInput: (p) => ({ UserPoolId: p.userPoolId }),
      };
    case 'userPool:getMany':
      return {
        CommandCtor: cmds.ListUserPoolsCommand,
        tokenField: 'NextToken',
        itemsField: 'UserPools',
        pageSizeField: 'MaxResults',
        buildInput: () => ({}),
      };
    default:
      return null;
  }
}

/**
 * Shared token-based pagination over any AWS Cognito list command.
 *
 * Yields one page at a time so both the aggregated (`returnAll`)
 * and streaming paths can consume it without buffering the whole
 * result set in memory.
 */
async function* paginateList(
  client: any,
  spec: ListSpec,
  baseInput: Record<string, any>,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(COGNITO_MAX_PAGE_SIZE, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let token: string | undefined;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const input: Record<string, any> = {
      ...baseInput,
      [spec.pageSizeField]: clamped,
      ...(token ? { [spec.tokenField]: token } : {}),
    };

    const res = await client.send(new spec.CommandCtor(input));
    const items: any[] = res[spec.itemsField] || [];
    const nextToken: string | undefined = res[spec.tokenField];
    const hasMore = Boolean(nextToken);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    token = nextToken;
    pageIndex += 1;
  }
}

export const awsCognitoExecutor: ServiceExecutor = {
  name: 'AWS Cognito',

  supportedOperations: [
    'group:create', 'group:delete', 'group:get', 'group:getMany', 'group:update',
    'user:create', 'user:delete', 'user:get', 'user:getMany', 'user:update',
    'userPool:get', 'userPool:getMany',
  ],

  // Fase 8.8 — Cognito = SoT de identidad. Caso pivote: empresa con OT
  // `Employee` / `Role` que complementa los attrs de negocio sobre users
  // que se autentican en Cognito. Flujo direccional por operation:
  // nunca bi-sync para evitar que un mapping mal configurado cree users
  // en Cognito por accidente (regla de seguridad heredada de Fase 8.6 —
  // "Cognito rule"). reciprocal excluido deliberadamente.
  supportedContracts: ['governed', 'inbound', 'outbound'],

  // Cada op tiene dirección fija — los reads hidratan OT (inbound),
  // los writes lo dictan (outbound), userPool queda governed porque
  // es metadata de infra sin afinidad ontológica.
  defaultContractPerOperation: {
    'user:create':      'outbound', // onboarding HR → crea user en Cognito, sin sync-back
    'user:update':      'outbound', // propagar attrs custom (role/department) a Cognito
    'user:delete':      'outbound', // offboarding → borra user
    'user:get':         'inbound',  // hidrata OT con attrs frescos (email_verified, last_login)
    'user:getMany':     'inbound',  // sync batch del pool al OT Employee
    'group:create':     'outbound', // admin crea OT Role → dispara group en Cognito
    'group:update':     'outbound', // actualizar description/precedence
    'group:delete':     'outbound', // borra group al archivar OT Role
    'group:get':        'inbound',  // lee config de un group específico
    'group:getMany':    'inbound',  // sync grupos para UI admin o validación RBAC
    'userPool:get':     'governed', // metadata de infra, no modelable como OT
    'userPool:getMany': 'governed', // idem
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let CognitoClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-cognito-identity-provider');
      CognitoClient = sdk.CognitoIdentityProviderClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'AWS SDK not installed. Run: npm install @aws-sdk/client-cognito-identity-provider' };
    }

    const client = awsClient(CognitoClient, credentials);
    const poolId = parameters.userPoolId;

    try {
      // ── Unified list path for all getMany ops ─────────────────
      const listSpec = getListSpec(opKey, cmds);
      if (listSpec) {
        const baseInput = listSpec.buildInput(parameters);
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || 50;
        const pageSize = returnAll
          ? COGNITO_MAX_PAGE_SIZE
          : Math.min(COGNITO_MAX_PAGE_SIZE, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateList(client, listSpec, baseInput, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return { success: true, data, meta: { total: data.length, truncated: !returnAll && all.length >= requestedLimit } };
      }

      switch (opKey) {
        // ══════════════ GROUP ══════════════
        case 'group:create': {
          const data = await client.send(new cmds.CreateGroupCommand({
            UserPoolId: poolId, GroupName: parameters.groupName,
            Description: parameters.description || undefined,
            Precedence: parameters.precedence ?? undefined,
            RoleArn: parameters.roleArn || undefined,
          }));
          return { success: true, data: data.Group };
        }

        case 'group:get': {
          const data = await client.send(new cmds.GetGroupCommand({
            UserPoolId: poolId, GroupName: parameters.groupName,
          }));
          return { success: true, data: data.Group };
        }

        case 'group:update': {
          const f = parameters.updateFields || {};
          const data = await client.send(new cmds.UpdateGroupCommand({
            UserPoolId: poolId, GroupName: parameters.groupName,
            ...(f.description !== undefined && { Description: f.description }),
            ...(f.precedence !== undefined && { Precedence: f.precedence }),
            ...(f.roleArn !== undefined && { RoleArn: f.roleArn }),
          }));
          return { success: true, data: data.Group };
        }

        case 'group:delete': {
          await client.send(new cmds.DeleteGroupCommand({
            UserPoolId: poolId, GroupName: parameters.groupName,
          }));
          return { success: true, data: { deleted: true, groupName: parameters.groupName } };
        }

        // ══════════════ USER ══════════════
        case 'user:create': {
          const opts = parameters.options || {};
          const attrs: any[] = [];
          if (opts.email) attrs.push({ Name: 'email', Value: opts.email });
          if (opts.emailVerified) attrs.push({ Name: 'email_verified', Value: 'true' });
          if (opts.phoneNumber) attrs.push({ Name: 'phone_number', Value: opts.phoneNumber });
          if (opts.phoneNumberVerified) attrs.push({ Name: 'phone_number_verified', Value: 'true' });

          const data = await client.send(new cmds.AdminCreateUserCommand({
            UserPoolId: poolId, Username: parameters.username,
            ...(parameters.temporaryPassword && { TemporaryPassword: parameters.temporaryPassword }),
            ...(attrs.length > 0 && { UserAttributes: attrs }),
            ...(opts.messageAction && { MessageAction: opts.messageAction }),
            ...(opts.forceAliasCreation && { ForceAliasCreation: true }),
          }));
          return { success: true, data: data.User };
        }

        case 'user:get': {
          const data = await client.send(new cmds.AdminGetUserCommand({
            UserPoolId: poolId, Username: parameters.username,
          }));
          return { success: true, data };
        }

        case 'user:update': {
          const f = parameters.updateFields || {};
          const attrs: any[] = [];
          if (f.email !== undefined) attrs.push({ Name: 'email', Value: f.email });
          if (f.emailVerified !== undefined) attrs.push({ Name: 'email_verified', Value: String(f.emailVerified) });
          if (f.phoneNumber !== undefined) attrs.push({ Name: 'phone_number', Value: f.phoneNumber });
          if (f.phoneNumberVerified !== undefined) attrs.push({ Name: 'phone_number_verified', Value: String(f.phoneNumberVerified) });

          if (attrs.length > 0) {
            await client.send(new cmds.AdminUpdateUserAttributesCommand({
              UserPoolId: poolId, Username: parameters.username, UserAttributes: attrs,
            }));
          }
          if (f.enabled !== undefined) {
            const Cmd = f.enabled ? cmds.AdminEnableUserCommand : cmds.AdminDisableUserCommand;
            await client.send(new Cmd({ UserPoolId: poolId, Username: parameters.username }));
          }
          return { success: true, data: { updated: true, username: parameters.username } };
        }

        case 'user:delete': {
          await client.send(new cmds.AdminDeleteUserCommand({
            UserPoolId: poolId, Username: parameters.username,
          }));
          return { success: true, data: { deleted: true, username: parameters.username } };
        }

        // ══════════════ USER POOL ══════════════
        case 'userPool:get': {
          const data = await client.send(new cmds.DescribeUserPoolCommand({ UserPoolId: poolId }));
          return { success: true, data: data.UserPool };
        }

        default:
          return { success: false, error: `Cognito: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Cognito ${opKey} failed: ${error.name || ''} ${error.message}` };
    }
  },

  /**
   * Streaming contract — iterates any Cognito list operation via its
   * native continuation token.  Each yielded batch respects the
   * AbortSignal and exposes `hasMore` so the wrapper can drive an
   * accurate progress UI even though Cognito never reveals a total.
   *
   * `pageSize` is clamped to 60 (AWS hard cap).  `total` is always
   * `null` for Cognito — the service does not expose it cheaply.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const sdk = await import('@aws-sdk/client-cognito-identity-provider');
    const spec = getListSpec(opKey, sdk);
    if (!spec) {
      throw new Error(`Cognito streamBatches does not support ${opKey}`);
    }

    const client = awsClient(sdk.CognitoIdentityProviderClient, credentials);
    const baseInput = spec.buildInput(parameters);

    for await (const page of paginateList(client, spec, baseInput, opts.pageSize, { signal: opts.signal })) {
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
   * Cognito does not expose a cheap row count for any list operation
   * (no HEAD/count primitive on user/group/pool lists).  Returning
   * `null` tells the wrapper to fall back to heuristics based on
   * `returnAll` / `limit` parameters when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-cognito-identity-provider');
      const client = awsClient(sdk.CognitoIdentityProviderClient, credentials);
      await client.send(new sdk.ListUserPoolsCommand({ MaxResults: 1 }));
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
