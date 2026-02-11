// hooks/useOnboarding.ts
/**
 * Adaptive Onboarding Hook
 * 
 * Loads the user's onboarding state (tenant + profile + progress).
 * Exposes:
 * - Current progress & milestones
 * - Next recommended action
 * - Contextual suggestions
 * - Functions to update state (mark milestone, dismiss suggestion)
 * 
 * This hook is UI-framework-agnostic — it doesn't render anything.
 * Any component can use it to know what to show.
 */

'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  type UserSegment,
  type OnboardingProfile,
  type OnboardingProgress,
  type NextAction,
  type Suggestion,
  type MilestoneKey,
} from '@/lib/onboarding/engine';

// ============================================================================
// TYPES
// ============================================================================

interface TenantInfo {
  id: string;
  name: string;
  segment: UserSegment;
  industry: string | null;
  plan: string;
  owner_user_id: string;
  onboarding_profile: OnboardingProfile;
}

interface OnboardingState {
  tenant: TenantInfo | null;
  needsOnboarding: boolean;  // No tenant yet → show signup questionnaire
  progress: OnboardingProgress | null;
  nextAction: NextAction | null;
  suggestions: Suggestion[];
  recommendedIntegrations: string[];
  loading: boolean;
  error: string | null;
}

interface UseOnboardingReturn extends OnboardingState {
  // Actions
  createTenant: (params: {
    name: string;
    intent: 'personal' | 'business' | 'invited';
    teamSize?: '1' | '2-10' | '11-50' | '50+';
    industry?: string;
  }) => Promise<void>;

  markMilestone: (milestone: MilestoneKey) => Promise<void>;
  dismissSuggestion: (suggestionId: string) => Promise<void>;
  discoverFeature: (featureId: string) => Promise<void>;
  setFocus: (focus: string | null) => Promise<void>;
  refresh: () => Promise<void>;

  // Computed helpers
  isComplete: boolean;
  isMilestoneComplete: (milestone: MilestoneKey) => boolean;
  hasDiscoveredFeature: (featureId: string) => boolean;
}

// ============================================================================
// HOOK
// ============================================================================

export function useOnboarding(userId: string): UseOnboardingReturn {
  const [state, setState] = useState<OnboardingState>({
    tenant: null,
    needsOnboarding: false,
    progress: null,
    nextAction: null,
    suggestions: [],
    recommendedIntegrations: [],
    loading: true,
    error: null,
  });

  const headers = useCallback(() => ({
    'Content-Type': 'application/json',
    'X-User-Id': userId,
  }), [userId]);

  // ── Load state ──
  const loadState = useCallback(async () => {
    try {
      const res = await fetch('/api/onboarding', { headers: headers() });
      const data = await res.json();

      setState({
        tenant: data.tenant,
        needsOnboarding: data.needsOnboarding || false,
        progress: data.progress || null,
        nextAction: data.nextAction || null,
        suggestions: data.suggestions || [],
        recommendedIntegrations: data.recommendedIntegrations || [],
        loading: false,
        error: null,
      });
    } catch (err: any) {
      setState(prev => ({ ...prev, loading: false, error: err.message }));
    }
  }, [headers]);

  useEffect(() => {
    if (userId) loadState();
  }, [userId, loadState]);

  // ── Create tenant (signup) ──
  const createTenant = useCallback(async (params: {
    name: string;
    intent: 'personal' | 'business' | 'invited';
    teamSize?: '1' | '2-10' | '11-50' | '50+';
    industry?: string;
  }) => {
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(params),
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.error);

      setState(prev => ({
        ...prev,
        tenant: data.tenant,
        needsOnboarding: false,
        progress: data.progress,
        nextAction: data.nextAction,
        recommendedIntegrations: data.recommendedIntegrations || [],
      }));
    } catch (err: any) {
      setState(prev => ({ ...prev, error: err.message }));
      throw err;
    }
  }, [headers]);

  // ── Mark milestone ──
  const markMilestone = useCallback(async (milestone: MilestoneKey) => {
    try {
      const res = await fetch('/api/onboarding', {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ milestone }),
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.error);

      setState(prev => ({
        ...prev,
        tenant: prev.tenant ? {
          ...prev.tenant,
          onboarding_profile: data.profile,
        } : null,
        progress: data.progress,
        nextAction: data.nextAction,
      }));
    } catch (err: any) {
      console.error('[Onboarding] Failed to mark milestone:', err.message);
    }
  }, [headers]);

  // ── Dismiss suggestion ──
  const dismissSuggestion = useCallback(async (suggestionId: string) => {
    try {
      await fetch('/api/onboarding', {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ dismiss_suggestion: suggestionId }),
      });

      setState(prev => ({
        ...prev,
        suggestions: prev.suggestions.filter(s => s.id !== suggestionId),
      }));
    } catch (err: any) {
      console.error('[Onboarding] Failed to dismiss suggestion:', err.message);
    }
  }, [headers]);

  // ── Discover feature ──
  const discoverFeature = useCallback(async (featureId: string) => {
    try {
      await fetch('/api/onboarding', {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ discover_feature: featureId }),
      });
    } catch (err: any) {
      console.error('[Onboarding] Failed to track feature discovery:', err.message);
    }
  }, [headers]);

  // ── Set focus ──
  const setFocus = useCallback(async (focus: string | null) => {
    try {
      await fetch('/api/onboarding', {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ current_focus: focus }),
      });
    } catch (err: any) {
      console.error('[Onboarding] Failed to set focus:', err.message);
    }
  }, [headers]);

  // ── Computed ──
  const isComplete = state.progress?.isComplete || false;

  const isMilestoneComplete = useCallback((milestone: MilestoneKey): boolean => {
    return state.tenant?.onboarding_profile.milestones[milestone] || false;
  }, [state.tenant]);

  const hasDiscoveredFeature = useCallback((featureId: string): boolean => {
    return state.tenant?.onboarding_profile.feature_discoveries.includes(featureId) || false;
  }, [state.tenant]);

  return {
    ...state,
    createTenant,
    markMilestone,
    dismissSuggestion,
    discoverFeature,
    setFocus,
    refresh: loadState,
    isComplete,
    isMilestoneComplete,
    hasDiscoveredFeature,
  };
}