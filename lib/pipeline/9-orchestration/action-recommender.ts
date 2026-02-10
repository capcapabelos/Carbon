// lib/pipeline/9-orchestration/action-recommender.ts
/**
 * L9: Action Recommender
 * 
 * Takes patterns from L8 and determines which ones deserve
 * automated action vs just being displayed as insights.
 * 
 * Decision criteria:
 * - Confidence ≥ 0.7 AND actionable = true → candidate for workflow
 * - Priority ≥ 4 → urgent, bump to top
 * - Has clear entity targets → can design specific automation
 * - Pattern type is 'opportunity' or 'risk' → more likely actionable
 * 
 * This is the GATE between intelligence and action.
 * Not every pattern needs a workflow — most are just insights.
 */

import { getActivePatterns, type StoredPattern } from '../8-patterns/pattern-store';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface ActionRecommendation {
  pattern_id: string;
  pattern_title: string;
  action_type: 'create_workflow' | 'send_notification' | 'update_dashboard' | 'schedule_review';
  urgency: 'immediate' | 'soon' | 'when_convenient';
  reason: string;
  target_object_ids: string[];
  suggested_tools?: string[];
}

export interface RecommendationResult {
  recommendations: ActionRecommendation[];
  patterns_reviewed: number;
  actionable_count: number;
  info_only_count: number;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Review all active patterns and recommend actions.
 */
export async function recommendActions(
  userId: string,
  options: { maxRecommendations?: number } = {},
): Promise<RecommendationResult> {
  const maxRec = options.maxRecommendations || 10;
  const patterns = await getActivePatterns(userId, { limit: 50 });

  const recommendations: ActionRecommendation[] = [];
  let actionable = 0;
  let infoOnly = 0;

  for (const pattern of patterns) {
    const recommendation = evaluatePattern(pattern);
    if (recommendation) {
      recommendations.push(recommendation);
      actionable++;
    } else {
      infoOnly++;
    }
  }

  // Sort by urgency then priority
  const urgencyOrder: Record<string, number> = { immediate: 3, soon: 2, when_convenient: 1 };
  recommendations.sort((a, b) => {
    const urgDiff = (urgencyOrder[b.urgency] || 0) - (urgencyOrder[a.urgency] || 0);
    if (urgDiff !== 0) return urgDiff;
    return 0;
  });

  return {
    recommendations: recommendations.slice(0, maxRec),
    patterns_reviewed: patterns.length,
    actionable_count: actionable,
    info_only_count: infoOnly,
  };
}

// ============================================================================
// EVALUATION LOGIC
// ============================================================================

function evaluatePattern(pattern: StoredPattern): ActionRecommendation | null {
  const meta = (pattern as any).metadata || {};
  const isActionable = meta.actionable === true;
  const hasTargets = (pattern.involves_object_ids || []).length > 0;

  // Gate 1: Must be actionable and have targets
  if (!isActionable || !hasTargets) return null;

  // Gate 2: Confidence must be sufficient
  if (pattern.confidence < 0.6) return null;

  // Determine action type based on pattern type
  let actionType: ActionRecommendation['action_type'];
  let urgency: ActionRecommendation['urgency'];
  let suggestedTools: string[] | undefined;

  switch (pattern.pattern_type) {
    case 'anomaly':
      actionType = pattern.priority >= 4 ? 'send_notification' : 'update_dashboard';
      urgency = pattern.priority >= 4 ? 'immediate' : 'soon';
      break;

    case 'risk':
      actionType = pattern.priority >= 4 ? 'create_workflow' : 'schedule_review';
      urgency = pattern.priority >= 4 ? 'immediate' : 'soon';
      suggestedTools = ['gmail_send_email', 'slack_send_message'];
      break;

    case 'opportunity':
      actionType = 'create_workflow';
      urgency = pattern.priority >= 4 ? 'soon' : 'when_convenient';
      suggestedTools = ['gmail_send_email', 'hubspot_create_deal'];
      break;

    case 'trend':
      actionType = 'update_dashboard';
      urgency = 'when_convenient';
      break;

    default:
      // Relationships, clusters, sequences → mostly informational
      if (pattern.priority >= 4) {
        actionType = 'schedule_review';
        urgency = 'when_convenient';
      } else {
        return null; // Info only
      }
  }

  return {
    pattern_id: pattern.id,
    pattern_title: pattern.title,
    action_type: actionType,
    urgency,
    reason: buildActionReason(pattern),
    target_object_ids: pattern.involves_object_ids || [],
    suggested_tools: suggestedTools,
  };
}

function buildActionReason(pattern: StoredPattern): string {
  const confidence = Math.round(pattern.confidence * 100);
  return `Patrón "${pattern.pattern_type}" con ${confidence}% confianza y prioridad ${pattern.priority}/5. ${pattern.description.substring(0, 150)}`;
}