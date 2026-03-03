// app/api/canvas-workflows/ciro/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro API v5.0 — Unified Cognition Paradigm
// ═══════════════════════════════════════════════════════════════════
//
// v5.0: Single truth. CiroMind is the only cognitive state.
//
// REMOVED:
//   - intent-evolution worker dependency (postInteractionUpdate covers it)
//   - computeAwareness() for /awareness (derived from CiroMind)
//   - loadIntentFromGraph() for context (mind IS the intent)
//
// ADDED:
//   - absorbGoal() for intent_setting intent
//   - On-demand cognition trigger after significant activity
//   - Awareness derived from CiroMind state
//
// ACTIONS:
//   chat         — Conversation with Ciro (mind-aware + selective perception)
//   proactive    — Fetch pending proactive messages
//   intent       — Read/write goals via CiroMind
//   action       — Execute a workspace action
//   awareness    — Ciro's current state (derived from mind)
//   mind         — Full cognitive state query
//   history / save_message / sessions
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

        // ── 1. Load Ciro's mind (persistent cognitive state) ──
        const { loadOrInitMind, renderMindForPrompt, postInteractionUpdate } =
          await import('@/lib/ai/ciro-mind');

        let ciroMind = null;
        try {
          ciroMind = await loadOrInitMind(canvasId, userId);
        } catch (err) {
          console.warn('[Ciro API] Failed to load mind:', err);
        }

        // ── 2. Perceive — Selective perception when mind exists ──
        let intel = null;
        let perceptionUsed = false;

        if (ciroMind) {
          try {
            const { perceive } = await import('@/lib/ai/ciro-perception');
            intel = await perceive(userId, canvasId, message, ciroMind, activeTypeName);
            if (intel) perceptionUsed = true;
          } catch (err) {
            console.warn('[Ciro API] Selective perception failed, falling back:', err);
          }
        }

        // Fallback: full context dump
        if (!intel) {
          try {
            const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');
            intel = await buildLiveContext(userId, canvasId);
          } catch {
            intel = null;
          }
        }

        // ── 3. Build canvas-level CiroContext ──
        // No separate intent load — mind.understanding.domainModel IS the intent
        const { buildCanvasLevelContext } = await import('@/lib/ai/ciro-context');
        const context = await buildCanvasLevelContext(
          canvasId, userId, intel, null, activeTypeName, ciroMind,
        );

        const ciroReq = {
          message,
          context,
          conversationHistory: conversationHistory || [],
          canvasId,
          userId,
        };

        // ── 4. Classify intent ──
        const {
          classifyIntent,
          processCiroMessage,
          streamCiroConversation,
          buildConversationPrompt,
        } = await import('@/lib/ai/ciro-agent');
        const { renderContextForAI } = await import('@/lib/ai/ciro-context');

        const ciroIntent = classifyIntent(message);
        console.log(`[Ciro v5] Intent: ${ciroIntent} | "${message.slice(0, 60)}"`);

        // ── 5. Handle intent_setting — absorb goal directly into mind ──
        if (ciroIntent === 'intent_setting' && ciroMind) {
          const { absorbGoal } = await import('@/lib/workers/ciro-cognition');
          absorbGoal(ciroMind, message);
          // Save immediately so streaming response sees updated mind
          const { saveMind } = await import('@/lib/ai/ciro-mind');
          await saveMind(ciroMind).catch(() => {});
        }

        // ── 6. Assemble context string: Mind + Siblings + World ──
        let contextString = renderContextForAI(context);

        if (ciroMind) {
          const mindString = renderMindForPrompt(ciroMind);
          contextString = `${mindString}\n\n${contextString}`;

          // Cross-canvas awareness: load sibling summaries
          try {
            const { perceiveSiblings } = await import('@/lib/ai/ciro-perception');
            const { renderSiblingsForPrompt } = await import('@/lib/ai/ciro-mind');
            const siblings = await perceiveSiblings(userId, canvasId);
            if (siblings.length > 0) {
              contextString = `${contextString}\n\n${renderSiblingsForPrompt(siblings)}`;
            }
          } catch {}
        }

        const perceptionInfo = perceptionUsed && (intel as any)?.perception
          ? ` | queries: ${(intel as any).perception.queriesExecuted}, ~${(intel as any).perception.tokensEstimate}tok`
          : '';
        console.log(`[Ciro v5] Context: ${contextString.length} chars (${perceptionUsed ? 'selective' : 'full'}${perceptionInfo})`);

        // Extract scope entity names for post-interaction update
        const scopeEntityNames = intel?.scope?.types?.map((t: any) => t.name) || [];

        // ── BRANCH A: Conversation → STREAM ──
        if (ciroIntent === 'data_question' || ciroIntent === 'general_chat' || ciroIntent === 'intent_setting') {
          // Post-interaction update (non-blocking, before stream starts)
          postInteractionUpdate(canvasId, userId, {
            userMessage: message,
            ciroResponse: '',
            scopeEntityNames,
          }).catch(() => {});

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

        // ── BRANCH B: Action / artifact / workflow → JSON ──
        const ciroResponse = await processCiroMessage(ciroReq);
        const elapsed = Date.now() - t0;

        postInteractionUpdate(canvasId, userId, {
          userMessage: message,
          ciroResponse: ciroResponse.response || '',
          scopeEntityNames,
          actionExecuted: ciroResponse.actionExecuted ? {
            actionId: ciroResponse.actionExecuted.actionId,
            target: activeTypeName || 'canvas',
            success: ciroResponse.actionExecuted.success,
            resultSummary: JSON.stringify(ciroResponse.actionExecuted.data || {}).slice(0, 200),
          } : undefined,
        }).catch(() => {});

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
      // MIND — Query Ciro's cognitive state
      // ════════════════════════════════════════════════════════════════
      case 'mind': {
        try {
          const { loadOrInitMind } = await import('@/lib/ai/ciro-mind');
          const mind = await loadOrInitMind(canvasId, userId);

          return NextResponse.json({
            success: true,
            mind: {
              primaryFocus: mind.attention.primaryEntity,
              activeInquiry: mind.attention.activeInquiry,
              attentionWeights: mind.attention.attentionWeights,
              recentEntities: mind.attention.recentEntities,
              domainModel: mind.understanding.domainModel,
              entitySemantics: mind.understanding.entitySemantics,
              knownPatterns: mind.understanding.knownPatterns,
              knownGaps: mind.understanding.knownGaps,
              activeHypotheses: mind.hypotheses.filter(h => h.status === 'active'),
              actionsExecuted: mind.actionLog.length,
              recentActions: mind.actionLog.slice(-5),
              topicsDiscussed: mind.conversationMemory.topicsDiscussed.slice(0, 10),
              pendingFollowUps: mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved),
              awareness: mind.awareness,
              language: mind.conversationMemory.userPreferences.language,
              updatedAt: mind.updatedAt,
            },
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // PROACTIVE — Fetch pending proactive messages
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
          return NextResponse.json({ success: true, messages: [], error: err.message });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // INTENT — Read/write goals via CiroMind (replaces intent-evolution)
      // ════════════════════════════════════════════════════════════════
      case 'intent': {
        const { subAction, statement, questionId, answer } = body;

        if (subAction === 'get') {
          try {
            const { loadOrInitMind } = await import('@/lib/ai/ciro-mind');
            const mind = await loadOrInitMind(canvasId, userId);

            return NextResponse.json({
              success: true,
              intent: {
                primaryGoal: mind.understanding.domainModel || null,
                knownGaps: mind.understanding.knownGaps.length,
                knownPatterns: mind.understanding.knownPatterns.length,
                sentiment: mind.awareness.overallSentiment,
                pendingFollowUps: mind.conversationMemory.pendingFollowUps
                  .filter(f => !f.resolved).length,
              },
              timing: { totalMs: Date.now() - t0 },
            });
          } catch {
            return NextResponse.json({ success: true, intent: null });
          }
        }

        if (subAction === 'update' && statement) {
          try {
            const { loadOrInitMind, saveMind } = await import('@/lib/ai/ciro-mind');
            const { absorbGoal } = await import('@/lib/workers/ciro-cognition');

            const mind = await loadOrInitMind(canvasId, userId);
            absorbGoal(mind, statement);
            await saveMind(mind);

            // Trigger a cognition cycle to synthesize around the new goal
            try {
              const { enqueueCognitionCheck } = await import('@/lib/workers/ciro-cognition');
              await enqueueCognitionCheck({ canvasId, userId, trigger: 'activity' });
            } catch {}

            return NextResponse.json({
              success: true,
              message: 'Goal absorbed into mind',
              domainModel: mind.understanding.domainModel,
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        if (subAction === 'answer' && questionId && answer) {
          try {
            const { loadOrInitMind, saveMind } = await import('@/lib/ai/ciro-mind');
            const mind = await loadOrInitMind(canvasId, userId);

            // Resolve the matching follow-up
            const followUp = mind.conversationMemory.pendingFollowUps
              .find(f => !f.resolved && f.description.includes(questionId));
            if (followUp) {
              followUp.resolved = true;
            }

            // Track the answer as a topic
            const { trackTopic } = await import('@/lib/ai/ciro-mind');
            trackTopic(mind, `answer: ${answer.slice(0, 50)}`, []);

            await saveMind(mind);

            return NextResponse.json({
              success: true,
              message: 'Answer absorbed',
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        return NextResponse.json(
          { success: false, error: 'Invalid intent subAction' },
          { status: 400 },
        );
      }

      // ════════════════════════════════════════════════════════════════
      // ACTION — Execute a workspace action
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
            actionId, canvasId, userId,
            params: params || {},
            source: 'chat',
            correlationId: body.correlationId,
          });

          return NextResponse.json({
            success: true, jobId,
            message: `Action ${actionId} enqueued`,
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // AWARENESS — Derived from CiroMind (replaces computeAwareness)
      // ════════════════════════════════════════════════════════════════
      case 'awareness': {
        try {
          const { loadOrInitMind } = await import('@/lib/ai/ciro-mind');
          const mind = await loadOrInitMind(canvasId, userId);

          // Derive awareness metrics from mind state
          const sentimentToHealth: Record<string, number> = {
            'critical_concern': 0.15, 'cautious': 0.4, 'stable': 0.65,
            'cautious_optimism': 0.8, 'confident': 0.95,
          };

          const attentionValues = Object.values(mind.attention.attentionWeights);
          const avgAttention = attentionValues.length > 0
            ? attentionValues.reduce((s, v) => s + v, 0) / attentionValues.length
            : 0;

          return NextResponse.json({
            success: true,
            awareness: {
              // Core state from mind
              sentiment: mind.awareness.overallSentiment,
              urgentConcerns: mind.awareness.urgentConcerns,
              opportunities: mind.awareness.opportunities,
              nextProactiveAction: mind.awareness.nextProactiveAction,
              // Derived metrics for backward compat
              dataHealth: sentimentToHealth[mind.awareness.overallSentiment] || 0.5,
              intentClarity: mind.understanding.domainModel ? 0.8 : 0.2,
              intentCoverage: Math.min(1, Object.keys(mind.understanding.entitySemantics).length / Math.max(1, attentionValues.length)),
              userEngagement: avgAttention,
              // Counts
              gaps: mind.understanding.knownGaps,
              risks: mind.awareness.urgentConcerns.map(c => ({ description: c })),
              observations: mind.understanding.knownPatterns.map(p => ({
                type: 'pattern', description: p.pattern, confidence: p.confidence,
              })),
              status: mind.awareness.overallSentiment,
            },
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // HISTORY — Load persisted conversation messages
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
      // SAVE_MESSAGE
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
              role, content,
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
      // LIST_SESSIONS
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

          const sessions = [];
          for (const s of data || []) {
            const { count } = await supabaseAdmin
              .from('ciro_conversations')
              .select('id', { count: 'exact', head: true })
              .eq('session_id', s.id);
            sessions.push({
              id: s.id, title: s.title,
              messageCount: count || 0,
              createdAt: s.created_at, updatedAt: s.updated_at,
            });
          }

          return NextResponse.json({ success: true, sessions });
        } catch (err: any) {
          console.error('[Ciro] List sessions error:', err);
          return NextResponse.json({ success: true, sessions: [] });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // CREATE_SESSION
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
              id: data.id, title: data.title,
              messageCount: 0,
              createdAt: data.created_at, updatedAt: data.updated_at,
            },
          });
        } catch (err: any) {
          console.error('[Ciro] Create session error:', err);
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // DELETE_SESSION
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
      // RENAME_SESSION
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

      // ════════════════════════════════════════════════════════════════
      // EXPAND SCOPE — Ciro suggests, user accepts, Lens mutates
      // ════════════════════════════════════════════════════════════════
      case 'expand_scope': {
        const { typeId } = body;
        if (!typeId) {
          return NextResponse.json(
            { success: false, error: 'typeId is required' },
            { status: 400 },
          );
        }

        try {
          const { expandScopeFromCiro } = await import('@/lib/neo4j/canvas-graph');
          const result = await expandScopeFromCiro(userId, canvasId, typeId);

          if (result.success) {
            // Log the expansion in Ciro's mind as an action
            const { loadOrInitMind, logAction, saveMind } = await import('@/lib/ai/ciro-mind');
            const mind = await loadOrInitMind(canvasId, userId);
            logAction(mind, {
              actionId: 'canvas.scope.expand',
              target: result.typeName,
              resultSummary: `Scope expanded to include ${result.typeName}`,
              insight: null,
              userReaction: 'positive',
            });
            await saveMind(mind);
          }

          return NextResponse.json({
            success: result.success,
            typeName: result.typeName,
            message: result.success
              ? `Scope expanded to include ${result.typeName}`
              : 'Failed to expand scope',
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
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
    console.error('[Ciro API v5] Unhandled error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 },
    );
  }
}