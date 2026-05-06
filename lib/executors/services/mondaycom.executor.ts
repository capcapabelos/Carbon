// lib/executors/services/mondaycom.executor.ts
// ============================================================================
// Monday.com Executor — Boards, Columns, Groups, Items
// NOTE: Monday.com uses GraphQL — all requests are POST to /v2
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const BASE_URL = 'https://api.monday.com/v2';

export const mondayComExecutor: ServiceExecutor = {
  name: 'Monday.com',

  supportedOperations: [
    'board:create', 'board:archive', 'board:get', 'board:getAll',
    'boardColumn:create', 'boardColumn:getAll',
    'boardGroup:create', 'boardGroup:delete', 'boardGroup:getAll',
    'boardItem:create', 'boardItem:delete', 'boardItem:get', 'boardItem:getAll', 'boardItem:getByColumnValue', 'boardItem:update',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'board:create':              'reciprocal',
    'board:get':                 'inbound',
    'board:getAll':              'inbound',
    'board:archive':             'governed',
    'boardItem:create':          'reciprocal',
    'boardItem:update':          'reciprocal',
    'boardItem:get':             'inbound',
    'boardItem:getAll':          'inbound',
    'boardItem:getByColumnValue':'inbound',
    'boardItem:delete':          'governed',
    'boardGroup:create':         'reciprocal',
    'boardGroup:getAll':         'inbound',
    'boardGroup:delete':         'governed',
    'boardColumn:create':        'reciprocal',
    'boardColumn:getAll':        'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── BOARD ────────────────────────────────────────────────
      case 'board:create': {
        const query = `mutation { create_board (board_name: "${escape(parameters.name || 'New Board')}", board_kind: ${parameters.kind || 'public'}) { id name } }`;
        return await graphqlCall(query, credentials);
      }
      case 'board:archive': {
        const query = `mutation { archive_board (board_id: ${parameters.boardId}) { id } }`;
        return await graphqlCall(query, credentials);
      }
      case 'board:get': {
        const query = `{ boards (ids: [${parameters.boardId}]) { id name description state board_kind } }`;
        return await graphqlCall(query, credentials);
      }
      case 'board:getAll': {
        const limit = parameters.limit || 10;
        const query = `{ boards (limit: ${limit}) { id name description state board_kind created_at } }`;
        return await graphqlCall(query, credentials);
      }

      // ── BOARD COLUMN ─────────────────────────────────────────
      case 'boardColumn:create': {
        const columnType = parameters.columnType || 'text';
        const query = `mutation { create_column (board_id: ${parameters.boardId}, title: "${escape(parameters.title || 'New Column')}", column_type: ${columnType}) { id title } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardColumn:getAll': {
        const query = `{ boards (ids: [${parameters.boardId}]) { columns { id title type } } }`;
        return await graphqlCall(query, credentials);
      }

      // ── BOARD GROUP ──────────────────────────────────────────
      case 'boardGroup:create': {
        const query = `mutation { create_group (board_id: ${parameters.boardId}, group_name: "${escape(parameters.name || 'New Group')}") { id } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardGroup:delete': {
        const query = `mutation { delete_group (board_id: ${parameters.boardId}, group_id: "${parameters.groupId}") { id } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardGroup:getAll': {
        const query = `{ boards (ids: [${parameters.boardId}]) { groups { id title } } }`;
        return await graphqlCall(query, credentials);
      }

      // ── BOARD ITEM ───────────────────────────────────────────
      case 'boardItem:create': {
        const columnValues = parameters.columnValues
          ? JSON.stringify(JSON.stringify(parameters.columnValues))
          : '"{}"';
        const query = `mutation { create_item (board_id: ${parameters.boardId}, item_name: "${escape(parameters.name || 'New Item')}", column_values: ${columnValues}) { id name } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardItem:delete': {
        const query = `mutation { delete_item (item_id: ${parameters.itemId}) { id } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardItem:get': {
        const query = `{ items (ids: [${parameters.itemId}]) { id name state column_values { id text value } } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardItem:getAll': {
        const limit = parameters.limit || 50;
        const query = `{ boards (ids: [${parameters.boardId}]) { items_page (limit: ${limit}) { items { id name state column_values { id text } } } } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardItem:getByColumnValue': {
        const query = `{ items_by_column_values (limit: 50, board_id: ${parameters.boardId}, column_id: "${parameters.columnId}", column_value: "${escape(parameters.columnValue || '')}") { id name column_values { id text value } } }`;
        return await graphqlCall(query, credentials);
      }
      case 'boardItem:update': {
        const columnValues = JSON.stringify(JSON.stringify(parameters.columnValues || {}));
        const query = `mutation { change_multiple_column_values (item_id: ${parameters.itemId}, board_id: ${parameters.boardId}, column_values: ${columnValues}) { id name } }`;
        return await graphqlCall(query, credentials);
      }

      default:
        return { success: false, error: `Monday.com: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const result = await graphqlCall('{ me { name } }', credentials);
    if (!result.success) return { success: false, error: result.error };
    return { success: true };
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const token = creds.accessToken || creds.apiKey || '';
  return {
    'Authorization': token,
    'Content-Type':  'application/json',
    'API-Version':   '2024-01',
  };
}

/** Simple string escape for GraphQL string literals */
function escape(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function graphqlCall(
  query: string,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(BASE_URL, {
      method:  'POST',
      headers: authHeaders(creds),
      body:    JSON.stringify({ query }),
    });

    const json = await res.json();

    if (json.errors && json.errors.length > 0) {
      const msg = json.errors.map((e: any) => e.message).join('; ');
      return { success: false, error: `Monday.com GraphQL error: ${msg}` };
    }

    if (!res.ok) {
      return { success: false, error: `Monday.com API ${res.status}: ${JSON.stringify(json)}` };
    }

    return { success: true, data: json.data };
  } catch (error: any) {
    return { success: false, error: `Monday.com request failed: ${error.message}` };
  }
}
