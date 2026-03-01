// app/api/canvas-workflows/drafts/route.ts
// ═══════════════════════════════════════════════════════════════════
// Workflow Drafts API — Supabase persistence for Ciro's workflows
//
// POST actions:
//   save  — Upsert a workflow draft (create or update)
//   load  — Load a specific draft by evalId
//   list  — List all drafts for a canvas
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';

export const dynamic = 'force-dynamic';

// ── POST: All draft operations ──
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, canvasId, action } = body;

    if (!userId || !canvasId || !action) {
      return NextResponse.json(
        { success: false, error: 'userId, canvasId, and action are required' },
        { status: 400 },
      );
    }

    const supabase = supabaseAdmin;

    switch (action) {
      // ════════════════════════════════════════════════════════════
      // SAVE — Upsert a workflow draft
      // ════════════════════════════════════════════════════════════
      case 'save': {
        const { evalId, title, steps, fullyAutomatable, messages, status } = body;

        if (!evalId) {
          return NextResponse.json(
            { success: false, error: 'evalId is required for save' },
            { status: 400 },
          );
        }

        // Check if draft already exists for this user+canvas+eval
        const { data: existing } = await supabase
          .from('canvas_workflow_drafts')
          .select('id, version')
          .eq('user_id', userId)
          .eq('canvas_id', canvasId)
          .eq('eval_id', evalId)
          .neq('status', 'archived')
          .maybeSingle();

        if (existing) {
          // Update existing
          const { data, error } = await supabase
            .from('canvas_workflow_drafts')
            .update({
              title: title || '',
              steps: steps || [],
              fully_automatable: fullyAutomatable ?? false,
              messages: messages || [],
              status: status || 'saved',
              version: (existing.version || 1) + 1,
            })
            .eq('id', existing.id)
            .select('id, version, updated_at')
            .single();

          if (error) {
            console.error('[Drafts] Update error:', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
          }

          return NextResponse.json({
            success: true,
            data: { id: data.id, version: data.version, updatedAt: data.updated_at, isNew: false },
          });
        } else {
          // Insert new
          const { data, error } = await supabase
            .from('canvas_workflow_drafts')
            .insert({
              user_id: userId,
              canvas_id: canvasId,
              eval_id: evalId,
              title: title || '',
              steps: steps || [],
              fully_automatable: fullyAutomatable ?? false,
              messages: messages || [],
              status: status || 'saved',
            })
            .select('id, version, created_at')
            .single();

          if (error) {
            console.error('[Drafts] Insert error:', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
          }

          return NextResponse.json({
            success: true,
            data: { id: data.id, version: data.version, createdAt: data.created_at, isNew: true },
          });
        }
      }

      // ════════════════════════════════════════════════════════════
      // LOAD — Load a specific draft by evalId
      // ════════════════════════════════════════════════════════════
      case 'load': {
        const { evalId } = body;

        if (!evalId) {
          return NextResponse.json(
            { success: false, error: 'evalId is required for load' },
            { status: 400 },
          );
        }

        const { data, error } = await supabase
          .from('canvas_workflow_drafts')
          .select('*')
          .eq('user_id', userId)
          .eq('canvas_id', canvasId)
          .eq('eval_id', evalId)
          .neq('status', 'archived')
          .maybeSingle();

        if (error) {
          console.error('[Drafts] Load error:', error);
          return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        if (!data) {
          return NextResponse.json({ success: true, data: null });
        }

        return NextResponse.json({
          success: true,
          data: {
            id: data.id,
            evalId: data.eval_id,
            title: data.title,
            steps: data.steps,
            fullyAutomatable: data.fully_automatable,
            messages: data.messages,
            status: data.status,
            version: data.version,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // LIST — All drafts for a canvas
      // ════════════════════════════════════════════════════════════
      case 'list': {
        const { data, error } = await supabase
          .from('canvas_workflow_drafts')
          .select('id, eval_id, title, status, version, fully_automatable, steps, created_at, updated_at')
          .eq('user_id', userId)
          .eq('canvas_id', canvasId)
          .neq('status', 'archived')
          .order('updated_at', { ascending: false })
          .limit(body.limit || 50);

        if (error) {
          console.error('[Drafts] List error:', error);
          return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        return NextResponse.json({
          success: true,
          data: (data || []).map(d => ({
            id: d.id,
            evalId: d.eval_id,
            title: d.title,
            status: d.status,
            version: d.version,
            stepCount: Array.isArray(d.steps) ? d.steps.length : 0,
            fullyAutomatable: d.fully_automatable,
            createdAt: d.created_at,
            updatedAt: d.updated_at,
          })),
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: "${action}"` },
          { status: 400 },
        );
    }
  } catch (error: any) {
    console.error('[Drafts API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}