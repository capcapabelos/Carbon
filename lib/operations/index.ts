// ============================================================================
// lib/operations/index.ts — Public API for the Operations System
// ============================================================================

// Core types
export * from './types';

// Bus
export { OperationBus, createOperationBus } from './bus';

// Validators
export { validateOperation } from './validators';

// Mutations
export { executeObjectMutation } from './mutations/object-mutations';
export { executeLinkMutation } from './mutations/link-mutations';
export { executePropertyMutation } from './mutations/property-mutations';
export { executeAnnotationMutation } from './mutations/annotation-mutations';

// Feedback loop
export { generateFeedbackSignal, createSignalWriter } from './feedback/signal-generator';