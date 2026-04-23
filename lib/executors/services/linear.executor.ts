// lib/executors/services/linear.executor.ts
// ============================================================================
// Linear Executor — issues & comments via GraphQL API + trigger webhooks
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const LINEAR_API = 'https://api.linear.app/graphql';

export const linearExecutor: ServiceExecutor = {
  name: 'Linear',

  supportedOperations: [
    'issue:create', 'issue:delete', 'issue:get', 'issue:getAll', 'issue:update', 'issue:addLink',
    'comment:addComment',
    'trigger:webhook',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'issue:create':  return await createIssue(parameters, credentials);
      case 'issue:delete':  return await deleteIssue(parameters, credentials);
      case 'issue:get':     return await getIssue(parameters, credentials);
      case 'issue:getAll':  return await getAllIssues(parameters, credentials);
      case 'issue:update':  return await updateIssue(parameters, credentials);
      case 'issue:addLink': return await addLink(parameters, credentials);
      case 'comment:addComment': return await addComment(parameters, credentials);
      case 'trigger:webhook':    return await processWebhook(parameters);
      default:
        return { success: false, error: `Linear: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await graphql('{ viewer { id name } }', credentials);
      if (!res.success) return res;
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.apiKey || creds.accessToken || creds.token || '';
}

async function graphql(
  query: string,
  creds: ResolvedCredentials,
  variables?: Record<string, any>,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(LINEAR_API, {
      method: 'POST',
      headers: {
        'Authorization': getToken(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });

    const data = await res.json();

    if (data.errors?.length > 0) {
      return { success: false, error: `Linear API: ${data.errors.map((e: any) => e.message).join(', ')}` };
    }

    if (!res.ok) {
      return { success: false, error: `Linear API ${res.status}: ${JSON.stringify(data)}` };
    }

    return { success: true, data: data.data };
  } catch (error: any) {
    return { success: false, error: `Linear request failed: ${error.message}` };
  }
}

// ============================================================================
// ISSUE OPERATIONS
// ============================================================================

async function createIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.teamId) return { success: false, error: 'teamId is required' };
  if (!params.title) return { success: false, error: 'title is required' };

  const additional = params.additionalFields || {};
  const input: any = {
    teamId: params.teamId,
    title: params.title,
  };

  if (additional.description) input.description = additional.description;
  if (additional.assigneeId) input.assigneeId = additional.assigneeId;
  if (additional.priorityId !== undefined) input.priority = additional.priorityId;
  if (additional.stateId) input.stateId = additional.stateId;

  const mutation = `
    mutation IssueCreate($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue {
          id identifier title url state { name } priority assignee { name }
        }
      }
    }
  `;

  const result = await graphql(mutation, creds, { input });
  if (!result.success) return result;

  return { success: true, data: result.data?.issueCreate?.issue || result.data?.issueCreate };
}

async function deleteIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueId) return { success: false, error: 'issueId is required' };

  const mutation = `
    mutation IssueDelete($id: String!) {
      issueDelete(id: $id) { success }
    }
  `;

  const result = await graphql(mutation, creds, { id: params.issueId });
  if (!result.success) return result;

  return { success: true, data: { deleted: true, id: params.issueId } };
}

async function getIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueId) return { success: false, error: 'issueId is required' };

  const query = `
    query Issue($id: String!) {
      issue(id: $id) {
        id identifier title description url
        state { id name }
        priority priorityLabel
        assignee { id name email }
        team { id name }
        labels { nodes { id name } }
        createdAt updatedAt
      }
    }
  `;

  const result = await graphql(query, creds, { id: params.issueId });
  if (!result.success) return result;

  return { success: true, data: result.data?.issue };
}

async function getAllIssues(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 250 : (params.limit || 50);

  const query = `
    query Issues($first: Int!, $after: String) {
      issues(first: $first, after: $after) {
        nodes {
          id identifier title url
          state { name }
          priority priorityLabel
          assignee { name }
          team { name }
          createdAt updatedAt
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  `;

  if (!params.returnAll) {
    const result = await graphql(query, creds, { first: limit });
    if (!result.success) return result;
    return { success: true, data: result.data?.issues?.nodes || [] };
  }

  // Paginate all
  const allIssues: any[] = [];
  let cursor: string | null = null;
  let pages = 0;

  while (pages < 50) {
    const vars: any = { first: 250 };
    if (cursor) vars.after = cursor;

    const result = await graphql(query, creds, vars);
    if (!result.success) return result;

    const nodes = result.data?.issues?.nodes || [];
    allIssues.push(...nodes);

    const pageInfo = result.data?.issues?.pageInfo;
    if (!pageInfo?.hasNextPage) break;
    cursor = pageInfo.endCursor;
    pages++;
  }

  return { success: true, data: allIssues, meta: { total: allIssues.length } };
}

async function updateIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueId) return { success: false, error: 'issueId is required' };

  const fields = params.updateFields || {};
  if (Object.keys(fields).length === 0) return { success: false, error: 'At least one update field is required' };

  const input: any = {};
  if (fields.title) input.title = fields.title;
  if (fields.description) input.description = fields.description;
  if (fields.assigneeId) input.assigneeId = fields.assigneeId;
  if (fields.priorityId !== undefined) input.priority = fields.priorityId;
  if (fields.stateId) input.stateId = fields.stateId;
  if (fields.teamId) input.teamId = fields.teamId;

  const mutation = `
    mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
      issueUpdate(id: $id, input: $input) {
        success
        issue {
          id identifier title url state { name } priority assignee { name }
        }
      }
    }
  `;

  const result = await graphql(mutation, creds, { id: params.issueId, input });
  if (!result.success) return result;

  return { success: true, data: result.data?.issueUpdate?.issue || result.data?.issueUpdate };
}

async function addLink(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueId) return { success: false, error: 'issueId is required' };
  if (!params.link) return { success: false, error: 'link URL is required' };

  const mutation = `
    mutation AttachmentLinkURL($issueId: String!, $url: String!) {
      attachmentLinkURL(issueId: $issueId, url: $url) {
        success
        attachment { id url }
      }
    }
  `;

  const result = await graphql(mutation, creds, { issueId: params.issueId, url: params.link });
  if (!result.success) return result;

  return { success: true, data: result.data?.attachmentLinkURL };
}

// ============================================================================
// COMMENT OPERATIONS
// ============================================================================

async function addComment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueId) return { success: false, error: 'issueId is required' };
  if (!params.comment) return { success: false, error: 'comment is required' };

  const additional = params.additionalFields || {};
  const input: any = {
    issueId: params.issueId,
    body: params.comment,
  };
  if (additional.parentId) input.parentId = additional.parentId;

  const mutation = `
    mutation CommentCreate($input: CommentCreateInput!) {
      commentCreate(input: $input) {
        success
        comment { id body createdAt user { name } }
      }
    }
  `;

  const result = await graphql(mutation, creds, { input });
  if (!result.success) return result;

  return { success: true, data: result.data?.commentCreate?.comment || result.data?.commentCreate };
}

// ============================================================================
// TRIGGER: PROCESS WEBHOOK
// ============================================================================

async function processWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  return {
    success: true,
    data: {
      action: body.action,
      type: body.type,
      data: body.data,
      url: body.url,
      createdAt: body.createdAt,
      organizationId: body.organizationId,
      payload: body,
    },
    meta: { type: 'trigger', event: `${body.type}.${body.action}` },
  };
}
