// lib/executors/services/notion.executor.ts
// ============================================================================
// Notion Executor — blocks, databases, pages, users + polling trigger
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

export const notionExecutor: ServiceExecutor = {
  name: 'Notion',

  supportedOperations: [
    'block:append', 'block:getAll',
    'database:get', 'database:getAll', 'database:search',
    'databasePage:create', 'databasePage:get', 'databasePage:getAll', 'databasePage:update',
    'page:archive', 'page:create', 'page:search',
    'user:get', 'user:getAll',
    'trigger:pageAddedToDatabase', 'trigger:pagedUpdatedInDatabase',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'block:append':   return await appendBlock(parameters, credentials);
      case 'block:getAll':   return await getBlockChildren(parameters, credentials);

      case 'database:get':    return await getDatabase(parameters, credentials);
      case 'database:getAll': return await getAllDatabases(parameters, credentials);
      case 'database:search': return await searchDatabases(parameters, credentials);

      case 'databasePage:create': return await createDatabasePage(parameters, credentials);
      case 'databasePage:get':    return await getPage(parameters, credentials);
      case 'databasePage:getAll': return await queryDatabase(parameters, credentials);
      case 'databasePage:update': return await updatePage(parameters, credentials);

      case 'page:archive': return await archivePage(parameters, credentials);
      case 'page:create':  return await createPage(parameters, credentials);
      case 'page:search':  return await searchPages(parameters, credentials);

      case 'user:get':    return await getUser(parameters, credentials);
      case 'user:getAll': return await getAllUsers(parameters, credentials);

      case 'trigger:pageAddedToDatabase':
      case 'trigger:pagedUpdatedInDatabase':
        return await pollDatabase(parameters, credentials, operation);

      default:
        return { success: false, error: `Notion: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await notionFetch('GET', '/users/me', credentials);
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

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
    'Notion-Version': NOTION_VERSION,
  };
}

async function notionFetch(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${NOTION_API}${path}`, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.code || JSON.stringify(data);
      return { success: false, error: `Notion API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Notion request failed: ${error.message}` };
  }
}

async function paginateNotion(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allResults: any[] = [];
  let startCursor: string | undefined;
  let pages = 0;

  while (pages < maxPages) {
    const reqBody = { ...(body || {}), page_size: 100 };
    if (startCursor) reqBody.start_cursor = startCursor;

    const result = method === 'POST'
      ? await notionFetch('POST', path, creds, reqBody)
      : await notionFetch('GET', `${path}?page_size=100${startCursor ? `&start_cursor=${startCursor}` : ''}`, creds);

    if (!result.success) return result;

    const items = result.data?.results || [];
    allResults.push(...items);

    if (!result.data?.has_more) break;
    startCursor = result.data?.next_cursor;
    pages++;
  }

  return { success: true, data: allResults, meta: { total: allResults.length } };
}

// ============================================================================
// BLOCK OPERATIONS
// ============================================================================

async function appendBlock(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.blockId) return { success: false, error: 'blockId is required' };

  const blockType = params.blockType || 'paragraph';

  let children: any[];
  if (blockType === 'divider') {
    children = [{ object: 'block', type: 'divider', divider: {} }];
  } else {
    const richText = [{ type: 'text', text: { content: params.textContent || '' } }];
    children = [{
      object: 'block',
      type: blockType,
      [blockType]: blockType === 'to_do'
        ? { rich_text: richText, checked: false }
        : blockType === 'code'
          ? { rich_text: richText, language: 'plain text' }
          : { rich_text: richText },
    }];
  }

  return notionFetch('PATCH', `/blocks/${params.blockId}/children`, creds, { children });
}

async function getBlockChildren(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.blockId) return { success: false, error: 'blockId is required' };

  if (params.returnAll) {
    return paginateNotion('GET', `/blocks/${params.blockId}/children`, creds);
  }

  const limit = params.limit || 50;
  const result = await notionFetch('GET', `/blocks/${params.blockId}/children?page_size=${limit}`, creds);
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

// ============================================================================
// DATABASE OPERATIONS
// ============================================================================

async function getDatabase(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.databaseId) return { success: false, error: 'databaseId is required' };
  return notionFetch('GET', `/databases/${params.databaseId}`, creds);
}

async function getAllDatabases(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body = { filter: { value: 'database', property: 'object' } };

  if (params.returnAll) return paginateNotion('POST', '/search', creds, body);

  const limit = params.limit || 50;
  const result = await notionFetch('POST', '/search', creds, { ...body, page_size: limit });
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

async function searchDatabases(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: any = { filter: { value: 'database', property: 'object' } };
  if (params.text) body.query = params.text;

  const result = await notionFetch('POST', '/search', creds, body);
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

// ============================================================================
// DATABASE PAGE OPERATIONS
// ============================================================================

async function createDatabasePage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.databaseId) return { success: false, error: 'databaseId is required' };

  const body: any = {
    parent: { database_id: params.databaseId },
    properties: {},
  };

  // Title property
  if (params.title) {
    body.properties.Name = {
      title: [{ text: { content: params.title } }],
    };
  }

  // Icon/Cover from options
  const options = params.options || {};
  if (options.icon) {
    body.icon = options.iconType === 'external'
      ? { type: 'external', external: { url: options.icon } }
      : { type: 'emoji', emoji: options.icon };
  }
  if (options.coverUrl) {
    body.cover = { type: 'external', external: { url: options.coverUrl } };
  }

  return notionFetch('POST', '/pages', creds, body);
}

async function getPage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.pageId) return { success: false, error: 'pageId is required' };
  return notionFetch('GET', `/pages/${params.pageId}`, creds);
}

async function queryDatabase(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.databaseId) return { success: false, error: 'databaseId is required' };

  const body: any = {};
  const filters = params.filters || {};

  if (filters.filterJson) {
    try {
      body.filter = typeof filters.filterJson === 'string' ? JSON.parse(filters.filterJson) : filters.filterJson;
    } catch { /* ignore invalid JSON */ }
  }

  if (filters.sortProperty) {
    body.sorts = [{
      property: filters.sortProperty,
      direction: filters.sortDirection || 'descending',
    }];
  }

  if (params.returnAll) return paginateNotion('POST', `/databases/${params.databaseId}/query`, creds, body);

  const limit = params.limit || 50;
  const result = await notionFetch('POST', `/databases/${params.databaseId}/query`, creds, { ...body, page_size: limit });
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

async function updatePage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.pageId) return { success: false, error: 'pageId is required' };

  const body: any = { properties: {} };
  const options = params.options || {};

  if (params.title) {
    body.properties.Name = { title: [{ text: { content: params.title } }] };
  }
  if (options.icon) {
    body.icon = options.iconType === 'external'
      ? { type: 'external', external: { url: options.icon } }
      : { type: 'emoji', emoji: options.icon };
  }
  if (options.coverUrl) {
    body.cover = { type: 'external', external: { url: options.coverUrl } };
  }

  return notionFetch('PATCH', `/pages/${params.pageId}`, creds, body);
}

// ============================================================================
// PAGE OPERATIONS
// ============================================================================

async function archivePage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.pageId) return { success: false, error: 'pageId is required' };
  return notionFetch('PATCH', `/pages/${params.pageId}`, creds, { archived: true });
}

async function createPage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };

  const body: any = {
    parent: params.databaseId
      ? { database_id: params.databaseId }
      : { page_id: params.pageId || '' },
    properties: {
      title: { title: [{ text: { content: params.title } }] },
    },
  };

  return notionFetch('POST', '/pages', creds, body);
}

async function searchPages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: any = { filter: { value: 'page', property: 'object' } };
  if (params.text) body.query = params.text;

  const result = await notionFetch('POST', '/search', creds, body);
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

// ============================================================================
// USER OPERATIONS
// ============================================================================

async function getUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.userId) return { success: false, error: 'userId is required' };
  return notionFetch('GET', `/users/${params.userId}`, creds);
}

async function getAllUsers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (params.returnAll) return paginateNotion('GET', '/users', creds);

  const limit = params.limit || 50;
  const result = await notionFetch('GET', `/users?page_size=${limit}`, creds);
  if (!result.success) return result;
  return { success: true, data: result.data?.results || [] };
}

// ============================================================================
// TRIGGER: POLLING
// ============================================================================

async function pollDatabase(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  event: string,
): Promise<ExecuteResponse> {
  if (!params.databaseId) return { success: false, error: 'databaseId is required' };

  const isNew = event === 'pageAddedToDatabase';
  const sortProp = isNew ? 'created_time' : 'last_edited_time';

  const body: any = {
    sorts: [{ timestamp: sortProp, direction: 'descending' }],
    page_size: 100,
  };

  // If we have a lastTimestamp from previous poll, filter for newer items
  if (params.lastTimestamp) {
    body.filter = {
      timestamp: sortProp,
      [sortProp]: { after: params.lastTimestamp },
    };
  }

  const result = await notionFetch('POST', `/databases/${params.databaseId}/query`, creds, body);
  if (!result.success) return result;

  const pages = result.data?.results || [];
  const latestTs = pages.length > 0 ? pages[0][sortProp] : params.lastTimestamp;

  return {
    success: true,
    data: pages,
    meta: {
      type: 'trigger',
      event,
      count: pages.length,
      snapshot: { lastTimestamp: latestTs },
    },
  };
}