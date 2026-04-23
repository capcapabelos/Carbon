// lib/executors/services/github.executor.ts
// ============================================================================
// GitHub Executor — issues, files, repositories, releases, users
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GH_API = 'https://api.github.com';
// Safety net on the pagination loop — ~100k items at the current
// 100-per-page GitHub cap before we bail out.  Real org / repo
// workflows never come close to this; the cap only guards against
// runaway loops (e.g. a server bug that never returns a short page).
const GH_MAX_PAGINATE_ITEMS = 100_000;

export const githubExecutor: ServiceExecutor = {
  name: 'GitHub',

  supportedOperations: [
    'issue:create', 'issue:createComment', 'issue:edit', 'issue:get', 'issue:lock',
    'file:create', 'file:delete', 'file:edit', 'file:get', 'file:list',
    'repository:get', 'repository:getIssues', 'repository:getPullRequests',
    'release:create', 'release:delete', 'release:get', 'release:getAll',
    'user:getRepositories', 'user:getUserIssues',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const owner = parameters.owner || '';
    const repo = parameters.repository || '';

    switch (opKey) {
      // Issues
      case 'issue:create':        return await createIssue(owner, repo, parameters, credentials);
      case 'issue:createComment': return await ghFetch('POST', `/repos/${owner}/${repo}/issues/${parameters.issueNumber}/comments`, credentials, { body: parameters.body });
      case 'issue:edit':          return await ghFetch('PATCH', `/repos/${owner}/${repo}/issues/${parameters.issueNumber}`, credentials, parameters.editFields || {});
      case 'issue:get':           return await ghFetch('GET', `/repos/${owner}/${repo}/issues/${parameters.issueNumber}`, credentials);
      case 'issue:lock':          return await ghFetch('PUT', `/repos/${owner}/${repo}/issues/${parameters.issueNumber}/lock`, credentials);

      // Files
      case 'file:create': return await createOrEditFile('PUT', owner, repo, parameters, credentials);
      case 'file:edit':   return await createOrEditFile('PUT', owner, repo, parameters, credentials);
      case 'file:delete': return await deleteFile(owner, repo, parameters, credentials);
      case 'file:get':    return await ghFetch('GET', `/repos/${owner}/${repo}/contents/${encPath(parameters.filePath)}`, credentials);
      case 'file:list':   return await ghFetch('GET', `/repos/${owner}/${repo}/contents/${encPath(parameters.filePath)}`, credentials);

      // Repository
      case 'repository:get':             return await ghFetch('GET', `/repos/${owner}/${repo}`, credentials);
      case 'repository:getIssues':       return await ghPaginate(`/repos/${owner}/${repo}/issues`, parameters, credentials);
      case 'repository:getPullRequests': return await ghPaginate(`/repos/${owner}/${repo}/pulls`, parameters, credentials);

      // Releases
      case 'release:create': return await createRelease(owner, repo, parameters, credentials);
      case 'release:delete': return await ghFetch('DELETE', `/repos/${owner}/${repo}/releases/${parameters.release_id}`, credentials);
      case 'release:get':    return await ghFetch('GET', `/repos/${owner}/${repo}/releases/${parameters.release_id}`, credentials);
      case 'release:getAll': return await ghPaginate(`/repos/${owner}/${repo}/releases`, parameters, credentials);

      // Users
      case 'user:getRepositories': return await ghPaginate('/user/repos', parameters, credentials);
      case 'user:getUserIssues':   return await ghPaginate('/issues', parameters, credentials);

      default:
        return { success: false, error: `GitHub: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await ghFetch('GET', '/user', credentials);
      return res.success ? { success: true } : res;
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

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

function encPath(p: string): string {
  return (p || '').split('/').map(encodeURIComponent).join('/');
}

async function ghFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GH_API}${path}`, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { success: true } };

    const data = await res.json();
    if (!res.ok) return { success: false, error: `GitHub ${res.status}: ${data?.message || JSON.stringify(data)}` };
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `GitHub request failed: ${error.message}` };
  }
}

async function ghPaginate(path: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // When returnAll is true we iterate until GitHub returns a short
  // page (the canonical end-of-data signal), bounded only by the
  // global safety cap — the previous 1000-item clamp silently
  // truncated large repos (e.g. >1000 issues, PRs or releases).
  const returnAll = Boolean(params.returnAll);
  const requestedLimit = returnAll ? GH_MAX_PAGINATE_ITEMS : (params.limit || 50);

  const allItems: any[] = [];
  let page = 1;
  const filters = params.filters || {};

  const qs = Object.entries(filters)
    .filter(([_, v]) => v !== '' && v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

  while (allItems.length < requestedLimit) {
    const perPage = Math.min(100, requestedLimit - allItems.length);
    const sep = qs ? `&${qs}` : '';
    const result = await ghFetch('GET', `${path}?per_page=${perPage}&page=${page}${sep}`, creds);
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

async function createIssue(owner: string, repo: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };
  const additional = params.additionalFields || {};
  const body: any = { title: params.title };
  if (params.body) body.body = params.body;
  if (additional.labels) body.labels = additional.labels.split(',').map((l: string) => l.trim());
  if (additional.assignees) body.assignees = additional.assignees.split(',').map((a: string) => a.trim());
  return ghFetch('POST', `/repos/${owner}/${repo}/issues`, creds, body);
}

async function createOrEditFile(method: string, owner: string, repo: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.filePath || !params.commitMessage) return { success: false, error: 'filePath and commitMessage are required' };
  const content = Buffer.from(params.fileContent || '').toString('base64');
  const body: any = { message: params.commitMessage, content };

  // For edit, need to get SHA first
  if (params.operation === 'edit' || method === 'PUT') {
    const existing = await ghFetch('GET', `/repos/${owner}/${repo}/contents/${encPath(params.filePath)}`, creds);
    if (existing.success && existing.data?.sha) body.sha = existing.data.sha;
  }

  return ghFetch('PUT', `/repos/${owner}/${repo}/contents/${encPath(params.filePath)}`, creds, body);
}

async function deleteFile(owner: string, repo: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.filePath || !params.commitMessage) return { success: false, error: 'filePath and commitMessage are required' };

  const existing = await ghFetch('GET', `/repos/${owner}/${repo}/contents/${encPath(params.filePath)}`, creds);
  if (!existing.success) return existing;

  return ghFetch('DELETE', `/repos/${owner}/${repo}/contents/${encPath(params.filePath)}`, creds, {
    message: params.commitMessage,
    sha: existing.data?.sha,
  });
}

async function createRelease(owner: string, repo: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.releaseTag) return { success: false, error: 'releaseTag is required' };
  const additional = params.additionalFields || {};
  const body: any = { tag_name: params.releaseTag };
  if (additional.name) body.name = additional.name;
  if (additional.body) body.body = additional.body;
  if (additional.draft !== undefined) body.draft = additional.draft;
  if (additional.prerelease !== undefined) body.prerelease = additional.prerelease;
  return ghFetch('POST', `/repos/${owner}/${repo}/releases`, creds, body);
}
