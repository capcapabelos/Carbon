// app/api/integrations/orquestador/airtable/route.ts
// API Handler para Airtable - CRUD de registros
// 🔥 v1.0

import { NextRequest, NextResponse } from 'next/server';
import { getAirtableCredentials, validateCredentials } from '@/lib/helper/credentials';

const AIRTABLE_API = 'https://api.airtable.com/v0';

// ============================================================================
// TYPES
// ============================================================================

interface AirtableRecord {
  id: string;
  fields: Record<string, any>;
  createdTime?: string;
}

interface AirtableResponse {
  records: AirtableRecord[];
  offset?: string;
}

// ============================================================================
// HELPER: Get Auth Headers
// ============================================================================

async function getAuthHeaders(userId: string): Promise<{ headers: Record<string, string> | null; error?: string }> {
  const credentials = await getAirtableCredentials(userId, 'access_token');
  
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
// POST: Main Handler
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const body = await req.json();
    const { action, baseId, tableId, ...params } = body;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Action required' }, { status: 400 });
    }

    if (!baseId || !tableId) {
      return NextResponse.json({ success: false, error: 'baseId and tableId are required' }, { status: 400 });
    }

    const { headers, error } = await getAuthHeaders(userId);
    if (!headers) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    const baseUrl = `${AIRTABLE_API}/${baseId}/${tableId}`;

    switch (action) {
      case 'list':
      case 'getAll':
        return handleList(baseUrl, headers, params);
      
      case 'get':
        return handleGet(baseUrl, headers, params);
      
      case 'create':
        return handleCreate(baseUrl, headers, params);
      
      case 'update':
        return handleUpdate(baseUrl, headers, params);
      
      case 'delete':
        return handleDelete(baseUrl, headers, params);
      
      case 'search':
        return handleSearch(baseUrl, headers, params);
      
      default:
        return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
    }

  } catch (error: any) {
    console.error('[Airtable Handler] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ============================================================================
// ACTION HANDLERS
// ============================================================================

async function handleList(
  baseUrl: string,
  headers: Record<string, string>,
  params: { maxRecords?: number; view?: string; formula?: string; sort?: any[] }
) {
  const url = new URL(baseUrl);
  
  if (params.maxRecords) url.searchParams.set('maxRecords', String(params.maxRecords));
  if (params.view) url.searchParams.set('view', params.view);
  if (params.formula) url.searchParams.set('filterByFormula', params.formula);
  if (params.sort) {
    params.sort.forEach((s, i) => {
      url.searchParams.set(`sort[${i}][field]`, s.field);
      url.searchParams.set(`sort[${i}][direction]`, s.direction || 'asc');
    });
  }

  const response = await fetch(url.toString(), { headers });
  const data: AirtableResponse = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: (data as any).error?.message || 'Failed to list records' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: data.records,
    offset: data.offset,
    count: data.records.length,
  });
}

async function handleGet(
  baseUrl: string,
  headers: Record<string, string>,
  params: { recordId: string }
) {
  if (!params.recordId) {
    return NextResponse.json({ success: false, error: 'recordId is required' }, { status: 400 });
  }

  const response = await fetch(`${baseUrl}/${params.recordId}`, { headers });
  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Record not found' }, { status: response.status });
  }

  return NextResponse.json({ success: true, data });
}

async function handleCreate(
  baseUrl: string,
  headers: Record<string, string>,
  params: { fields: Record<string, any> | Record<string, any>[]; typecast?: boolean }
) {
  if (!params.fields) {
    return NextResponse.json({ success: false, error: 'fields is required' }, { status: 400 });
  }

  const records = Array.isArray(params.fields) 
    ? params.fields.map(f => ({ fields: f }))
    : [{ fields: params.fields }];

  const response = await fetch(baseUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ records, typecast: params.typecast ?? true }),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to create record' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: data.records,
    message: `Created ${data.records.length} record(s)`,
  });
}

async function handleUpdate(
  baseUrl: string,
  headers: Record<string, string>,
  params: { recordId?: string; records?: any[]; fields?: Record<string, any>; typecast?: boolean }
) {
  let records: any[];

  if (params.records) {
    records = params.records;
  } else if (params.recordId && params.fields) {
    records = [{ id: params.recordId, fields: params.fields }];
  } else {
    return NextResponse.json({ success: false, error: 'recordId+fields or records array required' }, { status: 400 });
  }

  const response = await fetch(baseUrl, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ records, typecast: params.typecast ?? true }),
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to update record' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: data.records,
    message: `Updated ${data.records.length} record(s)`,
  });
}

async function handleDelete(
  baseUrl: string,
  headers: Record<string, string>,
  params: { recordId?: string; recordIds?: string[] }
) {
  const ids = params.recordIds || (params.recordId ? [params.recordId] : []);
  
  if (ids.length === 0) {
    return NextResponse.json({ success: false, error: 'recordId or recordIds required' }, { status: 400 });
  }

  const url = new URL(baseUrl);
  ids.forEach(id => url.searchParams.append('records[]', id));

  const response = await fetch(url.toString(), {
    method: 'DELETE',
    headers,
  });

  const data = await response.json();

  if (!response.ok) {
    return NextResponse.json({ success: false, error: data.error?.message || 'Failed to delete record' }, { status: response.status });
  }

  return NextResponse.json({
    success: true,
    data: data.records,
    message: `Deleted ${data.records.length} record(s)`,
  });
}

async function handleSearch(
  baseUrl: string,
  headers: Record<string, string>,
  params: { formula: string; maxRecords?: number; view?: string }
) {
  if (!params.formula) {
    return NextResponse.json({ success: false, error: 'formula is required for search' }, { status: 400 });
  }

  return handleList(baseUrl, headers, params);
}