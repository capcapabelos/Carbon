/**
 * POST /api/canvas-workflows/[id]/activate — Activate workflow trigger
 * DELETE /api/canvas-workflows/[id]/activate — Deactivate workflow trigger
 *
 * Supports: Schedule, Webhook (third-party), Generic Webhook, Manual (no-op)
 *
 * v2.0 — workspace paradigm (Clerk org + RLS).
 *   Workflow reads/writes go through supabaseRLS (workspace-scoped).
 *   The schedule/polling/webhook managers still receive userId for queue
 *   key construction + service-role writes inside their own boundary.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  activateSchedule,
  deactivateSchedule,
} from '@/lib/workers/schedule/schedule-manager';
import {
  activateWebhookTrigger,
  deactivateWebhookTrigger,
} from '@/lib/triggers/webhook-manager';
import { activatePolling, deactivatePolling } from '@/lib/triggers/polling-manager';
import { classifyTrigger, getTriggerAdapter } from '@/lib/triggers/registry';
import type { ActivatedTriggerMeta } from '@/lib/triggers/types';

type RouteParams = { params: Promise<{ id: string }> };

// ============================================================================
// POST — Activate
// ============================================================================

export async function POST(request: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  try {
    const { id: workflowId } = await params;

    // Load workflow under RLS — hidden outside workspace → 404
    const { data: workflow, error } = await supabaseRLS
      .from('canvas_workflows')
      .select('*')
      .eq('id', workflowId)
      .single();

    if (error || !workflow) {
      return NextResponse.json({ success: false, error: 'Workflow not found' }, { status: 404 });
    }

    if (workflow.is_active) {
      return NextResponse.json({ success: false, error: 'Workflow is already active' }, { status: 400 });
    }

    // Find trigger node
    const nodes = workflow.nodes || [];
    const triggerNode = nodes.find((n: any) => {
      const name = (n.data?.nodeName || '').toLowerCase();
      return name.includes('trigger') ||
        n.data?.render?.options?.trigger === true ||
        (Array.isArray(n.data?.inputs) && n.data.inputs.length === 0);
    });

    if (!triggerNode) {
      return NextResponse.json({ success: false, error: 'No trigger node found in workflow' }, { status: 400 });
    }

    const nodeName = triggerNode.data?.nodeName || '';
    const triggerType = classifyTrigger(nodeName);
    const meta = workflow.meta || {};

    // ── Route by trigger type ──────────────────────────────────────────────

    switch (triggerType) {
      // ── SCHEDULE TRIGGER ──
      case 'schedule': {
        const { jobKey, repeatConfig } = await activateSchedule(workflowId, userId, workspaceId, triggerNode);

        await supabaseRLS
          .from('canvas_workflows')
          .update({
            is_active: true,
            meta: {
              ...meta,
              trigger_type: 'schedule',
              schedule_job_key: jobKey,
              schedule_config: repeatConfig,
              activated_at: new Date().toISOString(),
            },
          })
          .eq('id', workflowId);

        return NextResponse.json({ success: true, triggerType: 'schedule', jobKey, repeatConfig });
      }

      // ── WEBHOOK TRIGGER (third-party: GitHub, Slack, Shopify, etc.) ──
      case 'webhook': {
        const result = await activateWebhookTrigger(workflowId, userId, workspaceId, triggerNode);

        if (!result.success) {
          return NextResponse.json({ success: false, error: result.error }, { status: 400 });
        }

        await supabaseRLS
          .from('canvas_workflows')
          .update({
            is_active: true,
            meta: {
              ...meta,
              trigger_type: 'webhook',
              trigger_meta: result.triggerMeta,
              activated_at: new Date().toISOString(),
            },
          })
          .eq('id', workflowId);

        return NextResponse.json({
          success: true,
          triggerType: 'webhook',
          service: result.triggerMeta?.adapterName,
          webhookPath: result.triggerMeta?.webhookPath,
        });
      }

      // ── GENERIC WEBHOOK (our built-in webhook node) ──
      case 'generic-webhook': {
        // Generic webhook is always "active" — it listens on its path.
        // Just mark the workflow as active so the production route works.
        const nodeParams = triggerNode.data?.parameters || triggerNode.data?.params || {};
        const webhookPath = nodeParams.path || '';

        await supabaseRLS
          .from('canvas_workflows')
          .update({
            is_active: true,
            meta: {
              ...meta,
              trigger_type: 'generic-webhook',
              webhook_path: webhookPath,
              activated_at: new Date().toISOString(),
            },
          })
          .eq('id', workflowId);

        return NextResponse.json({
          success: true,
          triggerType: 'generic-webhook',
          webhookPath,
        });
      }

      // ── MANUAL TRIGGER ──
      case 'manual': {
        return NextResponse.json({
          success: false,
          error: 'Manual triggers cannot be activated — they execute on demand.',
        }, { status: 400 });
      }

      // ── POLLING TRIGGER (Gmail, Sheets, Airtable, Notion, Salesforce, etc.) ──
      case 'polling': {
        const adapter = getTriggerAdapter(nodeName);
        if (!adapter || !adapter.poll) {
          return NextResponse.json({
            success: false,
            error: `No polling adapter found for: ${nodeName}`,
          }, { status: 400 });
        }

        const intervalMs = adapter.pollingInterval || 180_000; // default 3min
        const { jobKey, intervalMs: actualInterval } = await activatePolling(
          workflowId, userId, workspaceId, triggerNode,
          adapter.serviceType, adapter.name, intervalMs,
        );

        const pollingMeta: ActivatedTriggerMeta = {
          triggerType: 'polling',
          serviceType: adapter.serviceType,
          adapterName: adapter.name,
          pollingJobKey: jobKey,
          meta: { intervalMs: actualInterval },
          activatedAt: new Date().toISOString(),
        };

        await supabaseRLS
          .from('canvas_workflows')
          .update({
            is_active: true,
            meta: {
              ...meta,
              trigger_type: 'polling',
              trigger_meta: pollingMeta,
              activated_at: new Date().toISOString(),
            },
          })
          .eq('id', workflowId);

        return NextResponse.json({
          success: true,
          triggerType: 'polling',
          service: adapter.name,
          intervalMs: actualInterval,
          jobKey,
        });
      }

      // ── UNKNOWN ──
      default: {
        return NextResponse.json({
          success: false,
          error: `Unknown trigger type for node: ${nodeName}. Cannot activate.`,
        }, { status: 400 });
      }
    }
  } catch (err: any) {
    console.error('[activate] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Deactivate
// ============================================================================

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  try {
    const { id: workflowId } = await params;

    const { data: workflow, error } = await supabaseRLS
      .from('canvas_workflows')
      .select('id, is_active, meta')
      .eq('id', workflowId)
      .single();

    if (error || !workflow) {
      return NextResponse.json({ success: false, error: 'Workflow not found' }, { status: 404 });
    }

    if (!workflow.is_active) {
      return NextResponse.json({ success: false, error: 'Workflow is already inactive' }, { status: 400 });
    }

    const meta = workflow.meta || {};
    const triggerType = meta.trigger_type || 'schedule';

    // ── Route by trigger type ──────────────────────────────────────────────

    switch (triggerType) {
      case 'schedule': {
        await deactivateSchedule(workflowId, workspaceId);
        break;
      }

      case 'webhook': {
        const triggerMeta = meta.trigger_meta as ActivatedTriggerMeta | undefined;
        if (triggerMeta) {
          await deactivateWebhookTrigger(userId, workspaceId, triggerMeta);
        }
        break;
      }

      case 'polling': {
        await deactivatePolling(workflowId, workspaceId);
        break;
      }

      case 'generic-webhook':
      default:
        // No external cleanup needed
        break;
    }

    // Update workflow status
    await supabaseRLS
      .from('canvas_workflows')
      .update({
        is_active: false,
        meta: {
          ...meta,
          schedule_job_key: null,
          schedule_config: null,
          trigger_meta: null,
          deactivated_at: new Date().toISOString(),
        },
      })
      .eq('id', workflowId);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[deactivate] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

