// lib/executors/services/microsoftOutlook.executor.ts
// ============================================================================
// Microsoft Outlook Executor — messages, drafts, folders, calendars, contacts, attachments + trigger
// All via Microsoft Graph API v1.0
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0/me';

export const microsoftOutlookExecutor: ServiceExecutor = {
  name: 'Microsoft Outlook',

  supportedOperations: [
    'message:delete', 'message:get', 'message:getAll', 'message:move', 'message:reply', 'message:send', 'message:update',
    'draft:create', 'draft:delete', 'draft:get', 'draft:send', 'draft:update',
    'folder:create', 'folder:delete', 'folder:get', 'folder:getAll', 'folder:update',
    'folderMessage:getAll',
    'messageAttachment:add', 'messageAttachment:download', 'messageAttachment:get', 'messageAttachment:getAll',
    'calendar:getAll',
    'calendarEvent:create', 'calendarEvent:delete', 'calendarEvent:get', 'calendarEvent:getAll', 'calendarEvent:update',
    'contact:create', 'contact:delete', 'contact:get', 'contact:getAll', 'contact:update',
    'trigger:messageReceived',
  ],

  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    // Message — email actions driven by OT workflows
    'message:send':   'outbound',
    'message:reply':  'outbound',
    'message:move':   'outbound',
    'message:update': 'outbound',

    // Draft — OT → draft for review → send
    'draft:create':   'outbound',
    'draft:send':     'outbound',
    'draft:update':   'outbound',

    // Calendar Event — OT-triggered meeting lifecycle
    'calendarEvent:create': 'outbound',
    'calendarEvent:update': 'outbound',
    'calendarEvent:delete': 'outbound',

    // Attachment write
    'messageAttachment:add': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Messages
      case 'message:delete':  return await apiCall('DELETE', `/messages/${parameters.messageId}`, credentials);
      case 'message:get':     return await apiCall('GET', `/messages/${parameters.messageId}`, credentials);
      case 'message:getAll':  return await getAllMessages(parameters, credentials);
      case 'message:move':    return await moveMessage(parameters, credentials);
      case 'message:reply':   return await replyMessage(parameters, credentials);
      case 'message:send':    return await sendMessage(parameters, credentials);
      case 'message:update':  return await apiCall('PATCH', `/messages/${parameters.messageId}`, credentials, parameters.updateFields || {});

      // Drafts
      case 'draft:create': return await createDraft(parameters, credentials);
      case 'draft:delete': return await apiCall('DELETE', `/messages/${parameters.draftId}`, credentials);
      case 'draft:get':    return await apiCall('GET', `/messages/${parameters.draftId}`, credentials);
      case 'draft:send':   return await apiCall('POST', `/messages/${parameters.draftId}/send`, credentials);
      case 'draft:update': return await apiCall('PATCH', `/messages/${parameters.draftId}`, credentials, parameters.updateFields || {});

      // Folders
      case 'folder:create': return await apiCall('POST', '/mailFolders', credentials, { displayName: parameters.displayName });
      case 'folder:delete': return await apiCall('DELETE', `/mailFolders/${parameters.folderId}`, credentials);
      case 'folder:get':    return await apiCall('GET', `/mailFolders/${parameters.folderId}`, credentials);
      case 'folder:getAll': return await getAll('/mailFolders', parameters, credentials);
      case 'folder:update': return await apiCall('PATCH', `/mailFolders/${parameters.folderId}`, credentials, { displayName: parameters.displayName });

      // Folder Messages
      case 'folderMessage:getAll': return await getAllMessages(parameters, credentials);

      // Attachments
      case 'messageAttachment:add':      return await addAttachment(parameters, credentials);
      case 'messageAttachment:download': return await downloadAttachment(parameters, credentials);
      case 'messageAttachment:get':      return await apiCall('GET', `/messages/${parameters.messageId}/attachments/${parameters.attachmentId}`, credentials);
      case 'messageAttachment:getAll':   return await getAll(`/messages/${parameters.messageId}/attachments`, parameters, credentials);

      // Calendars
      case 'calendar:getAll': return await getAll('/calendars', parameters, credentials);

      // Calendar Events
      case 'calendarEvent:create': return await createCalendarEvent(parameters, credentials);
      case 'calendarEvent:delete': return await apiCall('DELETE', `/events/${parameters.eventId}`, credentials);
      case 'calendarEvent:get':    return await apiCall('GET', `/events/${parameters.eventId}`, credentials);
      case 'calendarEvent:getAll': return await getCalendarEvents(parameters, credentials);
      case 'calendarEvent:update': return await apiCall('PATCH', `/events/${parameters.eventId}`, credentials, parameters.updateFields || {});

      // Contacts
      case 'contact:create': return await apiCall('POST', '/contacts', credentials, parameters);
      case 'contact:delete': return await apiCall('DELETE', `/contacts/${parameters.contactId}`, credentials);
      case 'contact:get':    return await apiCall('GET', `/contacts/${parameters.contactId}`, credentials);
      case 'contact:getAll': return await getAll('/contacts', parameters, credentials);
      case 'contact:update': return await apiCall('PATCH', `/contacts/${parameters.contactId}`, credentials, parameters.updateFields || {});

      // Trigger
      case 'trigger:messageReceived': return await pollMessages(parameters, credentials);

      default:
        return { success: false, error: `Outlook: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/mailFolders?$top=1`, { headers: authHeaders(credentials) });
      if (!res.ok) return { success: false, error: `Outlook API returned ${res.status}` };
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
  return { 'Authorization': `Bearer ${getToken(creds)}`, 'Content-Type': 'application/json' };
}

function resolveLocator(param: any): string {
  if (!param) return '';
  if (typeof param === 'string') return param;
  return param.value || param.id || '';
}

async function apiCall(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });
    if (res.status === 204 || res.status === 202) return { success: true, data: { success: true } };
    const data = await res.json();
    if (!res.ok) return { success: false, error: `Outlook API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Outlook request failed: ${error.message}` };
  }
}

async function paginateOData(path: string, creds: ResolvedCredentials, maxPages: number = 50): Promise<ExecuteResponse> {
  const all: any[] = [];
  let url: string | null = `${GRAPH_API}${path}`;
  let pages = 0;
  while (url && pages < maxPages) {
    const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
    const data: any = await res.json();
    if (!res.ok) return { success: false, error: `Outlook API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    if (data.value) all.push(...data.value);
    url = data['@odata.nextLink'] || null;
    pages++;
  }
  return { success: true, data: all, meta: { total: all.length } };
}

function toRecipients(emails: string): any[] {
  return emails.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }));
}

async function getAll(basePath: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';
  if (params.returnAll) return paginateOData(basePath, creds);
  return apiCall('GET', `${basePath}${qs}`, creds);
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.toRecipients) return { success: false, error: 'toRecipients is required' };

  const additional = params.additionalFields || {};
  const message: any = {
    toRecipients: toRecipients(params.toRecipients),
    subject: params.subject || '',
    body: {
      contentType: params.bodyContentType || 'html',
      content: params.bodyContent || '',
    },
  };

  if (additional.ccRecipients) message.ccRecipients = toRecipients(additional.ccRecipients);
  if (additional.bccRecipients) message.bccRecipients = toRecipients(additional.bccRecipients);
  if (additional.importance) message.importance = additional.importance;
  if (additional.isReadReceiptRequested) message.isReadReceiptRequested = true;
  if (additional.replyTo) message.replyTo = toRecipients(additional.replyTo);

  const saveToSent = additional.saveToSentItems !== false;

  return apiCall('POST', '/sendMail', creds, { message, saveToSentItems: saveToSent });
}

async function getAllMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const folderId = resolveLocator(filters.folderId);
  const basePath = folderId ? `/mailFolders/${folderId}/messages` : '/messages';

  const parts: string[] = [];
  if (filters.filter) parts.push(`$filter=${encodeURIComponent(filters.filter)}`);
  if (filters.hasAttachments) parts.push(`$filter=hasAttachments eq true`);

  const limit = params.returnAll ? undefined : (params.limit || 50);
  if (limit) parts.push(`$top=${limit}`);

  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';

  if (params.returnAll) return paginateOData(`${basePath}${qs}`, creds);
  return apiCall('GET', `${basePath}${qs}`, creds);
}

async function moveMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  const folderId = resolveLocator(params.folderId);
  if (!folderId) return { success: false, error: 'folderId is required' };
  return apiCall('POST', `/messages/${params.messageId}/move`, creds, { destinationId: folderId });
}

async function replyMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  const endpoint = params.replyAll ? 'replyAll' : 'reply';
  return apiCall('POST', `/messages/${params.messageId}/${endpoint}`, creds, { comment: params.comment || '' });
}

async function createDraft(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: any = {};
  if (params.toRecipients) body.toRecipients = toRecipients(params.toRecipients);
  if (params.subject) body.subject = params.subject;
  if (params.bodyContent) body.body = { contentType: params.bodyContentType || 'html', content: params.bodyContent };
  return apiCall('POST', '/messages', creds, body);
}

// ============================================================================
// ATTACHMENT OPERATIONS
// ============================================================================

async function addAttachment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  const body = {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: params.name || 'attachment',
    contentBytes: params.contentBytes || '',
    contentType: params.contentType || 'application/octet-stream',
  };
  return apiCall('POST', `/messages/${params.messageId}/attachments`, creds, body);
}

async function downloadAttachment(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId || !params.attachmentId) return { success: false, error: 'messageId and attachmentId are required' };
  return apiCall('GET', `/messages/${params.messageId}/attachments/${params.attachmentId}/$value`, creds);
}

// ============================================================================
// CALENDAR EVENT OPERATIONS
// ============================================================================

async function createCalendarEvent(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const calId = resolveLocator(params.calendarId);
  const path = calId ? `/calendars/${calId}/events` : '/events';
  const body: any = {};
  if (params.subject) body.subject = params.subject;
  if (params.start) body.start = { dateTime: params.start, timeZone: params.timeZone || 'UTC' };
  if (params.end) body.end = { dateTime: params.end, timeZone: params.timeZone || 'UTC' };
  if (params.attendees) body.attendees = params.attendees.split(',').map((e: string) => ({ emailAddress: { address: e.trim() }, type: 'required' }));
  if (params.body) body.body = { contentType: 'html', content: params.body };
  return apiCall('POST', path, creds, body);
}

async function getCalendarEvents(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const calId = resolveLocator(params.calendarId);
  const path = calId ? `/calendars/${calId}/events` : '/events';
  return getAll(path, params, creds);
}

// ============================================================================
// TRIGGER: POLL MESSAGES
// ============================================================================

async function pollMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const folderId = resolveLocator(params.folderId);
  const basePath = folderId ? `/mailFolders/${folderId}/messages` : '/messages';
  const options = params.options || {};
  const filters = params.filters || {};
  const maxResults = options.maxResults || 10;

  const parts: string[] = [`$top=${maxResults}`, '$orderby=receivedDateTime desc'];
  if (params.lastTimestamp) parts.push(`$filter=receivedDateTime gt ${params.lastTimestamp}`);
  if (filters.readStatus === 'unread') parts.push(`$filter=isRead eq false`);
  if (filters.readStatus === 'read') parts.push(`$filter=isRead eq true`);
  if (filters.hasAttachments) parts.push(`$filter=hasAttachments eq true`);

  const qs = `?${parts.join('&')}`;
  const result = await apiCall('GET', `${basePath}${qs}`, creds);
  if (!result.success) return result;

  const messages = result.data?.value || [];

  // Mark as read if configured
  if (options.markAsRead && messages.length > 0) {
    for (const msg of messages) {
      await apiCall('PATCH', `/messages/${msg.id}`, creds, { isRead: true });
    }
  }

  const latestTs = messages.length > 0 ? messages[0].receivedDateTime : params.lastTimestamp;

  return {
    success: true,
    data: messages,
    meta: { type: 'trigger', event: 'messageReceived', count: messages.length, snapshot: { lastTimestamp: latestTs } },
  };
}
