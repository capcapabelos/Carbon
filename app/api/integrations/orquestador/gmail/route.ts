// app/api/integrations/orquestador/gmail/route.ts
// API Handler para Gmail - Envío/lectura de emails
// 🔥 v1.0

import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

// ============================================================================
// HELPER: Get Auth Headers
// ============================================================================

async function getAuthHeaders(userId: string): Promise<{ headers: Record<string, string> | null; error?: string }> {
  const credentials = await getGmailCredentials(userId);
  
  const validation = validateCredentials(credentials, ['accessToken']);
  if (!validation.valid) {
    return { headers: null, error: `Missing credentials: ${validation.missing.join(', ')}` };
  }
  
  return {
    headers: {
      'Authorization': `Bearer ${credentials!.accessToken}`,
      'Content-Type': 'application/json',
    },
  };
}

// ============================================================================
// HELPER: Build MIME message
// ============================================================================

function buildMimeMessage(params: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  isHtml?: boolean;
}): string {
  const boundary = '----=_Part_' + Date.now();
  const contentType = params.isHtml ? 'text/html' : 'text/plain';
  
  let message = '';
  message += `To: ${params.to}\r\n`;
  message += `Subject: ${params.subject}\r\n`;
  if (params.cc) message += `Cc: ${params.cc}\r\n`;
  if (params.bcc) message += `Bcc: ${params.bcc}\r\n`;
  if (params.replyTo) message += `Reply-To: ${params.replyTo}\r\n`;
  message += `Content-Type: ${contentType}; charset=utf-8\r\n`;
  message += `\r\n${params.body}`;
  
  return Buffer.from(message).toString('base64url');
}

// ============================================================================
// POST: Main Handler
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const body = await req.json();
    const { action, ...params } = body;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Action required' }, { status: 400 });
    }

    const { headers, error } = await getAuthHeaders(userId);
    if (!headers) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    switch (action) {
      case 'send':
        return handleSend(headers, params);
      
      case 'list':
      case 'getAll':
        return handleList(headers, params);
      
      case 'get':
        return handleGet(headers, params);
      
      case 'delete':
        return handleDelete(headers, params);
      
      case 'trash':
        return handleTrash(headers, params);
      
      case 'untrash':
        return handleUntrash(headers, params);
      
      case 'markAsRead':
        return handleModifyLabels(headers, params, { removeLabelIds: ['UNREAD'] });
      
      case 'markAsUnread':
        return handleModifyLabels(headers, params, { addLabelIds: ['UNREAD'] });
      
      case 'addLabels':
        return handleModifyLabels(headers, params, { addLabelIds: params.labelIds });
      
      case 'removeLabels':
        return handleModifyLabels(headers, params, { removeLabelIds: params.labelIds });
      
      case 'getLabels':
        return handleGetLabels(headers);
      
      case 'getProfile':
        return handleGetProfile(headers);
      
      case 'reply':
        return handleReply(headers, params);
      
      case 'createDraft':
        return handleCreateDraft(headers, params);
      
      default:
        return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
    }

  } catch (error: any) {
    console.error('[Gmail Handler] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ============================================================================
// ACTION HANDLERS
// ============================================================================

async function handleSend(
  headers: Record<string, string>,
  params: { to: string; subject: string; body: string; cc?: string; bcc?: string; replyTo?: string; isHtml?: boolean }
) {
  if (!params.to || !params.subject || !params.body) {
    return NextResponse.json({ success: false, error: 'to, subject, and body are required' }, { status: 400 });
  }

  const raw = buildMimeMessage(params);

  const response = await fetch(`${GMAIL_API}/users/me/messages/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ raw }),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to send email' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: { messageId: data.id, threadId: data.threadId },
    message: `Email sent to ${params.to}`,
  });
}

async function handleList(
  headers: Record<string, string>,
  params: { maxResults?: number; query?: string; labelIds?: string[]; includeSpamTrash?: boolean }
) {
  const url = new URL(`${GMAIL_API}/users/me/messages`);
  
  if (params.maxResults) url.searchParams.set('maxResults', String(params.maxResults));
  if (params.query) url.searchParams.set('q', params.query);
  if (params.labelIds) params.labelIds.forEach(l => url.searchParams.append('labelIds', l));
  if (params.includeSpamTrash) url.searchParams.set('includeSpamTrash', 'true');

  const response = await fetch(url.toString(), { headers });
  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to list messages' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: data.messages || [],
    nextPageToken: data.nextPageToken,
    count: data.messages?.length || 0,
  });
}

async function handleGet(
  headers: Record<string, string>,
  params: { messageId: string; format?: 'full' | 'metadata' | 'minimal' | 'raw' }
) {
  if (!params.messageId) {
    return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
  }

  const url = new URL(`${GMAIL_API}/users/me/messages/${params.messageId}`);
  if (params.format) url.searchParams.set('format', params.format);

  const response = await fetch(url.toString(), { headers });
  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Message not found' }, { status: response.status });
  }

  // Parse headers for convenience
  const emailHeaders: Record<string, string> = {};
  if (data.payload?.headers) {
    for (const h of data.payload.headers) {
      emailHeaders[h.name.toLowerCase()] = h.value;
    }
  }

  return NextResponse.json({
    success: true,
    data: {
      ...data,
      parsedHeaders: emailHeaders,
    },
  });
}

async function handleDelete(
  headers: Record<string, string>,
  params: { messageId: string }
) {
  if (!params.messageId) {
    return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
  }

  const response = await fetch(`${GMAIL_API}/users/me/messages/${params.messageId}`, {
    method: 'DELETE',
    headers,
  });

  if (!response.ok) {
    const data = await response.json();
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to delete message' }, { status: response.status });
  }

  return NextResponse.json({ success: true, message: 'Message permanently deleted' });
}

async function handleTrash(
  headers: Record<string, string>,
  params: { messageId: string }
) {
  if (!params.messageId) {
    return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
  }

  const response = await fetch(`${GMAIL_API}/users/me/messages/${params.messageId}/trash`, {
    method: 'POST',
    headers,
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to trash message' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data, message: 'Message moved to trash' });
}

async function handleUntrash(
  headers: Record<string, string>,
  params: { messageId: string }
) {
  if (!params.messageId) {
    return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
  }

  const response = await fetch(`${GMAIL_API}/users/me/messages/${params.messageId}/untrash`, {
    method: 'POST',
    headers,
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to untrash message' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data, message: 'Message restored from trash' });
}

async function handleModifyLabels(
  headers: Record<string, string>,
  params: { messageId: string },
  modifications: { addLabelIds?: string[]; removeLabelIds?: string[] }
) {
  if (!params.messageId) {
    return NextResponse.json({ success: false, error: 'messageId is required' }, { status: 400 });
  }

  const response = await fetch(`${GMAIL_API}/users/me/messages/${params.messageId}/modify`, {
    method: 'POST',
    headers,
    body: JSON.stringify(modifications),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to modify labels' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data, message: 'Labels modified' });
}

async function handleGetLabels(headers: Record<string, string>) {
  const response = await fetch(`${GMAIL_API}/users/me/labels`, { headers });
  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to get labels' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data: data.labels || [] });
}

async function handleGetProfile(headers: Record<string, string>) {
  const response = await fetch(`${GMAIL_API}/users/me/profile`, { headers });
  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to get profile' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data });
}

async function handleReply(
  headers: Record<string, string>,
  params: { messageId: string; threadId: string; to: string; subject: string; body: string; isHtml?: boolean }
) {
  if (!params.messageId || !params.threadId || !params.body) {
    return NextResponse.json({ success: false, error: 'messageId, threadId, and body are required' }, { status: 400 });
  }

  const raw = buildMimeMessage({
    to: params.to,
    subject: params.subject?.startsWith('Re:') ? params.subject : `Re: ${params.subject}`,
    body: params.body,
    isHtml: params.isHtml,
  });

  const response = await fetch(`${GMAIL_API}/users/me/messages/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ raw, threadId: params.threadId }),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to send reply' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: { messageId: data.id, threadId: data.threadId },
    message: 'Reply sent',
  });
}

async function handleCreateDraft(
  headers: Record<string, string>,
  params: { to: string; subject: string; body: string; cc?: string; bcc?: string; isHtml?: boolean }
) {
  if (!params.to || !params.subject || !params.body) {
    return NextResponse.json({ success: false, error: 'to, subject, and body are required' }, { status: 400 });
  }

  const raw = buildMimeMessage(params);

  const response = await fetch(`${GMAIL_API}/users/me/drafts`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message: { raw } }),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to create draft' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: { draftId: data.id, messageId: data.message?.id },
    message: 'Draft created',
  });
}