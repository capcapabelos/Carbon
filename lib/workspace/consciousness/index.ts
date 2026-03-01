// lib/workspace/consciousness/index.ts — Consciousness System Public API

export {
  computeAwareness,
  type AwarenessState,
  type Observation,
  type Gap,
  type Opportunity,
  type Risk,
  type SelfAssessment,
} from './ciro-consciousness';

export {
  createInitialTrust,
  recordTrustEvent,
  shouldAskPermission,
  getEventImpact,
  buildTrustSummary,
  type TrustState,
  type TrustEvidence,
  type TrustEventType,
  type TrustSummary,
} from './trust-system';

export {
  generateOnboardingMessage,
  createOnboardingState,
  type OnboardingStage,
  type OnboardingState,
} from './onboarding';