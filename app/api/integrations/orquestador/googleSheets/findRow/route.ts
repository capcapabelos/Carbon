// app/api/integrations/orchestrator/googleSheets/findRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { spreadsheet_id, sheet_name = 'Sheet1', column, value, return_all = false } = await req.json();

    if (!spreadsheet_id || !column || value === undefined) {
      return NextResponse.json(
        { success: false, error: 'spreadsheet_id, column, and value are required' },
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

    // Leer todos los datos
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodeURIComponent(sheet_name)}`;
    
    const response = await fetch(url, {
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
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

    if (rows.length === 0) {
      return NextResponse.json({
        success: true,
        data: { found: false, rows: [] },
      });
    }

    const headers = rows[0];
    const columnIndex = headers.findIndex((h: string) => h === column);

    if (columnIndex === -1) {
      return NextResponse.json(
        { success: false, error: `Column "${column}" not found` },
        { status: 404 }
      );
    }

    const matches: any[] = [];
    
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][columnIndex] === value) {
        const record: Record<string, any> = { _rowNumber: i + 1 };
        headers.forEach((header: string, idx: number) => {
          record[header] = rows[i][idx] || '';
        });
        matches.push(record);
        
        if (!return_all) break;
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        found: matches.length > 0,
        rows: matches,
        totalMatches: matches.length,
      },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Find] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
