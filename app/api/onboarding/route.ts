// app/api/onboarding/route.ts
/**
 * Onboarding API — Tenant & Profile Management
 * 
 * POST   /api/onboarding          → Create tenant (signup)
 * GET    /api/onboarding          → Get current tenant + profile + progress
 * PATCH  /api/onboarding          → Update profile (milestone, dismiss suggestion, etc.)
 * 
 * POST   /api/onboarding/events   → Log onboarding event (analytics)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  detectSegment,
  evaluateProgress,
  getNextAction,
  computeSuggestions,
  getRecommendedIntegrations,
  createDefaultProfile,
  type UsageIntent,
  type TeamSize,
  type UserSegment,
} from '@/lib/onboarding/engine';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ── POST: Create tenant (first-time signup) ──
export async function POST(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  const { name, intent, teamSize, industry } = body as {
    name: string;
    intent: UsageIntent;
    teamSize?: TeamSize;
    industry?: string;
  };

  if (!name || !intent) {
    return NextResponse.json({ error: 'name and intent required' }, { status: 400 });
  }

  // Check if user already has a tenant
  const { data: existing } = await supabase
    .from('tenants')
    .select('id')
    .eq('owner_user_id', userId)
    .limit(1)
    .single();

  if (existing) {
    return NextResponse.json({ error: 'Tenant already exists', tenant_id: existing.id }, { status: 409 });
  }

  // Detect segment
  const segment = detectSegment(intent, teamSize);

  // Create tenant
  const profile = createDefaultProfile();
  profile.milestones.identity_configured = true; // They just configured identity!

  const { data: tenant, error } = await supabase
    .from('tenants')
    .insert({
      name,
      segment,
      industry: industry || null,
      employee_range: teamSize || '1',
      owner_user_id: userId,
      onboarding_profile: profile,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Also create a tenant_members row for the owner
  await supabase.from('tenant_members').insert({
    tenant_id: tenant.id,
    user_id: userId,
    role: 'owner',
  });

  // Log event
  await supabase.from('onboarding_events').insert({
    tenant_id: tenant.id,
    user_id: userId,
    event_type: 'tenant_created',
    event_data: { segment, industry, intent, teamSize },
  });

  await supabase.from('onboarding_events').insert({
    tenant_id: tenant.id,
    user_id: userId,
    event_type: 'milestone_reached',
    event_data: { milestone: 'identity_configured' },
  });

  // Compute initial state to return
  const progress = evaluateProgress(profile.milestones, segment);
  const nextAction = getNextAction(profile.milestones, segment);
  const integrations = getRecommendedIntegrations(segment, industry);

  return NextResponse.json({
    tenant,
    progress,
    nextAction,
    recommendedIntegrations: integrations,
  }, { status: 201 });
}

// ── GET: Fetch current tenant, profile, and computed state ──
export async function GET(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Find tenant (owner or member)
  const { data: tenantByOwner } = await supabase
    .from('tenants')
    .select('*')
    .eq('owner_user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .single();

  let tenant = tenantByOwner;

  if (!tenant) {
    // Check membership
    const { data: membership } = await supabase
      .from('tenant_members')
      .select('tenant_id')
      .eq('user_id', userId)
      .order('joined_at', { ascending: true })
      .limit(1)
      .single();

    if (membership) {
      const { data: t } = await supabase
        .from('tenants')
        .select('*')
        .eq('id', membership.tenant_id)
        .single();
      tenant = t;
    }
  }

  if (!tenant) {
    // No tenant = new user, needs onboarding
    return NextResponse.json({ tenant: null, needsOnboarding: true });
  }

  const profile = tenant.onboarding_profile;
  const segment = tenant.segment as UserSegment;

  const progress = evaluateProgress(profile.milestones, segment);
  const nextAction = getNextAction(profile.milestones, segment);
  const suggestions = computeSuggestions(profile, segment);
  const integrations = getRecommendedIntegrations(segment, tenant.industry);

  return NextResponse.json({
    tenant,
    progress,
    nextAction,
    suggestions,
    recommendedIntegrations: integrations,
  });
}

// ── PATCH: Update onboarding state ──
export async function PATCH(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  // Find tenant
  const { data: tenant } = await supabase
    .from('tenants')
    .select('id, segment, onboarding_profile')
    .eq('owner_user_id', userId)
    .limit(1)
    .single();

  if (!tenant) {
    return NextResponse.json({ error: 'No tenant found' }, { status: 404 });
  }

  const profile = { ...tenant.onboarding_profile };
  let eventType: string | null = null;
  let eventData: Record<string, any> = {};

  // Handle different update types
  if (body.milestone) {
    // Set a milestone
    profile.milestones[body.milestone as keyof typeof profile.milestones] = true;
    eventType = 'milestone_reached';
    eventData = { milestone: body.milestone };

    // Check if all milestones are complete
    const progress = evaluateProgress(profile.milestones, tenant.segment as UserSegment);
    if (progress.isComplete && !profile.completed_at) {
      profile.completed_at = new Date().toISOString();
      eventType = 'onboarding_completed';
    }
  }

  if (body.dismiss_suggestion) {
    profile.dismissed_suggestions = [
      ...profile.dismissed_suggestions,
      body.dismiss_suggestion,
    ];
    eventType = 'suggestion_dismissed';
    eventData = { suggestion_id: body.dismiss_suggestion };
  }

  if (body.discover_feature) {
    if (!profile.feature_discoveries.includes(body.discover_feature)) {
      profile.feature_discoveries = [
        ...profile.feature_discoveries,
        body.discover_feature,
      ];
    }
  }

  if (body.current_focus !== undefined) {
    profile.current_focus = body.current_focus;
  }

  // Persist
  const { error } = await supabase
    .from('tenants')
    .update({
      onboarding_profile: profile,
      updated_at: new Date().toISOString(),
    })
    .eq('id', tenant.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Log event
  if (eventType) {
    await supabase.from('onboarding_events').insert({
      tenant_id: tenant.id,
      user_id: userId,
      event_type: eventType,
      event_data: eventData,
    });
  }

  // Return updated state
  const progress = evaluateProgress(profile.milestones, tenant.segment as UserSegment);
  const nextAction = getNextAction(profile.milestones, tenant.segment as UserSegment);

  return NextResponse.json({ profile, progress, nextAction });
}