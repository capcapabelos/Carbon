// lib/executors/services/gmail.executor.ts
// ============================================================================
// Gmail Executor — messages, drafts, labels & threads via Gmail API
// Also handles GmailTrigger polling logic.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export const gmailExecutor: ServiceExecutor = {
  name: 'Gmail',

  supportedOperations: [
    // Messages
    'message:send',
    'message:reply',
    'message:get',
    'message:getAll',
    'message:delete',
    'message:markAsRead',
    'message:markAsUnread',
    'message:addLabels',
    'message:removeLabels',
    // Drafts
    'draft:create',
    'draft:get',
    'draft:getAll',
    'draft:delete',
    // Trigger
    'trigger:messageReceived',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Messages ──
      case 'message:send':          return await sendMessage(parameters, credentials);
      case 'message:reply':         return await replyToMessage(parameters, credentials);
      case 'message:get':           return await getMessage(parameters, credentials);
      case 'message:getAll':        return await getAllMessages(parameters, credentials);
      case 'message:delete':        return await deleteMessage(parameters, credentials);
      case 'message:markAsRead':    return await modifyLabels(parameters, credentials, [], ['UNREAD']);
      case 'message:markAsUnread':  return await modifyLabels(parameters, credentials, ['UNREAD'], []);
      case 'message:addLabels':     return await modifyLabels(parameters, credentials, parameters.labels || [], []);
      case 'message:removeLabels':  return await modifyLabels(parameters, credentials, [], parameters.labels || []);

      // ── Drafts ──
      case 'draft:create':   return await createDraft(parameters, credentials);
      case 'draft:get':      return await getDraft(parameters, credentials);
      case 'draft:getAll':   return await getAllDrafts(parameters, credentials);
      case 'draft:delete':   return await deleteDraft(parameters, credentials);

      // ── Trigger ──
      case 'trigger:messageReceived': return await pollNewMessages(parameters, credentials);

      default:
        return { success: false, error: `Gmail: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await fetch(`${GMAIL_API}/profile`, {
        headers: { Authorization: `Bearer ${getToken(credentials)}` },
      });
      if (!res.ok) return { success: false, error: `Gmail API returned ${res.status}` };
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
    const res = await fetch(`${GMAIL_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Gmail API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Gmail request failed: ${error.message}` };
  }
}

/**
 * Build an RFC 2822 email and base64url-encode it for the Gmail API.
 */
function buildRawEmail(params: Record<string, any>): string {
  const options = params.options || {};
  const lines: string[] = [];

  lines.push(`To: ${params.to}`);
  if (options.cc) lines.push(`Cc: ${options.cc}`);
  if (options.bcc) lines.push(`Bcc: ${options.bcc}`);
  if (params.subject) lines.push(`Subject: ${params.subject}`);
  if (options.replyTo) lines.push(`Reply-To: ${options.replyTo}`);
  if (params.inReplyTo) lines.push(`In-Reply-To: ${params.inReplyTo}`);
  if (params.references) lines.push(`References: ${params.references}`);

  const isHtml = params.emailType === 'html';
  lines.push(`Content-Type: ${isHtml ? 'text/html' : 'text/plain'}; charset=utf-8`);
  lines.push('MIME-Version: 1.0');
  lines.push('');
  lines.push(params.message || '');

  const raw = lines.join('\r\n');
  // base64url encode
  const encoded = Buffer.from(raw)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return encoded;
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.to) return { success: false, error: 'to (recipient) is required' };
  if (!params.subject) return { success: false, error: 'subject is required' };

  const raw = buildRawEmail(params);
  return apiCall('POST', '/messages/send', creds, { raw });
}

async function replyToMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  if (!params.to) return { success: false, error: 'to (recipient) is required' };

  // Get original message for threading
  const original = await apiCall('GET', `/messages/${params.messageId}?format=metadata&metadataHeaders=Subject&metadataHeaders=Message-Id`, creds);
  if (!original.success) return original;

  const headers = original.data?.payload?.headers || [];
  const messageIdHeader = headers.find((h: any) => h.name === 'Message-Id')?.value;
  const subjectHeader = headers.find((h: any) => h.name === 'Subject')?.value;

  const enriched = {
    ...params,
    subject: params.subject || (subjectHeader ? `Re: ${subjectHeader}` : 'Re:'),
    inReplyTo: messageIdHeader,
    references: messageIdHeader,
  };

  const raw = buildRawEmail(enriched);
  return apiCall('POST', '/messages/send', creds, {
    raw,
    threadId: original.data?.threadId,
  });
}

async function getMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  return apiCall('GET', `/messages/${params.messageId}?format=full`, creds);
}

async function getAllMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  if (filters.q) parts.push(`q=${encodeURIComponent(filters.q)}`);
  if (filters.labelIds?.length) {
    for (const label of filters.labelIds) parts.push(`labelIds=${label}`);
  }
  if (filters.includeSpamTrash) parts.push('includeSpamTrash=true');

  const limit = params.limit || 50;
  parts.push(`maxResults=${limit}`);

  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';
  const listResult = await apiCall('GET', `/messages${qs}`, creds);
  if (!listResult.success) return listResult;

  const messageIds: string[] = (listResult.data?.messages || []).map((m: any) => m.id);

  // Fetch full details for each message
  const messages: any[] = [];
  for (const id of messageIds) {
    const msgResult = await apiCall('GET', `/messages/${id}?format=full`, creds);
    if (msgResult.success) messages.push(msgResult.data);
  }

  return {
    success: true,
    data: messages,
    meta: { totalEstimate: listResult.data?.resultSizeEstimate, returned: messages.length },
  };
}

async function deleteMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };
  // Move to Trash (safer than permanent delete)
  return apiCall('POST', `/messages/${params.messageId}/trash`, creds);
}

async function modifyLabels(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  addLabelIds: string[],
  removeLabelIds: string[],
): Promise<ExecuteResponse> {
  if (!params.messageId) return { success: false, error: 'messageId is required' };

  const body: any = {};
  if (addLabelIds.length > 0) body.addLabelIds = addLabelIds;
  if (removeLabelIds.length > 0) body.removeLabelIds = removeLabelIds;

  return apiCall('POST', `/messages/${params.messageId}/modify`, creds, body);
}

// ============================================================================
// DRAFT OPERATIONS
// ============================================================================

async function createDraft(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.to) return { success: false, error: 'to (recipient) is required' };

  const raw = buildRawEmail(params);
  return apiCall('POST', '/drafts', creds, { message: { raw } });
}

async function getDraft(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.draftId && !params.messageId) return { success: false, error: 'draftId is required' };
  const id = params.draftId || params.messageId;
  return apiCall('GET', `/drafts/${id}?format=full`, creds);
}

async function getAllDrafts(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.limit || 50;
  return apiCall('GET', `/drafts?maxResults=${limit}`, creds);
}

async function deleteDraft(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.draftId && !params.messageId) return { success: false, error: 'draftId is required' };
  const id = params.draftId || params.messageId;
  return apiCall('DELETE', `/drafts/${id}`, creds);
}

// ============================================================================
// TRIGGER: POLL NEW MESSAGES
// ============================================================================

/**
 * Poll for new messages since last check.
 * The trigger infrastructure provides lastPollTime in params.
 */
async function pollNewMessages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  // Build query
  let query = filters.q || '';
  if (filters.readStatus === 'unread') query += ' is:unread';
  else if (filters.readStatus === 'read') query += ' is:read';
  if (query.trim()) parts.push(`q=${encodeURIComponent(query.trim())}`);

  if (filters.labelIds?.length) {
    for (const label of filters.labelIds) parts.push(`labelIds=${label}`);
  }

  parts.push('maxResults=50');

  const qs = `?${parts.join('&')}`;
  const listResult = await apiCall('GET', `/messages${qs}`, creds);
  if (!listResult.success) return listResult;

  const messageIds: string[] = (listResult.data?.messages || []).map((m: any) => m.id);
  const messages: any[] = [];

  for (const id of messageIds) {
    const msgResult = await apiCall('GET', `/messages/${id}?format=full`, creds);
    if (msgResult.success) messages.push(msgResult.data);
  }

  // Mark as read if option set
  const options = params.options || {};
  if (options.markAsRead) {
    for (const id of messageIds) {
      await apiCall('POST', `/messages/${id}/modify`, creds, { removeLabelIds: ['UNREAD'] });
    }
  }

  return {
    success: true,
    data: messages,
    meta: { polled: messages.length, type: 'trigger' },
  };
}