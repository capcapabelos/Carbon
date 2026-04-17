// lib/executors/services/awsiam.executor.ts
// Install: npm install @aws-sdk/client-iam

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsIamExecutor: ServiceExecutor = {
  name: 'AWS IAM',
  supportedOperations: [
    'user:create', 'user:delete', 'user:get', 'user:getMany', 'user:update',
    'user:addToGroup', 'user:removeFromGroup',
    'group:create', 'group:delete', 'group:get', 'group:getMany', 'group:update',
  ],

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
        case 'user:getMany': {
          const data = await client.send(new cmds.ListUsersCommand({
            MaxItems: parameters.returnAll ? 1000 : (parameters.limit || 50),
          }));
          return { success: true, data: data.Users || [] };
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
        case 'group:getMany': {
          const data = await client.send(new cmds.ListGroupsCommand({
            MaxItems: parameters.returnAll ? 1000 : (parameters.limit || 50),
          }));
          return { success: true, data: data.Groups || [] };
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
