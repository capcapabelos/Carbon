// app/api/canvas-workflows/ciro/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro API v2.0 — Canvas-Level Intelligence Endpoint
// ═══════════════════════════════════════════════════════════════════
//
// This is the MAIN Ciro endpoint. Canvas-scoped, not eval-scoped.
//
// ACTIONS:
//   chat         — Conversation with Ciro about the canvas data
//   proactive    — Fetch pending proactive messages
//   intent       — Update or query canvas intent
//   action       — Execute a workspace action
//   awareness    — Get Ciro's current awareness state
//   history      — Load persisted conversation messages
//   save_message — Persist a single chat message
//
// CONNECTS TO:
//   - ciro-agent.ts        (conversation + action interpretation)
//   - workspace actions     (all 17 executors)
//   - consciousness system  (awareness, intent, trust)
//   - BullMQ workers        (async execution)
//
// The eval-specific chat lives at ciro/details/route.ts
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const t0 = Date.now();

  try {
    const body = await req.json();
    const { action, userId, canvasId } = body;

    if (!userId || !canvasId || !action) {
      return NextResponse.json(
        { success: false, error: 'userId, canvasId, and action are required' },
        { status: 400 },
      );
    }

    switch (action) {
      // ════════════════════════════════════════════════════════════════
      // CHAT — Canvas-level conversation with Ciro
      // ════════════════════════════════════════════════════════════════
      case 'chat': {
        const { message, conversationHistory, activeTypeName } = body;

        if (!message) {
          return NextResponse.json(
            { success: false, error: 'message is required for chat' },
            { status: 400 },
          );
        }

        // 1. Build canvas-level intelligence context
        const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');
        let intel;
        try {
          intel = await buildLiveContext(userId, canvasId);
        } catch {
          intel = null;
        }

        // 2. Load intent for enriched context
        let intent = null;
        try {
          const { loadIntentFromGraph } = await import('@/lib/workspace/intent/intent-store');
          intent = await loadIntentFromGraph(canvasId);
        } catch {}

        // 3. Build a canvas-level CiroContext (no evaluation required)
        const { buildCanvasLevelContext } = await import('@/lib/ai/ciro-context');
        const context = await buildCanvasLevelContext(
          canvasId,
          userId,
          intel,
          intent,
          activeTypeName,
        );

        const ciroReq = {
          message,
          context,
          conversationHistory: conversationHistory || [],
          canvasId,
          userId,
        };

        // 4. Classify intent — this decides the response strategy
        const {
          classifyIntent,
          processCiroMessage,
          streamCiroConversation,
          buildConversationPrompt,
        } = await import('@/lib/ai/ciro-agent');
        const { renderContextForAI } = await import('@/lib/ai/ciro-context');

        const ciroIntent = classifyIntent(message);
        console.log(`[Ciro API] Intent: ${ciroIntent} | "${message.slice(0, 60)}"`);

        // ── DEBUG: Log exactly what Ciro sees ──
        const contextString = renderContextForAI(context);
        console.log(`\n${'═'.repeat(70)}`);
        console.log(`[Ciro DEBUG] Full context fed to LLM (${contextString.length} chars):`);
        console.log(`${'─'.repeat(70)}`);
        console.log(contextString);
        console.log(`${'═'.repeat(70)}\n`);

        // 5. Feed conversation signal to intent evolution (async, non-blocking)
        try {
          const { enqueueConversationSignal } = await import('@/lib/workers/intent-evolution');
          enqueueConversationSignal(canvasId, userId, message).catch(() => {});
        } catch {}

        // ── BRANCH A: Conversation / data question → STREAM ──
        if (ciroIntent === 'data_question' || ciroIntent === 'general_chat' || ciroIntent === 'intent_setting') {
          const systemPrompt = buildConversationPrompt(ciroReq, contextString);
          const stream = streamCiroConversation(ciroReq, systemPrompt);

          return new Response(stream, {
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Transfer-Encoding': 'chunked',
              'Cache-Control': 'no-cache',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }

        // ── BRANCH B: Action / artifact / workflow → EXECUTE + JSON ──
        const ciroResponse = await processCiroMessage(ciroReq);
        const elapsed = Date.now() - t0;

        return NextResponse.json({
          success: true,
          response: ciroResponse.response,
          actionExecuted: ciroResponse.actionExecuted || null,
          workflowArtifact: ciroResponse.workflowArtifact || null,
          workflowUpdate: ciroResponse.workflowUpdate || null,
          updatedWorkflow: ciroResponse.updatedWorkflow || null,
          learned: ciroResponse.learned || null,
          timing: { totalMs: elapsed },
        });
      }

      // ════════════════════════════════════════════════════════════════
      // PROACTIVE — Fetch Ciro's pending proactive messages
      // ════════════════════════════════════════════════════════════════
      case 'proactive': {
        try {
          const { supabaseAdmin } = await import('@/lib/db/client');
          const { data, error } = await supabaseAdmin
            .from('ciro_proactive_messages')
            .select('*')
            .eq('canvas_id', canvasId)
            .eq('user_id', userId)
            .eq('seen', false)
            .order('created_at', { ascending: false })
            .limit(10);

          if (error) throw error;

          // Mark as seen
          if (data && data.length > 0) {
            const ids = data.map((d: any) => d.id);
            await supabaseAdmin
              .from('ciro_proactive_messages')
              .update({ seen: true })
              .in('id', ids);
          }

          return NextResponse.json({
            success: true,
            messages: data || [],
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({
            success: true,
            messages: [],
            error: err.message,
          });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // INTENT — Query or update canvas intent
      // ════════════════════════════════════════════════════════════════
      case 'intent': {
        const { subAction, statement, questionId, answer } = body;

        if (subAction === 'get') {
          try {
            const { loadIntent } = await import('@/lib/workspace/intent/intent-store');
            const stored = await loadIntent(userId, canvasId);
            return NextResponse.json({
              success: true,
              intent: stored?.intent || null,
              version: stored?.version || 0,
              timing: { totalMs: Date.now() - t0 },
            });
          } catch {
            return NextResponse.json({ success: true, intent: null });
          }
        }

        if (subAction === 'update' && statement) {
          try {
            const { enqueueGoalStatement } = await import('@/lib/workers/intent-evolution');
            await enqueueGoalStatement(canvasId, userId, statement);
            return NextResponse.json({
              success: true,
              message: 'Intent update enqueued',
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        if (subAction === 'answer' && questionId && answer) {
          try {
            const { enqueueIntentEvolution } = await import('@/lib/workers/intent-evolution');
            await enqueueIntentEvolution({
              canvasId,
              userId,
              signalType: 'question_answer',
              payload: { questionId, answer },
            });
            return NextResponse.json({
              success: true,
              message: 'Answer processed',
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        return NextResponse.json({ success: false, error: 'Invalid intent subAction' }, { status: 400 });
      }

      // ════════════════════════════════════════════════════════════════
      // ACTION — Execute a workspace action (async via worker)
      // ════════════════════════════════════════════════════════════════
      case 'action': {
        const { actionId, params } = body;
        if (!actionId) {
          return NextResponse.json(
            { success: false, error: 'actionId is required' },
            { status: 400 },
          );
        }

        try {
          const { enqueueAction } = await import('@/lib/workers/action-executor');
          const jobId = await enqueueAction({
            actionId,
            canvasId,
            userId,
            params: params || {},
            source: 'chat',
            correlationId: body.correlationId,
          });

          return NextResponse.json({
            success: true,
            jobId,
            message: `Action ${actionId} enqueued`,
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // AWARENESS — Get Ciro's current consciousness state
      // ════════════════════════════════════════════════════════════════
      case 'awareness': {
        try {
          const { computeAwareness } = await import(
            '@/lib/workspace/consciousness/ciro-consciousness'
          );
          const awareness = await computeAwareness(canvasId, userId);

          return NextResponse.json({
            success: true,
            awareness: {
              intentClarity: awareness.intentClarity,
              dataHealth: awareness.dataHealth,
              intentCoverage: awareness.intentCoverage,
              userEngagement: awareness.userEngagement,
              status: awareness.selfAssessment.status,
              gaps: awareness.gaps,
              risks: awareness.risks,
              opportunities: awareness.opportunities,
              observations: awareness.observations,
              pendingMessages: awareness.pendingMessages.length,
            },
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // HISTORY — Load persisted conversation messages for a session
      // ════════════════════════════════════════════════════════════════
      case 'history': {
        try {
          const { supabaseAdmin } = await import('@/lib/db/client');
          const { sessionId, limit: rawLimit } = body;
          const limit = rawLimit || 50;

          let query = supabaseAdmin
            .from('ciro_conversations')
            .select('id, role, content, metadata, created_at')
            .eq('canvas_id', canvasId)
            .eq('user_id', userId);

          if (sessionId) {
            query = query.eq('session_id', sessionId);
          }

          const { data, error } = await query
            .order('created_at', { ascending: false })
            .limit(limit);

          if (error) throw error;

          const messages = (data || []).reverse().map((row: any) => ({
            id: row.id,
            role: row.role,
            content: row.content,
            timestamp: row.created_at,
            ...(row.metadata?.actionExecuted ? { actionExecuted: row.metadata.actionExecuted } : {}),
            ...(row.metadata?.choices ? { choices: row.metadata.choices } : {}),
          }));

          return NextResponse.json({ success: true, messages });
        } catch (err: any) {
          console.error('[Ciro] History load error:', err);
          return NextResponse.json({ success: true, messages: [] });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // SAVE_MESSAGE — Persist a single chat message (with session_id)
      // ════════════════════════════════════════════════════════════════
      case 'save_message': {
        try {
          const { role, content, metadata, sessionId } = body;
          if (!role || !content) {
            return NextResponse.json(
              { success: false, error: 'role and content required' },
              { status: 400 },
            );
          }

          const { supabaseAdmin } = await import('@/lib/db/client');
          const { error } = await supabaseAdmin
            .from('ciro_conversations')
            .insert({
              canvas_id: canvasId,
              user_id: userId,
              session_id: sessionId || null,
              role,
              content,
              metadata: metadata || null,
            });

          if (error) throw error;
          return NextResponse.json({ success: true });
        } catch (err: any) {
          console.error('[Ciro] Save message error:', err);
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // LIST_SESSIONS — All chat sessions for this canvas
      // ════════════════════════════════════════════════════════════════
      case 'list_sessions': {
        try {
          const { supabaseAdmin } = await import('@/lib/db/client');
          const { data, error } = await supabaseAdmin
            .from('ciro_chat_sessions')
            .select('id, title, created_at, updated_at')
            .eq('canvas_id', canvasId)
            .eq('user_id', userId)
            .order('updated_at', { ascending: false })
            .limit(50);

          if (error) throw error;

          // Get message count per session
          const sessions = [];
          for (const s of data || []) {
            const { count } = await supabaseAdmin
              .from('ciro_conversations')
              .select('id', { count: 'exact', head: true })
              .eq('session_id', s.id);
            sessions.push({
              id: s.id,
              title: s.title,
              messageCount: count || 0,
              createdAt: s.created_at,
              updatedAt: s.updated_at,
            });
          }

          return NextResponse.json({ success: true, sessions });
        } catch (err: any) {
          console.error('[Ciro] List sessions error:', err);
          return NextResponse.json({ success: true, sessions: [] });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // CREATE_SESSION — Start a new chat thread
      // ════════════════════════════════════════════════════════════════
      case 'create_session': {
        try {
          const { title } = body;
          const { supabaseAdmin } = await import('@/lib/db/client');
          const { data, error } = await supabaseAdmin
            .from('ciro_chat_sessions')
            .insert({
              canvas_id: canvasId,
              user_id: userId,
              title: title || 'New Chat',
            })
            .select('id, title, created_at, updated_at')
            .single();

          if (error) throw error;

          return NextResponse.json({
            success: true,
            session: {
              id: data.id,
              title: data.title,
              messageCount: 0,
              createdAt: data.created_at,
              updatedAt: data.updated_at,
            },
          });
        } catch (err: any) {
          console.error('[Ciro] Create session error:', err);
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // DELETE_SESSION — Remove a chat thread and all its messages
      // ════════════════════════════════════════════════════════════════
      case 'delete_session': {
        try {
          const { sessionId } = body;
          if (!sessionId) {
            return NextResponse.json(
              { success: false, error: 'sessionId required' },
              { status: 400 },
            );
          }

          const { supabaseAdmin } = await import('@/lib/db/client');
          // ON DELETE CASCADE handles messages
          const { error } = await supabaseAdmin
            .from('ciro_chat_sessions')
            .delete()
            .eq('id', sessionId)
            .eq('user_id', userId);

          if (error) throw error;
          return NextResponse.json({ success: true });
        } catch (err: any) {
          console.error('[Ciro] Delete session error:', err);
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // RENAME_SESSION — Change chat thread title
      // ════════════════════════════════════════════════════════════════
      case 'rename_session': {
        try {
          const { sessionId, title } = body;
          if (!sessionId || !title) {
            return NextResponse.json(
              { success: false, error: 'sessionId and title required' },
              { status: 400 },
            );
          }

          const { supabaseAdmin } = await import('@/lib/db/client');
          const { error } = await supabaseAdmin
            .from('ciro_chat_sessions')
            .update({ title, updated_at: new Date().toISOString() })
            .eq('id', sessionId)
            .eq('user_id', userId);

          if (error) throw error;
          return NextResponse.json({ success: true });
        } catch (err: any) {
          console.error('[Ciro] Rename session error:', err);
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: ${action}` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[Ciro API v2] Unhandled error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 },
    );
  }
}