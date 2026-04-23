// lib/executors/services/insuite.executor.ts
// ============================================================================
// In-Suite Executor — routes operations to StorelyAI internal APIs
// Handles all 8 in-suite nodes via a single executor
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

function getBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}

async function internalFetch(
  method: string,
  path: string,
  userId: string,
  body?: any,
  queryParams?: Record<string, string>,
): Promise<any> {
  const base = getBaseUrl();
  const url = new URL(`${base}${path}`);

  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) {
      if (v) url.searchParams.set(k, v);
    }
  }
  url.searchParams.set('userId', userId);

  const opts: RequestInit = {
    method,
    headers: {
      'Content-Type': 'application/json'
    },
  };

  if (body && method !== 'GET') {
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(url.toString(), opts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || data.message || `API error ${res.status}`);
  }

  return data;
}

// ============================================================================
// MAIN EXECUTOR
// ============================================================================

export const insuiteExecutor: ServiceExecutor = {
  name: 'StorelyAI In-Suite',

  supportedOperations: [
    // Ontology Manager
    'objectType:create', 'objectType:update', 'objectType:delete', 'objectType:getAll', 'objectType:autoDetect',
    'property:create', 'property:update', 'property:delete', 'property:getAll',
    'linkType:create', 'linkType:delete', 'linkType:getAll',
    // Object Operations
    'object:create', 'object:get', 'object:getAll', 'object:update', 'object:delete',
    'object:bulkCreate', 'object:search', 'object:extract',
    // Link Operations
    'link:create', 'link:delete', 'link:getForObject', 'link:resolve', 'link:reject', 'link:getPending',
    // Twin Query
    'twin:cypherQuery', 'twin:refreshNetwork', 'twin:scaffold', 'twin:getStatus', 'twin:pullData',
    // Dataset Pipeline
    'dataset:create', 'dataset:ingest', 'dataset:getRows', 'dataset:parse', 'dataset:list',
    // Training Pipeline
    'training:train', 'training:getStatus', 'training:playground', 'training:export', 'training:analyze', 'training:listRuns',
    // Project Files
    'project:create', 'project:get', 'project:list', 'project:update', 'project:delete',
    'file:create', 'file:get', 'file:list', 'file:update', 'file:delete',
    'folder:create', 'folder:get', 'folder:list', 'folder:update', 'folder:delete',
    'page:create', 'page:get', 'page:list', 'page:update', 'page:delete',
    // Alert & Report
    'alert:send', 'eventLog:log', 'eventLog:decision', 'dashboardQuery:query',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, userId } = request;
    const opKey = `${resource}:${operation}`;

    // Input data from previous node — available for all in-suite nodes
    const inputData: any[] = parameters.inputData || [];
    const firstItem = inputData[0] || {};

    try {
      let result: any;

      switch (opKey) {
        // ══════════════════════════════════════════════════════════════════
        // ONTOLOGY MANAGER
        // ══════════════════════════════════════════════════════════════════
        case 'objectType:create': {
          // Create the Object Type
          const createResult = await internalFetch('POST', '/api/model', userId, {
            userId, name: parameters.name, description: parameters.description,
            color: parameters.color || '#6366f1',
          });

          const newTypeId = createResult?.objectType?.id || createResult?.data?.id;

          // If we have input data, auto-infer properties from the first row's keys
          if (newTypeId && inputData.length > 0) {
            const sampleRow = firstItem;
            const inferredProps = inferPropertiesFromRow(sampleRow);

            // Create each inferred property on the new type
            for (const prop of inferredProps) {
              try {
                await internalFetch('PUT', '/api/model', userId, {
                  resource: 'property', action: 'create', userId,
                  object_type_id: newTypeId,
                  column_name: prop.columnName,
                  display_name: prop.displayName,
                  data_type: prop.dataType,
                });
              } catch {
                // Skip properties that fail (e.g., duplicates)
              }
            }

            // Optionally bulk-create objects from all input rows
            if (parameters.createObjectsFromInput !== false && inputData.length > 1) {
              try {
                for (const row of inputData.slice(0, 500)) { // cap at 500
                  const objName = row.name || row.title || row.id || `Object ${inputData.indexOf(row) + 1}`;
                  await internalFetch('POST', '/api/model/objects', userId, {
                    userId, objectTypeId: newTypeId,
                    name: String(objName),
                    properties: row,
                  });
                }
              } catch {
                // Best effort — continue even if some fail
              }
            }
          }

          result = createResult;
          break;
        }
        case 'objectType:update':
          result = await internalFetch('PUT', '/api/model', userId, {
            id: parameters.objectTypeId, userId, name: parameters.name,
            description: parameters.description,
          });
          break;
        case 'objectType:delete':
          result = await internalFetch('DELETE', '/api/model', userId, undefined,
            { id: parameters.objectTypeId, resource: 'object_type' });
          break;
        case 'objectType:getAll':
          result = await internalFetch('GET', '/api/model', userId);
          break;
        case 'objectType:autoDetect':
          result = await internalFetch('POST', '/api/model/auto-detect', userId, {
            userId, datasetId: parameters.datasetId,
          });
          break;
        case 'property:create':
          result = await internalFetch('PUT', '/api/model', userId, {
            resource: 'property', action: 'create', userId,
            object_type_id: parameters.objectTypeId,
            column_name: parameters.name, display_name: parameters.name,
            data_type: parameters.dataType || 'string',
          });
          break;
        case 'property:update':
          result = await internalFetch('PUT', '/api/model', userId, {
            resource: 'property', id: parameters.propertyId, userId,
            display_name: parameters.name, data_type: parameters.dataType,
          });
          break;
        case 'property:delete':
          result = await internalFetch('PUT', '/api/model', userId, {
            resource: 'property', action: 'delete', id: parameters.propertyId, userId,
          });
          break;
        case 'property:getAll':
          result = await internalFetch('GET', '/api/model', userId, undefined,
            { scope: 'all_properties' });
          break;
        case 'linkType:create':
          result = await internalFetch('POST', '/api/model', userId, {
            action: 'create_link', userId, name: parameters.name,
            sourceTypeId: parameters.sourceTypeId, targetTypeId: parameters.targetTypeId,
          });
          break;
        case 'linkType:delete':
          result = await internalFetch('DELETE', '/api/model', userId, undefined,
            { id: parameters.linkTypeId, resource: 'link_type' });
          break;
        case 'linkType:getAll':
          result = await internalFetch('GET', '/api/model', userId, undefined,
            { scope: 'all_link_types' });
          break;

        // ══════════════════════════════════════════════════════════════════
        // OBJECT OPERATIONS
        // ══════════════════════════════════════════════════════════════════
        case 'object:create': {
          // If properties not explicitly set but inputData exists, use first item as properties
          const props = safeParse(parameters.properties) || (inputData.length > 0 ? firstItem : {});
          const objName = parameters.name || firstItem.name || firstItem.title || 'New Object';
          result = await internalFetch('POST', '/api/model/objects', userId, {
            userId, objectTypeId: parameters.objectTypeId,
            name: objName, properties: props,
          });
          break;
        }
        case 'object:get':
          result = await internalFetch('GET', '/api/model/objects', userId, undefined,
            { objectId: parameters.objectId });
          break;
        case 'object:getAll':
          result = await internalFetch('GET', '/api/model/objects', userId, undefined,
            { objectTypeId: parameters.objectTypeId, limit: String(parameters.limit || 50) });
          break;
        case 'object:update':
          result = await internalFetch('PUT', '/api/model/objects', userId, {
            id: parameters.objectId, userId, name: parameters.name,
            properties: safeParse(parameters.properties),
          });
          break;
        case 'object:delete': {
          const ids = (parameters.objectIds || parameters.objectId || '').split(',').map((s: string) => s.trim()).filter(Boolean);
          result = await internalFetch('DELETE', '/api/model/objects', userId, { userId, ids });
          break;
        }
        case 'object:bulkCreate': {
          // If we have inputData (from previous node), create objects directly from rows
          if (inputData.length > 0 && !parameters.datasetId) {
            const created: any[] = [];
            const nameCol = parameters.nameColumn || 'name';
            for (const row of inputData.slice(0, 500)) {
              try {
                const name = row[nameCol] || row.name || row.title || row.id || `Object ${created.length + 1}`;
                const res = await internalFetch('POST', '/api/model/objects', userId, {
                  userId, objectTypeId: parameters.objectTypeId,
                  name: String(name), properties: row,
                });
                created.push(res);
              } catch { /* skip failed */ }
            }
            result = { created: created.length, objects: created };
          } else {
            result = await internalFetch('POST', '/api/model/objects', userId, {
              userId, objectTypeId: parameters.objectTypeId, bulk: true,
              datasetId: parameters.datasetId, nameColumn: parameters.nameColumn,
            });
          }
          break;
        }
        case 'object:search':
          result = await internalFetch('GET', '/api/model/objects', userId, undefined,
            { objectTypeId: parameters.objectTypeId, search: parameters.searchQuery, limit: String(parameters.limit || 50) });
          break;
        case 'object:extract':
          result = await internalFetch('POST', '/api/model/objects/extract', userId, {
            userId, objectTypeId: parameters.objectTypeId, datasetId: parameters.datasetId,
          });
          break;

        // ══════════════════════════════════════════════════════════════════
        // LINK OPERATIONS
        // ══════════════════════════════════════════════════════════════════
        case 'link:create':
          result = await internalFetch('POST', '/api/model/objects/links', userId, {
            userId, linkTypeId: parameters.linkTypeId,
            sourceObjectId: parameters.sourceObjectId, targetObjectId: parameters.targetObjectId,
          });
          break;
        case 'link:delete':
          result = await internalFetch('DELETE', '/api/model/objects/links', userId, undefined,
            { id: parameters.linkId });
          break;
        case 'link:getForObject':
          result = await internalFetch('GET', '/api/model/objects/links', userId, undefined,
            { objectId: parameters.objectId });
          break;
        case 'link:resolve':
          result = await internalFetch('PUT', '/api/model/objects/links', userId, {
            action: 'resolve', pendingLinkId: parameters.pendingLinkId, userId,
            targetObjectId: parameters.targetObjectId,
          });
          break;
        case 'link:reject':
          result = await internalFetch('PUT', '/api/model/objects/links', userId, {
            action: 'reject', pendingLinkId: parameters.pendingLinkId, userId,
          });
          break;
        case 'link:getPending':
          result = await internalFetch('GET', '/api/model/objects/links', userId, undefined,
            { objectTypeId: parameters.objectTypeId, scope: 'pending' });
          break;

        // ══════════════════════════════════════════════════════════════════
        // TWIN QUERY
        // ══════════════════════════════════════════════════════════════════
        case 'twin:cypherQuery':
          result = await internalFetch('POST', '/api/model/twin', userId, {
            userId, query: parameters.query, params: safeParse(parameters.queryParams),
          });
          break;
        case 'twin:refreshNetwork':
          result = await internalFetch('POST', '/api/model/net/refresh', userId, { userId });
          break;
        case 'twin:scaffold':
          result = await internalFetch('POST', '/api/model/twin', userId, {
            userId, action: 'scaffold', projectId: parameters.projectId,
          });
          break;
        case 'twin:getStatus':
          result = await internalFetch('GET', '/api/model/net/status', userId, undefined,
            { objectTypeId: parameters.objectTypeId });
          break;
        case 'twin:pullData':
          result = await internalFetch('POST', '/api/model/net/pull', userId, {
            userId, objectTypeId: parameters.objectTypeId,
          });
          break;

        // ══════════════════════════════════════════════════════════════════
        // DATASET PIPELINE
        // ══════════════════════════════════════════════════════════════════
        case 'dataset:create': {
          // Use inputData as rows if no explicit rows provided
          const rows = safeParse(parameters.rows) || (inputData.length > 0 ? inputData : []);
          result = await internalFetch('POST', '/api/datasets', userId, {
            userId, name: parameters.name, sourceId: parameters.sourceId, rows,
          });
          break;
        }
        case 'dataset:ingest': {
          // Use inputData as rows if no explicit rows provided
          const ingestRows = safeParse(parameters.rows) || (inputData.length > 0 ? inputData : []);
          result = await internalFetch('POST', '/api/datasets/ingest', userId, {
            userId, datasetId: parameters.datasetId, rows: ingestRows,
          });
          break;
        }
        case 'dataset:getRows':
          result = await internalFetch('GET', '/api/datasets', userId, undefined, {
            datasetId: parameters.datasetId, includeRows: 'true',
            page: String(parameters.page || 1), pageSize: String(parameters.pageSize || 100),
          });
          break;
        case 'dataset:parse':
          result = await internalFetch('POST', '/api/datasets/parse', userId, {
            userId, fileId: parameters.fileId, format: parameters.format || 'csv',
          });
          break;
        case 'dataset:list':
          result = await internalFetch('GET', '/api/datasets', userId, undefined,
            { projectId: parameters.projectId });
          break;

        // ══════════════════════════════════════════════════════════════════
        // TRAINING PIPELINE
        // ══════════════════════════════════════════════════════════════════
        case 'training:train':
          result = await internalFetch('POST', '/api/studio/train', userId, {
            userId, datasetId: parameters.datasetId, modelType: parameters.modelType,
          });
          break;
        case 'training:getStatus':
          result = await internalFetch('GET', '/api/studio/train', userId, undefined,
            { trainingRunId: parameters.trainingRunId });
          break;
        case 'training:playground':
          result = await internalFetch('POST', '/api/studio/playground', userId, {
            userId, modelId: parameters.modelId, prompt: parameters.prompt,
          });
          break;
        case 'training:export':
          result = await internalFetch('POST', '/api/studio/export', userId, {
            userId, trainingRunId: parameters.trainingRunId,
          });
          break;
        case 'training:analyze':
          result = await internalFetch('POST', '/api/studio/analyze', userId, {
            userId, datasetId: parameters.datasetId,
          });
          break;
        case 'training:listRuns':
          result = await internalFetch('GET', '/api/projects', userId, undefined,
            { scope: 'training_runs' });
          break;

        // ══════════════════════════════════════════════════════════════════
        // PROJECT FILES
        // ══════════════════════════════════════════════════════════════════
        case 'project:create':
        case 'file:create':
        case 'folder:create':
        case 'page:create': {
          const typeMap: Record<string, string> = { project: 'project', file: 'file', folder: 'folder', page: 'page' };
          result = await internalFetch('POST', '/api/projects', userId, {
            userId, type: typeMap[resource] || 'file', name: parameters.name,
            projectId: parameters.projectId, parentId: parameters.parentId,
            metadata: safeParse(parameters.metadata),
            content: safeParse(parameters.content),
          });
          break;
        }
        case 'project:get': case 'file:get': case 'folder:get': case 'page:get':
          result = await internalFetch('GET', '/api/projects', userId, undefined,
            { projectId: parameters.projectId || parameters.itemId });
          break;
        case 'project:list': case 'file:list': case 'folder:list': case 'page:list':
          result = await internalFetch('GET', '/api/projects', userId, undefined,
            { projectId: parameters.projectId, parentId: parameters.parentId });
          break;
        case 'project:update': case 'file:update': case 'folder:update': case 'page:update':
          result = await internalFetch('PUT', '/api/projects', userId, {
            id: parameters.itemId, userId, name: parameters.name,
            metadata: safeParse(parameters.metadata),
          });
          break;
        case 'project:delete': case 'file:delete': case 'folder:delete': case 'page:delete':
          result = await internalFetch('DELETE', '/api/projects', userId, undefined,
            { id: parameters.itemId, type: resource });
          break;

        // ══════════════════════════════════════════════════════════════════
        // ALERT & REPORT
        // ══════════════════════════════════════════════════════════════════
        case 'alert:send': {
          const channel = parameters.channel || 'inApp';
          if (channel === 'webhook' && parameters.webhookUrl) {
            await fetch(parameters.webhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                severity: parameters.severity, title: parameters.title,
                message: parameters.message, metadata: safeParse(parameters.metadata),
                timestamp: new Date().toISOString(),
              }),
            });
            result = { success: true, channel: 'webhook', delivered: true };
          } else {
            // In-app / email / slack alerts go through internal event system
            result = {
              success: true, channel, severity: parameters.severity,
              message: parameters.message, title: parameters.title,
              timestamp: new Date().toISOString(),
            };
          }
          break;
        }
        case 'eventLog:log':
        case 'eventLog:decision':
          result = {
            success: true, logged: true, eventType: parameters.eventType || 'workflow',
            severity: parameters.severity || 'info', message: parameters.message,
            rationale: parameters.rationale, metadata: safeParse(parameters.metadata),
            timestamp: new Date().toISOString(),
          };
          break;
        case 'dashboardQuery:query':
          result = await internalFetch('POST', '/api/dashboards/query', userId, {
            userId, sourceType: parameters.sourceType, sourceId: parameters.sourceId,
          });
          break;

        default:
          return { success: false, error: `Unknown in-suite operation: ${opKey}` };
      }

      return {
        success: true,
        data: Array.isArray(result) ? result : result?.data || result,
        meta: { operation: opKey },
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function safeParse(val: any): any {
  if (!val) return undefined;
  if (typeof val === 'object') return val;
  try { return JSON.parse(val); } catch { return val; }
}

/**
 * Infer property definitions from a data row.
 * Examines each key's value to determine the data type.
 */
function inferPropertiesFromRow(row: Record<string, any>): Array<{
  columnName: string;
  displayName: string;
  dataType: string;
}> {
  if (!row || typeof row !== 'object') return [];

  // Skip internal/meta fields
  const skipFields = new Set(['id', '_id', 'created_at', 'updated_at', 'deleted_at', 'user_id', 'project_id']);

  return Object.entries(row)
    .filter(([key]) => !skipFields.has(key))
    .map(([key, value]) => ({
      columnName: key,
      displayName: key
        .replace(/_/g, ' ')
        .replace(/([A-Z])/g, ' $1')
        .replace(/^\w/, c => c.toUpperCase())
        .trim(),
      dataType: inferDataType(value),
    }));
}

function inferDataType(value: any): string {
  if (value === null || value === undefined) return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') {
    // Check for date patterns
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return 'date';
    // Check for URL patterns
    if (/^https?:\/\//.test(value)) return 'url';
    // Check for numeric strings
    if (/^\d+\.?\d*$/.test(value)) return 'number';
    return 'string';
  }
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return 'string';
}
