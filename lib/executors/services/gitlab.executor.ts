// lib/executors/services/gitlab.executor.ts
// ============================================================================
// GitLab Executor — issues, files, repositories, releases, users
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

// Safety net on the pagination loop — ~100k items at GitLab's
// 100-per-page cap before we bail out.  Real projects never come
// close; the cap only guards against runaway loops (e.g. a bug that
// never returns a short page).
const GL_MAX_PAGINATE_ITEMS = 100_000;

export const gitlabExecutor: ServiceExecutor = {
  name: 'GitLab',

  supportedOperations: [
    'issue:create', 'issue:createComment', 'issue:edit', 'issue:get', 'issue:lock',
    'file:create', 'file:delete', 'file:edit', 'file:get', 'file:list',
    'repository:get', 'repository:getIssues',
    'release:create', 'release:delete', 'release:get', 'release:getAll', 'release:update',
    'user:getRepositories',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const projectPath = encodeURIComponent(`${parameters.owner}/${parameters.repository}`);

    switch (opKey) {
      // Issues
      case 'issue:create':        return await createIssue(projectPath, parameters, credentials);
      case 'issue:createComment': return await glFetch('POST', `/projects/${projectPath}/issues/${parameters.issueNumber}/notes`, credentials, { body: parameters.body });
      case 'issue:edit':          return await glFetch('PUT', `/projects/${projectPath}/issues/${parameters.issueNumber}`, credentials, parameters.editFields || {});
      case 'issue:get':           return await glFetch('GET', `/projects/${projectPath}/issues/${parameters.issueNumber}`, credentials);
      case 'issue:lock':          return await glFetch('PUT', `/projects/${projectPath}/issues/${parameters.issueNumber}`, credentials, { discussion_locked: true });

      // Files
      case 'file:create': return await createFile(projectPath, parameters, credentials);
      case 'file:edit':   return await editFile(projectPath, parameters, credentials);
      case 'file:delete': return await glFetch('DELETE', `/projects/${projectPath}/repository/files/${encPath(parameters.filePath)}`, credentials, { branch: parameters.branch || 'main', commit_message: parameters.commitMessage });
      case 'file:get':    return await glFetch('GET', `/projects/${projectPath}/repository/files/${encPath(parameters.filePath)}?ref=main`, credentials);
      case 'file:list':   return await glPaginate(`/projects/${projectPath}/repository/tree`, parameters, credentials, { path: parameters.filePath || '' });

      // Repository
      case 'repository:get':       return await glFetch('GET', `/projects/${projectPath}`, credentials);
      case 'repository:getIssues': return await glPaginate(`/projects/${projectPath}/issues`, parameters, credentials, parameters.filters || {});

      // Releases
      case 'release:create': return await createRelease(projectPath, parameters, credentials);
      case 'release:delete': return await glFetch('DELETE', `/projects/${enc(parameters.projectId)}/releases/${enc(parameters.tag_name)}`, credentials);
      case 'release:get':    return await glFetch('GET', `/projects/${enc(parameters.projectId)}/releases/${enc(parameters.tag_name)}`, credentials);
      case 'release:getAll': return await glPaginate(`/projects/${enc(parameters.projectId)}/releases`, parameters, credentials);
      case 'release:update': return await glFetch('PUT', `/projects/${enc(parameters.projectId)}/releases/${enc(parameters.tag_name)}`, credentials, parameters.additionalFields || {});

      // Users
      case 'user:getRepositories': return await glPaginate('/projects', parameters, credentials, { membership: true });

      default:
        return { success: false, error: `GitLab: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await glFetch('GET', '/user', credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const base = (creds.baseUrl || creds.url || 'https://gitlab.com').replace(/\/+$/, '');
  return `${base}/api/v4`;
}

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function glHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'PRIVATE-TOKEN': getToken(creds),
    'Content-Type': 'application/json',
  };
}

function enc(s: string): string {
  return encodeURIComponent(s || '');
}

function encPath(p: string): string {
  return encodeURIComponent(p || '');
}

async function glFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${getBaseUrl(creds)}${path}`, {
      method,
      headers: glHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { success: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.error || JSON.stringify(data);
      return { success: false, error: `GitLab ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `GitLab request failed: ${error.message}` };
  }
}

async function glPaginate(path: string, params: Record<string, any>, creds: ResolvedCredentials, extra?: Record<string, any>): Promise<ExecuteResponse> {
  // When returnAll is true we iterate until GitLab returns a short
  // page (the canonical end-of-data signal), bounded only by the
  // global safety cap — the previous 1000-item clamp silently
  // truncated large projects (e.g. >1000 issues, MRs or releases).
  const returnAll = Boolean(params.returnAll);
  const requestedLimit = returnAll ? GL_MAX_PAGINATE_ITEMS : (params.limit || 20);

  const allItems: any[] = [];
  let page = 1;

  const qs = Object.entries(extra || {})
    .filter(([_, v]) => v !== '' && v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

  while (allItems.length < requestedLimit) {
    const perPage = Math.min(100, requestedLimit - allItems.length);
    const sep = qs ? `&${qs}` : '';
    const result = await glFetch('GET', `${path}?per_page=${perPage}&page=${page}${sep}`, creds);
    if (!result.success) return result;

    const items = Array.isArray(result.data) ? result.data : [];
    allItems.push(...items);
    // End-of-data: a short page (fewer than requested).  Also stop
    // when the user explicitly asked for a finite page (no returnAll).
    if (items.length < perPage || !returnAll) break;
    page++;
  }

  const data = returnAll ? allItems : allItems.slice(0, requestedLimit);
  return {
    success: true,
    data,
    meta: {
      total: data.length,
      truncated: !returnAll && allItems.length >= requestedLimit,
    },
  };
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function createIssue(projectPath: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };
  const body: any = { title: params.title };
  if (params.body) body.description = params.body;
  if (params.due_date) body.due_date = params.due_date;
  if (params.labels) body.labels = params.labels;
  return glFetch('POST', `/projects/${projectPath}/issues`, creds, body);
}

async function createFile(projectPath: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.filePath || !params.commitMessage) return { success: false, error: 'filePath and commitMessage are required' };
  return glFetch('POST', `/projects/${projectPath}/repository/files/${encPath(params.filePath)}`, creds, {
    branch: params.branch || 'main',
    content: params.fileContent || '',
    commit_message: params.commitMessage,
  });
}

async function editFile(projectPath: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.filePath || !params.commitMessage) return { success: false, error: 'filePath and commitMessage are required' };
  return glFetch('PUT', `/projects/${projectPath}/repository/files/${encPath(params.filePath)}`, creds, {
    branch: params.branch || 'main',
    content: params.fileContent || '',
    commit_message: params.commitMessage,
  });
}

async function createRelease(projectPath: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.releaseTag) return { success: false, error: 'releaseTag is required' };
  const additional = params.additionalFields || {};
  const body: any = { tag_name: params.releaseTag };
  if (additional.name) body.name = additional.name;
  if (additional.description) body.description = additional.description;
  if (additional.ref) body.ref = additional.ref;
  return glFetch('POST', `/projects/${projectPath}/releases`, creds, body);
}
