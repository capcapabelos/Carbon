// lib/executors/services/salesforce.executor.ts
// ============================================================================
// Salesforce Executor — lead, contact, account, case, opportunity, task,
// attachment, user, customObject, document, flow, search + polling trigger
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const salesforceExecutor: ServiceExecutor = {
  name: 'Salesforce',

  supportedOperations: [
    'lead:create', 'lead:upsert', 'lead:update', 'lead:get', 'lead:getAll', 'lead:delete', 'lead:getSummary', 'lead:addNote', 'lead:addToCampaign',
    'contact:create', 'contact:upsert', 'contact:update', 'contact:get', 'contact:getAll', 'contact:delete', 'contact:getSummary', 'contact:addNote', 'contact:addToCampaign',
    'account:create', 'account:upsert', 'account:update', 'account:get', 'account:getAll', 'account:delete', 'account:getSummary', 'account:addNote',
    'case:create', 'case:update', 'case:get', 'case:getAll', 'case:delete', 'case:getSummary', 'case:addComment',
    'opportunity:create', 'opportunity:upsert', 'opportunity:update', 'opportunity:get', 'opportunity:getAll', 'opportunity:delete', 'opportunity:getSummary', 'opportunity:addNote',
    'task:create', 'task:update', 'task:get', 'task:getAll', 'task:delete', 'task:getSummary',
    'attachment:create', 'attachment:update', 'attachment:get', 'attachment:getAll', 'attachment:delete', 'attachment:getSummary',
    'user:get', 'user:getAll',
    'customObject:create', 'customObject:upsert', 'customObject:update', 'customObject:get', 'customObject:getAll', 'customObject:delete',
    'document:upload',
    'flow:getAll', 'flow:invoke',
    'search:query',
    'trigger:poll',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Lead — pilar CRM pre-funnel
    'lead:create':        'reciprocal',
    'lead:upsert':        'reciprocal',
    'lead:update':        'reciprocal',
    'lead:get':           'inbound',
    'lead:getAll':        'inbound',
    'lead:delete':        'outbound',
    'lead:addNote':       'outbound',
    'lead:addToCampaign': 'outbound',
    'lead:getSummary':    'governed',

    // Contact — pilar CRM personas
    'contact:create':        'reciprocal',
    'contact:upsert':        'reciprocal',
    'contact:update':        'reciprocal',
    'contact:get':           'inbound',
    'contact:getAll':        'inbound',
    'contact:delete':        'outbound',
    'contact:addNote':       'outbound',
    'contact:addToCampaign': 'outbound',
    'contact:getSummary':    'governed',

    // Account — pilar CRM orgs (B2B canónico)
    'account:create':     'reciprocal',
    'account:upsert':     'reciprocal',
    'account:update':     'reciprocal',
    'account:get':        'inbound',
    'account:getAll':     'inbound',
    'account:delete':     'outbound',
    'account:addNote':    'outbound',
    'account:getSummary': 'governed',

    // Case — pilar servicio/soporte
    'case:create':     'reciprocal',
    'case:update':     'reciprocal',
    'case:get':        'inbound',
    'case:getAll':     'inbound',
    'case:delete':     'outbound',
    'case:addComment': 'outbound',
    'case:getSummary': 'governed',

    // Opportunity — pilar revenue (amount/stage/probability)
    'opportunity:create':     'reciprocal',
    'opportunity:upsert':     'reciprocal',
    'opportunity:update':     'reciprocal',
    'opportunity:get':        'inbound',
    'opportunity:getAll':     'inbound',
    'opportunity:delete':     'outbound',
    'opportunity:addNote':    'outbound',
    'opportunity:getSummary': 'governed',

    // Task — actividades CRM
    'task:create':     'reciprocal',
    'task:update':     'reciprocal',
    'task:get':        'inbound',
    'task:getAll':     'inbound',
    'task:delete':     'outbound',
    'task:getSummary': 'governed',

    // User — owner lookups + directory sync
    'user:get':    'inbound',
    'user:getAll': 'inbound',

    // CustomObject — user-defined OTs literales
    'customObject:create': 'reciprocal',
    'customObject:upsert': 'reciprocal',
    'customObject:update': 'reciprocal',
    'customObject:get':    'inbound',
    'customObject:getAll': 'inbound',
    'customObject:delete': 'outbound',

    // Attachment — files niche
    'attachment:create':     'governed',
    'attachment:update':     'governed',
    'attachment:get':        'governed',
    'attachment:getAll':     'governed',
    'attachment:delete':     'governed',
    'attachment:getSummary': 'governed',

    // Document
    'document:upload': 'governed',

    // Flow — runtime dinámico
    'flow:getAll': 'governed',
    'flow:invoke': 'governed',

    // Search — SOQL arbitrario, composable
    'search:query': 'governed',

    // Trigger — polling sObjects
    'trigger:poll': 'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Trigger routing
    if (resource === 'trigger') return await pollSalesforce(parameters, credentials);

    // Search
    if (opKey === 'search:query') return await soqlQuery(parameters, credentials);

    // Flow
    if (opKey === 'flow:invoke') return await invokeFlow(parameters, credentials);
    if (opKey === 'flow:getAll') return await queryRecords('FlowDefinitionView', parameters, credentials);

    // Document
    if (opKey === 'document:upload') return await uploadDocument(parameters, credentials);

    // Standard sObject operations
    const sObjectMap: Record<string, string> = {
      lead: 'Lead', contact: 'Contact', account: 'Account', case: 'Case',
      opportunity: 'Opportunity', task: 'Task', attachment: 'Attachment', user: 'User',
    };

    const sObject = sObjectMap[resource] || (resource === 'customObject' ? parameters.customObject : null);
    if (!sObject) return { success: false, error: `Salesforce: unsupported resource "${resource}"` };

    const idField = getIdField(resource, parameters);

    switch (operation) {
      case 'create':        return await createRecord(sObject, parameters, credentials);
      case 'upsert':        return await createRecord(sObject, parameters, credentials);
      case 'update':        return await updateRecord(sObject, idField, parameters, credentials);
      case 'get':           return await getRecord(sObject, idField, credentials);
      case 'getAll':        return await queryRecords(sObject, parameters, credentials);
      case 'delete':        return await deleteRecord(sObject, idField, credentials);
      case 'getSummary':    return await describeSObject(sObject, credentials);
      case 'addNote':       return await addNote(idField, parameters, credentials);
      case 'addToCampaign': return await addToCampaign(parameters, credentials);
      case 'addComment':    return await addCaseComment(idField, parameters, credentials);
      default:
        return { success: false, error: `Salesforce: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await sfFetch('GET', '/services/data/v59.0/sobjects', credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getInstanceUrl(creds: ResolvedCredentials): string {
  return (creds.instanceUrl || creds.oauthTokenData?.instance_url || '').replace(/\/+$/, '');
}

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.oauthTokenData?.access_token || creds.token || '';
}

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

const API_VERSION = 'v59.0';

async function sfFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const base = getInstanceUrl(creds);
    if (!base) return { success: false, error: 'Salesforce instanceUrl is required' };

    const res = await retryFetch(`${base}${path}`, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = Array.isArray(data) ? data[0]?.message : data?.message || JSON.stringify(data);
      return { success: false, error: `SF API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `SF request failed: ${error.message}` };
  }
}

function getIdField(resource: string, params: Record<string, any>): string {
  const map: Record<string, string> = {
    lead: 'leadId', contact: 'contactId', account: 'accountId',
    case: 'caseId', opportunity: 'opportunityId', task: 'taskId',
    attachment: 'attachmentId', user: 'userId', customObject: 'recordId',
  };
  return params[map[resource]] || params.id || '';
}

function buildBody(params: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = {};
  const fields = params.additionalFields || {};

  // Copy known top-level fields
  const topFields = ['company', 'lastname', 'firstname', 'name', 'status', 'type',
    'closeDate', 'stageName', 'email', 'title', 'description', 'phone'];

  for (const f of topFields) {
    if (params[f]) {
      const key = f.charAt(0).toUpperCase() + f.slice(1);
      body[key] = params[f];
    }
  }

  // Map additional fields (camelCase → PascalCase)
  for (const [key, val] of Object.entries(fields)) {
    if (val !== '' && val !== undefined) {
      const sfKey = key.charAt(0).toUpperCase() + key.slice(1);
      body[sfKey] = val;
    }
  }

  return body;
}

// ============================================================================
// CRUD OPERATIONS
// ============================================================================

async function createRecord(sObject: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body = buildBody(params);
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/${sObject}`, creds, body);
}

async function updateRecord(sObject: string, id: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!id) return { success: false, error: `${sObject} ID is required for update` };
  const body = { ...(params.updateFields || params.additionalFields || {}) };
  // PascalCase conversion
  const sfBody: Record<string, any> = {};
  for (const [k, v] of Object.entries(body)) {
    if (v !== '' && v !== undefined) sfBody[k.charAt(0).toUpperCase() + k.slice(1)] = v;
  }
  return sfFetch('PATCH', `/services/data/${API_VERSION}/sobjects/${sObject}/${id}`, creds, sfBody);
}

async function getRecord(sObject: string, id: string, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!id) return { success: false, error: `${sObject} ID is required` };
  return sfFetch('GET', `/services/data/${API_VERSION}/sobjects/${sObject}/${id}`, creds);
}

async function deleteRecord(sObject: string, id: string, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!id) return { success: false, error: `${sObject} ID is required` };
  return sfFetch('DELETE', `/services/data/${API_VERSION}/sobjects/${sObject}/${id}`, creds);
}

async function queryRecords(sObject: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? '' : ` LIMIT ${params.limit || 50}`;
  const query = `SELECT FIELDS(ALL) FROM ${sObject}${limit}`;
  return soqlQuery({ query }, creds);
}

async function describeSObject(sObject: string, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return sfFetch('GET', `/services/data/${API_VERSION}/sobjects/${sObject}/describe`, creds);
}

// ============================================================================
// SPECIAL OPERATIONS
// ============================================================================

async function addNote(parentId: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!parentId) return { success: false, error: 'Parent ID is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/Note`, creds, {
    ParentId: parentId,
    Title: params.title || 'Note',
    Body: params.body || params.description || '',
  });
}

async function addToCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const leadId = params.leadId || params.contactId;
  if (!leadId || !params.campaignId) return { success: false, error: 'leadId/contactId and campaignId are required' };

  const body: Record<string, any> = { CampaignId: params.campaignId };
  if (params.leadId) body.LeadId = params.leadId;
  if (params.contactId) body.ContactId = params.contactId;

  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/CampaignMember`, creds, body);
}

async function addCaseComment(caseId: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!caseId) return { success: false, error: 'caseId is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/CaseComment`, creds, {
    ParentId: caseId,
    CommentBody: params.comment || params.body || '',
  });
}

async function soqlQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };
  const encoded = encodeURIComponent(params.query);
  return sfFetch('GET', `/services/data/${API_VERSION}/query?q=${encoded}`, creds);
}

async function invokeFlow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.apiName) return { success: false, error: 'apiName is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/actions/custom/flow/${params.apiName}`, creds, params.inputs || {});
}

async function uploadDocument(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/ContentVersion`, creds, {
    Title: params.title,
    PathOnClient: params.title,
    VersionData: params.binaryContent || '',
  });
}

// ============================================================================
// TRIGGER: POLLING
// ============================================================================

async function pollSalesforce(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const triggerOn = params.triggerOn || '';

  // Map trigger event → sObject + time field
  const eventMap: Record<string, { sObject: string; timeField: string }> = {
    accountCreated: { sObject: 'Account', timeField: 'CreatedDate' },
    accountUpdated: { sObject: 'Account', timeField: 'LastModifiedDate' },
    attachmentCreated: { sObject: 'Attachment', timeField: 'CreatedDate' },
    attachmentUpdated: { sObject: 'Attachment', timeField: 'LastModifiedDate' },
    caseCreated: { sObject: 'Case', timeField: 'CreatedDate' },
    caseUpdated: { sObject: 'Case', timeField: 'LastModifiedDate' },
    contactCreated: { sObject: 'Contact', timeField: 'CreatedDate' },
    contactUpdated: { sObject: 'Contact', timeField: 'LastModifiedDate' },
    customObjectCreated: { sObject: params.customObject || '', timeField: 'CreatedDate' },
    customObjectUpdated: { sObject: params.customObject || '', timeField: 'LastModifiedDate' },
    leadCreated: { sObject: 'Lead', timeField: 'CreatedDate' },
    leadUpdated: { sObject: 'Lead', timeField: 'LastModifiedDate' },
    opportunityCreated: { sObject: 'Opportunity', timeField: 'CreatedDate' },
    opportunityUpdated: { sObject: 'Opportunity', timeField: 'LastModifiedDate' },
    taskCreated: { sObject: 'Task', timeField: 'CreatedDate' },
    taskUpdated: { sObject: 'Task', timeField: 'LastModifiedDate' },
    userCreated: { sObject: 'User', timeField: 'CreatedDate' },
    userUpdated: { sObject: 'User', timeField: 'LastModifiedDate' },
  };

  const config = eventMap[triggerOn];
  if (!config || !config.sObject) return { success: false, error: `Unknown trigger event: ${triggerOn}` };

  let query = `SELECT FIELDS(ALL) FROM ${config.sObject}`;
  if (params.lastTimestamp) {
    query += ` WHERE ${config.timeField} > ${params.lastTimestamp}`;
  }
  query += ` ORDER BY ${config.timeField} DESC LIMIT 100`;

  const result = await soqlQuery({ query }, creds);
  if (!result.success) return result;

  const records = result.data?.records || [];
  const latestTs = records.length > 0 ? records[0][config.timeField] : params.lastTimestamp;

  return {
    success: true,
    data: records,
    meta: {
      type: 'trigger',
      event: triggerOn,
      count: records.length,
      snapshot: { lastTimestamp: latestTs },
    },
  };
}
