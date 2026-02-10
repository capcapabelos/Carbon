// lib/pipeline/9-orchestration/workflow-designer.ts
/**
 * L9: Workflow Designer
 * 
 * The ONLY layer that uses LLM + tools catalog.
 * Takes action recommendations from L9/action-recommender and designs
 * concrete, executable workflows using available tool definitions.
 * 
 * This replaces the old askOrchestrator's workflow creation logic.
 * The difference: here we work with RESOLVED OBJECTS and VALIDATED
 * PATTERNS, not raw signals. The data is clean, typed, and connected.
 * 
 * Flow:
 * ActionRecommendation → load relevant objects → load tool catalog →
 * LLM designs steps → normalize → persist to proposed_workflows
 */

import Anthropic from '@anthropic-ai/sdk';
import supabaseAdmin from '@/lib/db/client';
import { ToolRepository, type ToolDefinition } from '@/lib/ai/tools';
import { normalizeStep } from '@/lib/workflows/dataChaining';
import type { ActionRecommendation } from './action-recommender';

// ============================================================================
// CONFIG
// ============================================================================

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || '' });

let toolRepo: ToolRepository | null = null;
function getToolRepo(): ToolRepository {
  if (!toolRepo) toolRepo = new ToolRepository(supabaseAdmin);
  return toolRepo;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Design a workflow for an action recommendation.
 * Returns the workflow ID if created, null if skipped.
 */
export async function designWorkflow(
  userId: string,
  recommendation: ActionRecommendation,
): Promise<string | null> {
  if (recommendation.action_type !== 'create_workflow') return null;

  try {
    // 1. Load relevant objects with properties
    const { data: objects } = await supabaseAdmin
      .from('objects')
      .select('id, name, type_id, object_properties(property_name, property_value)')
      .in('id', recommendation.target_object_ids);

    if (!objects || objects.length === 0) return null;

    // 2. Load available tools (filtered by suggested if provided)
    const allTools = await getToolRepo().getActiveToolDefinitions();
    const toolsForPrompt = allTools.map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.parametersSchema,
    }));

    // 3. Build context
    const objectContext = objects.map((obj: any) => ({
      name: obj.name,
      type: obj.type_id,
      properties: Object.fromEntries(
        (obj.object_properties || []).map((p: any) => [p.property_name, p.property_value])
      ),
    }));

    // 4. LLM designs the workflow
    const prompt = `
ROLE: Automation Architect
TASK: Design a workflow to address this pattern.

PATTERN:
- Title: ${recommendation.pattern_title}
- Urgency: ${recommendation.urgency}
- Reason: ${recommendation.reason}

TARGET OBJECTS (resolved, validated data):
${JSON.stringify(objectContext, null, 2)}

AVAILABLE TOOLS:
${JSON.stringify(toolsForPrompt.slice(0, 50), null, 2)}

RULES:
1. Every step must use an exact tool name from the list
2. Use data from TARGET OBJECTS to fill parameters — be specific
3. Use "{{REQUIRES_INPUT}}" ONLY for data that genuinely cannot be inferred
4. Keep workflows focused: 2-5 steps maximum
5. Each step must have clear business value

OUTPUT (JSON only, no markdown):
{
  "confidence_score": 1-10,
  "workflow_rationale": "Why this workflow addresses the pattern",
  "steps": [
    {
      "technical_action": "exact_tool_name",
      "params": { "param1": "value1" },
      "display_title": "Short title",
      "human_description": "What this step does"
    }
  ]
}
`;

    const response = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2048,
      temperature: 0.1,
      messages: [{ role: 'user', content: prompt }],
    });

    const textBlock = response.content.find(b => b.type === 'text');
    const raw = textBlock?.type === 'text' ? textBlock.text : '{}';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

    let design;
    try {
      design = JSON.parse(clean);
    } catch {
      console.error('[WorkflowDesigner] Failed to parse LLM response');
      return null;
    }

    if (!design.steps || design.steps.length === 0) return null;

    // 5. Normalize steps
    const steps = design.steps.map((s: any) => normalizeStep(s));

    // 6. Persist
    const { data: wf, error } = await supabaseAdmin
      .from('proposed_workflows')
      .insert({
        user_id: userId,
        title: recommendation.pattern_title,
        reasoning: `${recommendation.reason}\n\n${design.workflow_rationale || ''}`,
        steps,
        strategic_priority: recommendation.urgency === 'immediate' ? 5 : recommendation.urgency === 'soon' ? 3 : 2,
        status: 'needs_configuration',
        metadata: {
          logic_version: 'pipeline-v1.0',
          pattern_id: recommendation.pattern_id,
          confidence_score: design.confidence_score,
          target_objects: recommendation.target_object_ids,
          tools_available: allTools.length,
        },
      })
      .select('id')
      .single();

    if (error || !wf) {
      console.error('[WorkflowDesigner] Error persisting workflow:', error?.message);
      return null;
    }

    return wf.id;

  } catch (err: any) {
    console.error('[WorkflowDesigner] Error:', err.message);
    return null;
  }
}

/**
 * Design workflows for all pending recommendations.
 */
export async function designAllWorkflows(
  userId: string,
  recommendations: ActionRecommendation[],
): Promise<{ designed: number; skipped: number }> {
  let designed = 0;
  let skipped = 0;

  const workflowRecs = recommendations.filter(r => r.action_type === 'create_workflow');

  for (const rec of workflowRecs) {
    const id = await designWorkflow(userId, rec);
    if (id) designed++;
    else skipped++;
  }

  return { designed, skipped };
}