// lib/executors/services/awscognito.executor.ts
// ============================================================================
// AWS Cognito Executor
// ============================================================================
// Install: npm install @aws-sdk/client-cognito-identity-provider

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsCognitoExecutor: ServiceExecutor = {
  name: 'AWS Cognito',

  supportedOperations: [
    'group:create', 'group:delete', 'group:get', 'group:getMany', 'group:update',
    'user:create', 'user:delete', 'user:get', 'user:getMany', 'user:update',
    'userPool:get', 'userPool:getMany',
  ],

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

        case 'group:getMany': {
          const data = await client.send(new cmds.ListGroupsCommand({
            UserPoolId: poolId,
            Limit: parameters.returnAll ? 60 : (parameters.limit || 50),
          }));
          return { success: true, data: data.Groups || [] };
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

        case 'user:getMany': {
          const input: any = {
            UserPoolId: poolId,
            Limit: parameters.returnAll ? 60 : (parameters.limit || 50),
          };
          if (parameters.filter) input.Filter = parameters.filter;
          const data = await client.send(new cmds.ListUsersCommand(input));
          return { success: true, data: data.Users || [] };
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

        case 'userPool:getMany': {
          const data = await client.send(new cmds.ListUserPoolsCommand({
            MaxResults: parameters.returnAll ? 60 : (parameters.limit || 50),
          }));
          return { success: true, data: data.UserPools || [] };
        }

        default:
          return { success: false, error: `Cognito: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Cognito ${opKey} failed: ${error.name || ''} ${error.message}` };
    }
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
