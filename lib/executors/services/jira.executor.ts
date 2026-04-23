// lib/executors/services/jira.executor.ts
// ============================================================================
// Jira Software Executor — issues, comments, attachments, users + trigger
// Supports Cloud, Server, and Server PAT authentication.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const jiraExecutor: ServiceExecutor = {
  name: 'Jira Software',

  supportedOperations: [
    // Issues
    'issue:create', 'issue:delete', 'issue:get', 'issue:getAll', 'issue:update',
    'issue:changelog', 'issue:notify', 'issue:transitions',
    // Attachments
    'issueAttachment:add', 'issueAttachment:get', 'issueAttachment:getAll', 'issueAttachment:remove',
    // Comments
    'issueComment:add', 'issueComment:get', 'issueComment:getAll', 'issueComment:remove', 'issueComment:update',
    // Users
    'user:create', 'user:delete', 'user:get',
    // Trigger
    'trigger:webhook',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Issues ──
      case 'issue:create':      return await createIssue(parameters, credentials);
      case 'issue:delete':      return await deleteIssue(parameters, credentials);
      case 'issue:get':         return await getIssue(parameters, credentials);
      case 'issue:getAll':      return await getAllIssues(parameters, credentials);
      case 'issue:update':      return await updateIssue(parameters, credentials);
      case 'issue:changelog':   return await getChangelog(parameters, credentials);
      case 'issue:notify':      return await notifyIssue(parameters, credentials);
      case 'issue:transitions': return await getTransitions(parameters, credentials);

      // ── Attachments ──
      case 'issueAttachment:add':    return await addAttachment(parameters, credentials);
      case 'issueAttachment:get':    return await getAttachment(parameters, credentials);
      case 'issueAttachment:getAll': return await getAllAttachments(parameters, credentials);
      case 'issueAttachment:remove': return await removeAttachment(parameters, credentials);

      // ── Comments ──
      case 'issueComment:add':    return await addComment(parameters, credentials);
      case 'issueComment:get':    return await getComment(parameters, credentials);
      case 'issueComment:getAll': return await getAllComments(parameters, credentials);
      case 'issueComment:remove': return await removeComment(parameters, credentials);
      case 'issueComment:update': return await updateComment(parameters, credentials);

      // ── Users ──
      case 'user:create': return await createUser(parameters, credentials);
      case 'user:delete': return await deleteUser(parameters, credentials);
      case 'user:get':    return await getUser(parameters, credentials);

      // ── Trigger ──
      case 'trigger:webhook': return await processWebhook(parameters);

      default:
        return { success: false, error: `Jira: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${getBaseUrl(credentials)}/rest/api/2/myself`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Jira API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const url = (creds.domain || creds.baseUrl || creds.url || '').replace(/\/+$/, '');
  return url;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };

  if (creds.personalAccessToken || creds.pat) {
    // Server PAT
    headers['Authorization'] = `Bearer ${creds.personalAccessToken || creds.pat}`;
  } else if (creds.email && creds.apiToken) {
    // Cloud: email + API token
    const encoded = Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  } else if (creds.username && creds.password) {
    // Server: username + password
    const encoded = Buffer.from(`${creds.username}:${creds.password}`).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  } else if (creds.accessToken) {
    headers['Authorization'] = `Bearer ${creds.accessToken}`;
  }

  return headers;
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const base = getBaseUrl(creds);
    if (!base) return { success: false, error: 'Jira domain/baseUrl is required in credentials' };

    const res = await retryFetch(`${base}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const errors = data?.errorMessages?.join(', ') || data?.errors ? JSON.stringify(data.errors) : '';
      const msg = errors || data?.message || JSON.stringify(data);
      return { success: false, error: `Jira API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Jira request failed: ${error.message}` };
  }
}

// ============================================================================
// ISSUE OPERATIONS
// ============================================================================

async function createIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.project) return { success: false, error: 'project is required' };
  if (!params.issueType) return { success: false, error: 'issueType is required' };
  if (!params.summary) return { success: false, error: 'summary is required' };

  const additional = params.additionalFields || {};
  const fields: any = {
    project: { key: params.project },
    issuetype: { id: params.issueType },
    summary: params.summary,
  };

  if (additional.description) fields.description = additional.description;
  if (additional.assignee) fields.assignee = { accountId: additional.assignee };
  if (additional.reporter) fields.reporter = { accountId: additional.reporter };
  if (additional.priority) fields.priority = { id: additional.priority };
  if (additional.labels) fields.labels = additional.labels.split(',').map((l: string) => l.trim());
  if (additional.parentIssueKey) fields.parent = { key: additional.parentIssueKey };

  return apiCall('POST', '/rest/api/2/issue', creds, { fields });
}

async function deleteIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  return apiCall('DELETE', `/rest/api/2/issue/${params.issueKey}`, creds);
}

async function getIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  return apiCall('GET', `/rest/api/2/issue/${params.issueKey}`, creds);
}

async function getAllIssues(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const options = params.options || {};
  const jql = options.jql || '';
  const fields = options.fields || '*navigable';
  const expand = options.expand || '';
  const limit = params.returnAll ? 100 : (params.limit || 50);

  const body: any = {
    jql,
    fields: fields.split(',').map((f: string) => f.trim()),
    maxResults: limit,
    startAt: 0,
  };
  if (expand) body.expand = expand.split(',').map((e: string) => e.trim());

  if (params.returnAll) {
    const allIssues: any[] = [];
    let startAt = 0;
    let pages = 0;

    while (pages < 100) {
      body.startAt = startAt;
      const result = await apiCall('POST', '/rest/api/2/search', creds, body);
      if (!result.success) return result;

      const issues = result.data?.issues || [];
      allIssues.push(...issues);

      if (startAt + issues.length >= (result.data?.total || 0)) break;
      startAt += issues.length;
      pages++;
    }

    return { success: true, data: allIssues, meta: { total: allIssues.length } };
  }

  return apiCall('POST', '/rest/api/2/search', creds, body);
}

async function updateIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };

  const updateFields = params.updateFields || {};
  if (Object.keys(updateFields).length === 0) return { success: false, error: 'At least one update field is required' };

  const fields: any = {};
  if (updateFields.summary) fields.summary = updateFields.summary;
  if (updateFields.description) fields.description = updateFields.description;
  if (updateFields.assignee) fields.assignee = { accountId: updateFields.assignee };
  if (updateFields.priority) fields.priority = { id: updateFields.priority };
  if (updateFields.labels) fields.labels = updateFields.labels.split(',').map((l: string) => l.trim());

  // Handle status transition separately
  if (updateFields.statusId) {
    await apiCall('POST', `/rest/api/2/issue/${params.issueKey}/transitions`, creds, {
      transition: { id: updateFields.statusId },
    });
  }

  if (Object.keys(fields).length > 0) {
    return apiCall('PUT', `/rest/api/2/issue/${params.issueKey}`, creds, { fields });
  }

  return { success: true, data: { updated: true } };
}

async function getChangelog(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  return apiCall('GET', `/rest/api/2/issue/${params.issueKey}/changelog`, creds);
}

async function notifyIssue(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  return apiCall('POST', `/rest/api/2/issue/${params.issueKey}/notify`, creds, params.notification || {});
}

async function getTransitions(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  return apiCall('GET', `/rest/api/2/issue/${params.issueKey}/transitions`, creds);
}

// ============================================================================
// ATTACHMENT OPERATIONS
// ============================================================================

async function addAttachment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  // Attachment upload requires multipart — the binary data should come from the runtime
  return { success: false, error: 'Binary attachment upload requires runtime binary handling — pass binaryContent in parameters' };
}

async function getAttachment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.attachmentId) return { success: false, error: 'attachmentId is required' };
  return apiCall('GET', `/rest/api/2/attachment/${params.attachmentId}`, creds);
}

async function getAllAttachments(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  const result = await apiCall('GET', `/rest/api/2/issue/${params.issueKey}?fields=attachment`, creds);
  if (!result.success) return result;

  const attachments = result.data?.fields?.attachment || [];
  const limit = params.returnAll ? attachments.length : (params.limit || 50);

  return { success: true, data: attachments.slice(0, limit) };
}

async function removeAttachment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.attachmentId) return { success: false, error: 'attachmentId is required' };
  return apiCall('DELETE', `/rest/api/2/attachment/${params.attachmentId}`, creds);
}

// ============================================================================
// COMMENT OPERATIONS
// ============================================================================

async function addComment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  if (!params.comment) return { success: false, error: 'comment is required' };
  return apiCall('POST', `/rest/api/2/issue/${params.issueKey}/comment`, creds, { body: params.comment });
}

async function getComment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey || !params.commentId) return { success: false, error: 'issueKey and commentId are required' };
  return apiCall('GET', `/rest/api/2/issue/${params.issueKey}/comment/${params.commentId}`, creds);
}

async function getAllComments(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey) return { success: false, error: 'issueKey is required' };
  const limit = params.returnAll ? 5000 : (params.limit || 50);
  return apiCall('GET', `/rest/api/2/issue/${params.issueKey}/comment?maxResults=${limit}`, creds);
}

async function removeComment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey || !params.commentId) return { success: false, error: 'issueKey and commentId are required' };
  return apiCall('DELETE', `/rest/api/2/issue/${params.issueKey}/comment/${params.commentId}`, creds);
}

async function updateComment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.issueKey || !params.commentId) return { success: false, error: 'issueKey and commentId are required' };
  if (!params.comment) return { success: false, error: 'comment is required' };
  return apiCall('PUT', `/rest/api/2/issue/${params.issueKey}/comment/${params.commentId}`, creds, { body: params.comment });
}

// ============================================================================
// USER OPERATIONS
// ============================================================================

async function createUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.emailAddress) return { success: false, error: 'emailAddress is required' };
  if (!params.displayName) return { success: false, error: 'displayName is required' };

  return apiCall('POST', '/rest/api/2/user', creds, {
    name: params.username,
    emailAddress: params.emailAddress,
    displayName: params.displayName,
  });
}

async function deleteUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.accountId) return { success: false, error: 'accountId is required' };
  return apiCall('DELETE', `/rest/api/2/user?accountId=${params.accountId}`, creds);
}

async function getUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.accountId) return { success: false, error: 'accountId is required' };
  return apiCall('GET', `/rest/api/2/user?accountId=${params.accountId}`, creds);
}

// ============================================================================
// TRIGGER: PROCESS WEBHOOK
// ============================================================================

async function processWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  return {
    success: true,
    data: {
      webhookEvent: body.webhookEvent,
      timestamp: body.timestamp,
      issue: body.issue,
      comment: body.comment,
      user: body.user,
      changelog: body.changelog,
      payload: body,
    },
    meta: { type: 'trigger', event: body.webhookEvent },
  };
}
