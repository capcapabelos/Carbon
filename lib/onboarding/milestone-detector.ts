// lib/onboarding/milestone-detector.ts
/**
 * Milestone Auto-Detector
 * 
 * Called by the pipeline worker after key events (ingestion, sync, reasoning).
 * Checks system state against the tenant's onboarding milestones and
 * auto-marks any newly completed ones.
 * 
 * This is the "invisible hand" that advances onboarding without user action.
 * The user connects data → entities appear → detector marks 'first_data_ingested'.
 * The reasoner finds a pattern → detector marks 'first_insight_seen'.
 * 
 * @module lib/onboarding/milestone-detector
 */

import { createClient } from '@supabase/supabase-js';
import { detectMilestones, type Milestones, type MilestoneKey } from './engine';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

interface DetectorResult {
  tenant_id: string;
  newly_completed: MilestoneKey[];
  was_already_complete: boolean;
  is_now_complete: boolean;
}

/**
 * Check and update milestones for a specific tenant.
 * Call this after any significant system event.
 * 
 * @param tenantId - The tenant to check
 * @returns Which milestones were newly completed (empty array if none)
 */
export async function checkAndUpdateMilestones(tenantId: string): Promise<DetectorResult> {
  // 1. Get current tenant state
  const { data: tenant, error: tenantError } = await supabase
    .from('tenants')
    .select('id, segment, onboarding_profile, owner_user_id')
    .eq('id', tenantId)
    .single();

  if (tenantError || !tenant) {
    return { tenant_id: tenantId, newly_completed: [], was_already_complete: false, is_now_complete: false };
  }

  const profile = tenant.onboarding_profile;
  const milestones: Milestones = profile.milestones;

  // If onboarding is already complete, skip
  if (profile.completed_at) {
    return { tenant_id: tenantId, newly_completed: [], was_already_complete: true, is_now_complete: true };
  }

  // 2. Gather system state
  const userId = tenant.owner_user_id;

  // Count active integrations (credentials with status = 'active')
  const { count: activeIntegrations } = await supabase
    .from('integration_credentials')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'active');

  // Count entities
  const { count: totalEntities } = await supabase
    .from('objects')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  // Count active patterns
  const { count: activePatterns } = await supabase
    .from('patterns')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('status', ['new', 'acknowledged']);

  // Count team members
  const { count: teamMemberCount } = await supabase
    .from('tenant_members')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);

  // 3. Detect newly completed milestones
  const systemState = {
    tenantConfigured: true, // If we got here, tenant exists
    activeIntegrations: activeIntegrations || 0,
    totalEntities: totalEntities || 0,
    activePatterns: activePatterns || 0,
    teamMemberCount: teamMemberCount || 0,
    hasCustomView: false,       // TODO: check user preferences table
    hasPermissionRules: false,  // TODO: check permissions config
  };

  const newlyCompleted = detectMilestones(milestones, systemState);

  if (newlyCompleted.length === 0) {
    return { tenant_id: tenantId, newly_completed: [], was_already_complete: false, is_now_complete: false };
  }

  // 4. Update milestones
  const updatedMilestones = { ...milestones };
  for (const key of newlyCompleted) {
    updatedMilestones[key] = true;
  }

  // Check if all required milestones are now complete
  const { getRequiredMilestones } = await import('./engine');
  const required = getRequiredMilestones(tenant.segment);
  const allComplete = required.every(key => updatedMilestones[key]);

  const updatedProfile = {
    ...profile,
    milestones: updatedMilestones,
    ...(allComplete ? { completed_at: new Date().toISOString() } : {}),
  };

  await supabase
    .from('tenants')
    .update({
      onboarding_profile: updatedProfile,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenantId);

  // 5. Log events
  for (const milestone of newlyCompleted) {
    await supabase.from('onboarding_events').insert({
      tenant_id: tenantId,
      user_id: userId,
      event_type: 'milestone_reached',
      event_data: { milestone, auto_detected: true },
    });
  }

  if (allComplete) {
    await supabase.from('onboarding_events').insert({
      tenant_id: tenantId,
      user_id: userId,
      event_type: 'onboarding_completed',
      event_data: { auto_detected: true },
    });
  }

  return {
    tenant_id: tenantId,
    newly_completed: newlyCompleted,
    was_already_complete: false,
    is_now_complete: allComplete,
  };
}

/**
 * Get tenant ID from user ID.
 * Helper for pipeline worker which only has user_id context.
 */
export async function getTenantIdForUser(userId: string): Promise<string | null> {
  // Check owner first
  const { data: owned } = await supabase
    .from('tenants')
    .select('id')
    .eq('owner_user_id', userId)
    .limit(1)
    .single();

  if (owned) return owned.id;

  // Check membership
  const { data: member } = await supabase
    .from('tenant_members')
    .select('tenant_id')
    .eq('user_id', userId)
    .limit(1)
    .single();

  return member?.tenant_id || null;
}

/**
 * Call this from the pipeline worker after each processing cycle.
 * It's lightweight — just a few SELECT counts + one UPDATE.
 * 
 * Usage in pipeline-worker.ts:
 * 
 *   import { getTenantIdForUser, checkAndUpdateMilestones } from '@/lib/onboarding/milestone-detector';
 * 
 *   // After processing signals for a user:
 *   const tenantId = await getTenantIdForUser(userId);
 *   if (tenantId) {
 *     const result = await checkAndUpdateMilestones(tenantId);
 *     if (result.newly_completed.length > 0) {
 *       logger.info({ tenantId, milestones: result.newly_completed }, '🎯 Onboarding milestones auto-completed');
 *     }
 *   }
 */