// app/api/integrations/orchestrator/googleSheets/createSpreadsheet/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { title, sheets = ['Sheet1'] } = await req.json();

    if (!title) {
      return NextResponse.json({ success: false, error: 'title is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'googlesheets', 'oauth2');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Google Sheets credentials not configured' },
        { status: 401 }
      );
    }

    const url = 'https://sheets.googleapis.com/v4/spreadsheets';
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title },
        sheets: sheets.map((name: string) => ({
          properties: { title: name },
        })),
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
        spreadsheetId: data.spreadsheetId,
        spreadsheetUrl: data.spreadsheetUrl,
        title: data.properties.title,
        sheets: data.sheets.map((s: any) => s.properties.title),
      },
    });

  } catch (error: any) {
    console.error('[GoogleSheets Create] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
