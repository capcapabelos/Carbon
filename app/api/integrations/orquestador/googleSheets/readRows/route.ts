// app/api/integrations/orchestrator/googleSheets/readRows/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { spreadsheet_id, sheet_name = 'Sheet1', range = '', header_row = 1 } = await req.json();

    if (!spreadsheet_id) {
      return NextResponse.json({ success: false, error: 'spreadsheet_id is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'googlesheets', 'oauth2');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Google Sheets credentials not configured' },
        { status: 401 }
      );
    }

    // Construir rango
    const fullRange = range ? `${sheet_name}!${range}` : sheet_name;
    const encodedRange = encodeURIComponent(fullRange);

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodedRange}`;
    
    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error?.message || `Google Sheets error: ${response.status}` },
        { status: response.status }
      );
    }

    const data = await response.json();
    const rows = data.values || [];

    // Convertir a objetos con headers
    if (rows.length > 0) {
      const headers = rows[header_row - 1] || [];
      const dataRows = rows.slice(header_row);
      
      const records = dataRows.map((row: string[], index: number) => {
        const record: Record<string, string> = { _rowNumber: String(header_row + index + 1) };
        headers.forEach((header: string, i: number) => {
          record[header] = row[i] || '';
        });
        return record;
      });

      return NextResponse.json({
        success: true,
        data: {
          headers,
          rows: records,
          totalRows: records.length,
        },
      });
    }

    return NextResponse.json({
      success: true,
      data: { headers: [], rows: [], totalRows: 0 },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Read] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
