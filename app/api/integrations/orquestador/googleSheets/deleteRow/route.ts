// app/api/integrations/orchestrator/googleSheets/deleteRow/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { spreadsheet_id, sheet_name = 'Sheet1', row_number } = await req.json();

    if (!spreadsheet_id || !row_number) {
      return NextResponse.json(
        { success: false, error: 'spreadsheet_id and row_number are required' },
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

    // Primero obtener el sheetId
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}?fields=sheets(properties)`;
    const metaResponse = await fetch(metaUrl, {
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
    });

    if (!metaResponse.ok) {
      return NextResponse.json(
        { success: false, error: 'Failed to get spreadsheet metadata' },
        { status: 500 }
      );
    }

    const metaData = await metaResponse.json();
    const sheet = metaData.sheets?.find((s: any) => s.properties.title === sheet_name);
    
    if (!sheet) {
      return NextResponse.json(
        { success: false, error: `Sheet "${sheet_name}" not found` },
        { status: 404 }
      );
    }

    const sheetId = sheet.properties.sheetId;

    // Eliminar fila usando batchUpdate
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}:batchUpdate`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [{
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: row_number - 1,
              endIndex: row_number,
            },
          },
        }],
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error?.message || `Google Sheets error: ${response.status}` },
        { status: response.status }
      );
    }

    return NextResponse.json({
      success: true,
      data: { deletedRow: row_number },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Delete] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
