// app/api/integrations/orchestrator/googleSheets/appendRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { spreadsheet_id, sheet_name = 'Sheet1', values, raw_values } = await req.json();

    if (!spreadsheet_id) {
      return NextResponse.json({ success: false, error: 'spreadsheet_id is required' }, { status: 400 });
    }

    if (!values && !raw_values) {
      return NextResponse.json(
        { success: false, error: 'Either values or raw_values is required' },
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

    // Si tenemos values (objeto), primero necesitamos obtener los headers
    let rowData: string[];
    
    if (raw_values) {
      rowData = raw_values;
    } else {
      // Obtener headers para mapear valores
      const headersUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodeURIComponent(sheet_name)}!1:1`;
      const headersResponse = await fetch(headersUrl, {
        headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
      });
      
      if (!headersResponse.ok) {
        return NextResponse.json(
          { success: false, error: 'Failed to read headers' },
          { status: 500 }
        );
      }
      
      const headersData = await headersResponse.json();
      const headers = headersData.values?.[0] || [];
      
      rowData = headers.map((header: string) => values[header] || '');
    }

    // Append row
    const range = encodeURIComponent(`${sheet_name}!A:Z`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    
    const response = await fetch(url, {
      method: 'POST',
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
        updatedRange: data.updates?.updatedRange,
        updatedRows: data.updates?.updatedRows,
      },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Append] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
