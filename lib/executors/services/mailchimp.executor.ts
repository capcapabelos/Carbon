// lib/executors/services/mailchimp.executor.ts
// ============================================================================
// Mailchimp Executor — members, tags, campaigns, list groups + trigger
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const mailchimpExecutor: ServiceExecutor = {
  name: 'Mailchimp',

  supportedOperations: [
    'member:create', 'member:delete', 'member:get', 'member:getAll', 'member:update',
    'memberTag:create', 'memberTag:delete',
    'listGroup:getAll',
    'campaign:delete', 'campaign:get', 'campaign:getAll', 'campaign:replicate', 'campaign:resend', 'campaign:send',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    // Member writes — OT Contact canónico dicta el sync
    'member:create': 'outbound',
    'member:update': 'outbound',
    'member:delete': 'outbound',

    // MemberTag — tagging desde OT
    'memberTag:create': 'outbound',
    'memberTag:delete': 'outbound',

    // Campaign actions — side-effects puros
    'campaign:send':      'outbound',
    'campaign:replicate': 'outbound',
    'campaign:resend':    'outbound',
    'campaign:delete':    'outbound',

    // Reads — dashboards niche, composable si aparece
    'member:get':       'governed',
    'member:getAll':    'governed',
    'campaign:get':     'governed',
    'campaign:getAll':  'governed',
    'listGroup:getAll': 'governed',

    // Trigger
    'trigger:webhook': 'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Members
      case 'member:create':  return await createMember(parameters, credentials);
      case 'member:delete':  return await deleteMember(parameters, credentials);
      case 'member:get':     return await getMember(parameters, credentials);
      case 'member:getAll':  return await getAllMembers(parameters, credentials);
      case 'member:update':  return await updateMember(parameters, credentials);

      // Tags
      case 'memberTag:create': return await manageTags(parameters, credentials, 'active');
      case 'memberTag:delete': return await manageTags(parameters, credentials, 'inactive');

      // List Groups
      case 'listGroup:getAll': return await getAllListGroups(parameters, credentials);

      // Campaigns
      case 'campaign:delete':    return await deleteCampaign(parameters, credentials);
      case 'campaign:get':       return await getCampaign(parameters, credentials);
      case 'campaign:getAll':    return await getAllCampaigns(parameters, credentials);
      case 'campaign:replicate': return await replicateCampaign(parameters, credentials);
      case 'campaign:resend':    return await resendCampaign(parameters, credentials);
      case 'campaign:send':      return await sendCampaign(parameters, credentials);

      // Trigger
      case 'trigger:webhook': return await processWebhook(parameters);

      default:
        return { success: false, error: `Mailchimp: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const base = getBaseUrl(credentials);
      const res = await retryFetch(`${base}/3.0/ping`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Mailchimp API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Mailchimp API key has datacenter suffix: "xxxxxxx-us21"
 * Base URL is https://{dc}.api.mailchimp.com
 */
function getBaseUrl(creds: ResolvedCredentials): string {
  const apiKey = creds.apiKey || creds.accessToken || '';
  const dc = apiKey.includes('-') ? apiKey.split('-').pop() : 'us1';
  return `https://${dc}.api.mailchimp.com`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const apiKey = creds.apiKey || '';
  const accessToken = creds.accessToken || '';

  if (accessToken) {
    return {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
  }

  // API Key uses Basic auth
  const encoded = Buffer.from(`anystring:${apiKey}`).toString('base64');
  return {
    'Authorization': `Basic ${encoded}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Mailchimp uses MD5 hash of lowercase email as subscriber ID
 */
function emailHash(email: string): string {
  const crypto = require('crypto');
  return crypto.createHash('md5').update(email.toLowerCase().trim()).digest('hex');
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const base = getBaseUrl(creds);
    const res = await retryFetch(`${base}/3.0${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.detail || data?.title || JSON.stringify(data);
      return { success: false, error: `Mailchimp API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Mailchimp request failed: ${error.message}` };
  }
}

// ============================================================================
// MEMBER OPERATIONS
// ============================================================================

async function createMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list ID is required' };
  if (!params.email) return { success: false, error: 'email is required' };

  const options = params.options || {};
  const body: any = {
    email_address: params.email,
    status: params.status || 'subscribed',
  };

  if (options.emailType) body.email_type = options.emailType;
  if (options.language) body.language = options.language;
  if (options.vip) body.vip = options.vip;
  if (options.ipSignup) body.ip_signup = options.ipSignup;
  if (options.ipOptIn) body.ip_opt = options.ipOptIn;
  if (options.timestampSignup) body.timestamp_signup = options.timestampSignup;
  if (options.timestampOpt) body.timestamp_opt = options.timestampOpt;
  if (options.tags) body.tags = options.tags.split(',').map((t: string) => t.trim());

  return apiCall('POST', `/lists/${params.list}/members`, creds, body);
}

async function deleteMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list || !params.email) return { success: false, error: 'list ID and email are required' };
  return apiCall('DELETE', `/lists/${params.list}/members/${emailHash(params.email)}`, creds);
}

async function getMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list || !params.email) return { success: false, error: 'list ID and email are required' };

  const options = params.options || {};
  const parts: string[] = [];
  if (options.fields) parts.push(`fields=${options.fields}`);
  if (options.excludeFields) parts.push(`exclude_fields=${options.excludeFields}`);
  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';

  return apiCall('GET', `/lists/${params.list}/members/${emailHash(params.email)}${qs}`, creds);
}

async function getAllMembers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list ID is required' };

  const options = params.options || {};
  const limit = params.returnAll ? 1000 : (params.limit || 500);

  const parts: string[] = [`count=${Math.min(limit, 1000)}`];
  if (options.status) parts.push(`status=${options.status}`);
  if (options.emailType) parts.push(`email_type=${options.emailType}`);
  if (options.sinceLastChanged) parts.push(`since_last_changed=${options.sinceLastChanged}`);
  if (options.beforeLastChanged) parts.push(`before_last_changed=${options.beforeLastChanged}`);
  if (options.beforeTimestampOpt) parts.push(`before_timestamp_opt=${options.beforeTimestampOpt}`);

  if (params.returnAll) {
    return await paginateMailchimp(`/lists/${params.list}/members`, parts.join('&'), creds, 'members');
  }

  return apiCall('GET', `/lists/${params.list}/members?${parts.join('&')}`, creds);
}

async function updateMember(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list || !params.email) return { success: false, error: 'list ID and email are required' };

  const fields = params.updateFields || {};
  const body: any = {};

  if (fields.status) body.status = fields.status;
  if (fields.emailType) body.email_type = fields.emailType;
  if (fields.language) body.language = fields.language;
  if (fields.vip !== undefined) body.vip = fields.vip;
  if (fields.ipSignup) body.ip_signup = fields.ipSignup;
  if (fields.ipOptIn) body.ip_opt = fields.ipOptIn;
  if (fields.timestampSignup) body.timestamp_signup = fields.timestampSignup;
  if (fields.timestampOpt) body.timestamp_opt = fields.timestampOpt;
  if (fields.skipMergeValidation) body.skip_merge_validation = fields.skipMergeValidation;

  return apiCall('PATCH', `/lists/${params.list}/members/${emailHash(params.email)}`, creds, body);
}

// ============================================================================
// TAG OPERATIONS
// ============================================================================

async function manageTags(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  status: 'active' | 'inactive',
): Promise<ExecuteResponse> {
  if (!params.list || !params.email) return { success: false, error: 'list ID and email are required' };
  if (!params.tags || params.tags.length === 0) return { success: false, error: 'tags are required' };

  const tags = (Array.isArray(params.tags) ? params.tags : [params.tags])
    .map((name: string) => ({ name, status }));

  const options = params.options || {};
  const body: any = { tags };
  if (options.isSyncing) body.is_syncing = true;

  return apiCall('POST', `/lists/${params.list}/members/${emailHash(params.email)}/tags`, creds, body);
}

// ============================================================================
// LIST GROUP OPERATIONS
// ============================================================================

async function getAllListGroups(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.list) return { success: false, error: 'list ID is required' };
  if (!params.groupCategory) return { success: false, error: 'groupCategory is required' };

  const limit = params.returnAll ? 1000 : (params.limit || 500);
  return apiCall('GET', `/lists/${params.list}/interest-categories/${params.groupCategory}/interests?count=${limit}`, creds);
}

// ============================================================================
// CAMPAIGN OPERATIONS
// ============================================================================

async function deleteCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.campaignId) return { success: false, error: 'campaignId is required' };
  return apiCall('DELETE', `/campaigns/${params.campaignId}`, creds);
}

async function getCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.campaignId) return { success: false, error: 'campaignId is required' };
  return apiCall('GET', `/campaigns/${params.campaignId}`, creds);
}

async function getAllCampaigns(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const options = params.options || {};
  const limit = params.returnAll ? 1000 : (params.limit || 10);

  const parts: string[] = [`count=${Math.min(limit, 1000)}`];
  if (options.status) parts.push(`status=${options.status}`);
  if (options.listId) parts.push(`list_id=${options.listId}`);
  if (options.sinceCreateTime) parts.push(`since_create_time=${options.sinceCreateTime}`);
  if (options.beforeCreateTime) parts.push(`before_create_time=${options.beforeCreateTime}`);
  if (options.sinceSendTime) parts.push(`since_send_time=${options.sinceSendTime}`);
  if (options.beforeSendTime) parts.push(`before_send_time=${options.beforeSendTime}`);
  if (options.sortField) parts.push(`sort_field=${options.sortField}`);
  if (options.sortDirection) parts.push(`sort_dir=${options.sortDirection}`);

  if (params.returnAll) {
    return await paginateMailchimp('/campaigns', parts.join('&'), creds, 'campaigns');
  }

  return apiCall('GET', `/campaigns?${parts.join('&')}`, creds);
}

async function replicateCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.campaignId) return { success: false, error: 'campaignId is required' };
  return apiCall('POST', `/campaigns/${params.campaignId}/actions/replicate`, creds);
}

async function resendCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.campaignId) return { success: false, error: 'campaignId is required' };
  return apiCall('POST', `/campaigns/${params.campaignId}/actions/create-resend`, creds);
}

async function sendCampaign(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.campaignId) return { success: false, error: 'campaignId is required' };
  return apiCall('POST', `/campaigns/${params.campaignId}/actions/send`, creds);
}

// ============================================================================
// TRIGGER: PROCESS WEBHOOK
// ============================================================================

async function processWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  // Mailchimp webhook GET is for verification — return empty OK
  if (params.httpMethod === 'GET') {
    return { success: true, data: { verified: true } };
  }

  return {
    success: true,
    data: {
      type: body.type,
      firedAt: body.fired_at,
      data: body.data,
      payload: body,
    },
    meta: { type: 'trigger', event: body.type },
  };
}

// ============================================================================
// PAGINATION
// ============================================================================

async function paginateMailchimp(
  basePath: string,
  initialQuery: string,
  creds: ResolvedCredentials,
  dataKey: string,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let offset = 0;
  let pages = 0;

  while (pages < maxPages) {
    const qs = `${initialQuery}&offset=${offset}`;
    const result = await apiCall('GET', `${basePath}?${qs}`, creds);
    if (!result.success) return result;

    const items = result.data?.[dataKey] || [];
    allItems.push(...items);

    if (items.length < 1000) break;
    offset += items.length;
    pages++;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}
