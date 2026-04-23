// lib/executors/services/microsoftToDo.executor.ts
// ============================================================================
// Microsoft To Do Executor — tasks, lists, linked resources via Graph API
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0/me/todo';

export const microsoftToDoExecutor: ServiceExecutor = {
  name: 'Microsoft To Do',

  supportedOperations: [
    'task:create', 'task:delete', 'task:get', 'task:getAll', 'task:update',
    'list:create', 'list:delete', 'list:get', 'list:getAll', 'list:update',
    'linkedResource:create', 'linkedResource:delete', 'linkedResource:get', 'linkedResource:getAll', 'linkedResource:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'task:create':  return await createTask(parameters, credentials);
      case 'task:delete':  return await deleteTask(parameters, credentials);
      case 'task:get':     return await getTask(parameters, credentials);
      case 'task:getAll':  return await getAllTasks(parameters, credentials);
      case 'task:update':  return await updateTask(parameters, credentials);

      case 'list:create':  return await createList(parameters, credentials);
      case 'list:delete':  return await deleteList(parameters, credentials);
      case 'list:get':     return await getList(parameters, credentials);
      case 'list:getAll':  return await getAllLists(parameters, credentials);
      case 'list:update':  return await updateList(parameters, credentials);

      case 'linkedResource:create':  return await createLinkedResource(parameters, credentials);
      case 'linkedResource:delete':  return await deleteLinkedResource(parameters, credentials);
      case 'linkedResource:get':     return await getLinkedResource(parameters, credentials);
      case 'linkedResource:getAll':  return await getAllLinkedResources(parameters, credentials);
      case 'linkedResource:update':  return await updateLinkedResource(parameters, credentials);

      default:
        return { success: false, error: `Microsoft To Do: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/lists?$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `To Do API returned ${res.status}` };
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
  return creds.accessToken || creds.token || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `To Do API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `To Do request failed: ${error.message}` };
  }
}

async function paginateOData(
  path: string,
  creds: ResolvedCredentials,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let url: string | null = `${GRAPH_API}${path}`;
  let pages = 0;

  while (url && pages < maxPages) {
    const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
    const data: any = await res.json();
    if (!res.ok) {
      return { success: false, error: `To Do API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    }
    if (data.value) allItems.push(...data.value);
    url = data['@odata.nextLink'] || null;
    pages++;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

function buildDateTime(dt: string): any {
  if (!dt) return undefined;
  return {
    dateTime: new Date(dt).toISOString(),
    timeZone: 'UTC',
  };
}

// ============================================================================
// TASK OPERATIONS
// ============================================================================

async function createTask(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId) return { success: false, error: 'taskListId is required' };
  if (!params.title) return { success: false, error: 'title is required' };

  const additional = params.additionalFields || {};
  const body: any = { title: params.title };

  if (additional.content) body.body = { content: additional.content, contentType: 'text' };
  if (additional.importance) body.importance = additional.importance;
  if (additional.status) body.status = additional.status;
  if (additional.dueDateTime) body.dueDateTime = buildDateTime(additional.dueDateTime);
  if (additional.reminderDateTime) {
    body.isReminderOn = true;
    body.reminderDateTime = buildDateTime(additional.reminderDateTime);
  }

  return apiCall('POST', `/lists/${params.taskListId}/tasks`, creds, body);
}

async function deleteTask(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId) return { success: false, error: 'taskListId and taskId are required' };
  return apiCall('DELETE', `/lists/${params.taskListId}/tasks/${params.taskId}`, creds);
}

async function getTask(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId) return { success: false, error: 'taskListId and taskId are required' };
  return apiCall('GET', `/lists/${params.taskListId}/tasks/${params.taskId}`, creds);
}

async function getAllTasks(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId) return { success: false, error: 'taskListId is required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/lists/${params.taskListId}/tasks`, creds);
  return apiCall('GET', `/lists/${params.taskListId}/tasks${qs}`, creds);
}

async function updateTask(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId) return { success: false, error: 'taskListId and taskId are required' };

  const fields = params.updateFields || {};
  const body: any = {};

  if (fields.title) body.title = fields.title;
  if (fields.content) body.body = { content: fields.content, contentType: 'text' };
  if (fields.importance) body.importance = fields.importance;
  if (fields.status) body.status = fields.status;
  if (fields.dueDateTime) body.dueDateTime = buildDateTime(fields.dueDateTime);
  if (fields.reminderDateTime) {
    body.isReminderOn = true;
    body.reminderDateTime = buildDateTime(fields.reminderDateTime);
  }

  if (Object.keys(body).length === 0) return { success: false, error: 'At least one update field is required' };

  return apiCall('PATCH', `/lists/${params.taskListId}/tasks/${params.taskId}`, creds, body);
}

// ============================================================================
// LIST OPERATIONS
// ============================================================================

async function createList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.displayName) return { success: false, error: 'displayName is required' };
  return apiCall('POST', '/lists', creds, { displayName: params.displayName });
}

async function deleteList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.listId) return { success: false, error: 'listId is required' };
  return apiCall('DELETE', `/lists/${params.listId}`, creds);
}

async function getList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.listId) return { success: false, error: 'listId is required' };
  return apiCall('GET', `/lists/${params.listId}`, creds);
}

async function getAllLists(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData('/lists', creds);
  return apiCall('GET', `/lists${qs}`, creds);
}

async function updateList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.listId) return { success: false, error: 'listId is required' };
  if (!params.displayName) return { success: false, error: 'displayName is required' };
  return apiCall('PATCH', `/lists/${params.listId}`, creds, { displayName: params.displayName });
}

// ============================================================================
// LINKED RESOURCE OPERATIONS
// ============================================================================

async function createLinkedResource(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId) return { success: false, error: 'taskListId and taskId are required' };
  if (!params.applicationName) return { success: false, error: 'applicationName is required' };

  const additional = params.additionalFields || {};
  const body: any = {
    applicationName: params.applicationName,
  };

  if (params.displayName) body.displayName = params.displayName;
  if (additional.externalId) body.externalId = additional.externalId;
  if (additional.webUrl) body.webUrl = additional.webUrl;

  return apiCall('POST', `/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources`, creds, body);
}

async function deleteLinkedResource(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId || !params.linkedResourceId) {
    return { success: false, error: 'taskListId, taskId, and linkedResourceId are required' };
  }
  return apiCall('DELETE', `/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources/${params.linkedResourceId}`, creds);
}

async function getLinkedResource(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId || !params.linkedResourceId) {
    return { success: false, error: 'taskListId, taskId, and linkedResourceId are required' };
  }
  return apiCall('GET', `/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources/${params.linkedResourceId}`, creds);
}

async function getAllLinkedResources(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId) return { success: false, error: 'taskListId and taskId are required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return paginateOData(`/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources`, creds);
  return apiCall('GET', `/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources${qs}`, creds);
}

async function updateLinkedResource(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.taskListId || !params.taskId || !params.linkedResourceId) {
    return { success: false, error: 'taskListId, taskId, and linkedResourceId are required' };
  }

  const fields = params.updateFields || {};
  const body: any = {};

  if (fields.applicationName) body.applicationName = fields.applicationName;
  if (fields.displayName) body.displayName = fields.displayName;
  if (fields.externalId) body.externalId = fields.externalId;
  if (fields.webUrl) body.webUrl = fields.webUrl;

  if (Object.keys(body).length === 0) return { success: false, error: 'At least one update field is required' };

  return apiCall('PATCH', `/lists/${params.taskListId}/tasks/${params.taskId}/linkedResources/${params.linkedResourceId}`, creds, body);
}
