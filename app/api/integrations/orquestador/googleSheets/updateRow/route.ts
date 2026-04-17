// app/api/integrations/orchestrator/googleSheets/updateRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { spreadsheet_id, sheet_name = 'Sheet1', row_number, values, range: customRange } = await req.json();

    if (!spreadsheet_id) {
      return NextResponse.json({ success: false, error: 'spreadsheet_id is required' }, { status: 400 });
    }

    if (!row_number && !customRange) {
      return NextResponse.json(
        { success: false, error: 'Either row_number or range is required' },
        { status: 400 }
      );
    }

    const credentials = await getUserCredentials(userId, 'googlesheets', 'oauth2');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Google Sheets credentials not configured' },
        { status: 401 }
      );
    }

    let updateRange: string;
    let rowData: string[];

    if (customRange) {
      updateRange = `${sheet_name}!${customRange}`;
      rowData = Object.values(values);
    } else {
      // Obtener headers
      const headersUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodeURIComponent(sheet_name)}!1:1`;
      const headersResponse = await fetch(headersUrl, {
        headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
      });
      
      const headersData = await headersResponse.json();
      const headers = headersData.values?.[0] || [];
      
      rowData = headers.map((header: string) => values[header] ?? '');
      updateRange = `${sheet_name}!A${row_number}:${String.fromCharCode(64 + headers.length)}${row_number}`;
    }

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`;
    
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [rowData],
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error?.message || `Google Sheets error: ${response.status}` },
        { status: response.status }
      );
    }

    const data = await response.json();

    return NextResponse.json({
      success: true,
      data: {
        updatedRange: data.updatedRange,
        updatedRows: data.updatedRows,
      },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Update] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
