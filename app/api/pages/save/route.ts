// app/api/pages/save/route.ts
/**
 * Page Content Save API — lightweight auto-save endpoint
 *
 * POST /api/pages/save
 *   Body: { fileId, userId, content, wordCount? }
 *   → Updates project_files.metadata.content via jsonb_set
 *   → Returns { ok: true, updatedAt }
 *
 * Handles both regular fetch() and navigator.sendBeacon() requests.
 * sendBeacon sends a Blob body — we read as raw text then parse JSON
 * to avoid failures from truncated/empty payloads.
 *
 * Optimized for frequent auto-save calls from the Folio editor.
 * Only touches metadata.content and metadata.word_count — no full row rewrite.
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// ── GET /api/pages/save?fileId=X&userId=Y — fetch single page with content ──
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const fileId = searchParams.get('fileId');
    const userId = searchParams.get('userId');

    if (!fileId || !userId) {
      return NextResponse.json({ error: 'fileId and userId required' }, { status: 400 });
    }

    const { data: file, error } = await supabaseAdmin
      .from('project_files')
      .select('id, project_id, user_id, name, type, metadata, pinned, created_at, updated_at')
      .eq('id', fileId)
      .eq('user_id', userId)
      .eq('type', 'page')
      .single();

    if (error || !file) {
      return NextResponse.json({ error: 'Page not found' }, { status: 404 });
    }

    return NextResponse.json({ file });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Fetch failed' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    // ── Parse body safely — handles both fetch() and sendBeacon() ──
    // sendBeacon sends a Blob; the body may arrive as text or be empty on edge cases.
    let body: any;
    try {
      const rawText = await request.text();
      if (!rawText || !rawText.trim()) {
        return NextResponse.json(
          { error: 'Empty request body' },
          { status: 400 }
        );
      }
      body = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON in request body' },
        { status: 400 }
      );
    }

    const { fileId, userId, content, wordCount } = body;

    if (!fileId || !userId) {
      return NextResponse.json(
        { error: 'fileId and userId are required' },
        { status: 400 }
      );
    }

    if (typeof content !== 'string') {
      return NextResponse.json(
        { error: 'content must be a string' },
        { status: 400 }
      );
    }

    // ── Verify ownership ──
    const { data: file, error: fetchErr } = await supabaseAdmin
      .from('project_files')
      .select('id, user_id, type, metadata')
      .eq('id', fileId)
      .single();

    if (fetchErr || !file) {
      return NextResponse.json(
        { error: 'Page not found' },
        { status: 404 }
      );
    }

    if (file.user_id !== userId) {
      return NextResponse.json(
        { error: 'Unauthorized — you do not own this page' },
        { status: 403 }
      );
    }

    if (file.type !== 'page') {
      return NextResponse.json(
        { error: 'Resource is not a page' },
        { status: 400 }
      );
    }

    // ── Merge content into existing metadata (preserve other fields) ──
    const existingMetadata = file.metadata || {};
    const updatedMetadata = {
      ...existingMetadata,
      content,
      word_count: wordCount ?? content.split(/\s+/).filter(Boolean).length,
      last_saved: new Date().toISOString(),
    };

    // ── Update ──
    const { error: updateErr } = await supabaseAdmin
      .from('project_files')
      .update({
        metadata: updatedMetadata,
        updated_at: new Date().toISOString(),
      })
      .eq('id', fileId);

    if (updateErr) {
      console.error('[Pages/Save] Update error:', updateErr);
      return NextResponse.json(
        { error: updateErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      updatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[Pages/Save] Unexpected error:', err);
    return NextResponse.json(
      { error: err.message || 'Save failed' },
      { status: 500 }
    );
  }
}