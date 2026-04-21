// ═══════════════════════════════════════════════════════════════════
// lib/chains/index.ts
//
// Fase 6.3 — Barrel export del motor de execution chains.
//
// Consumo típico:
//
//   // Write path (Fase 6.4):
//   import { emitOntologyChange } from '@/lib/chains';
//
//   // Wrapper (Fase 6.6):
//   import { extractChainContext, fetchChainSeed } from '@/lib/chains';
//
//   // Dispatcher worker (Fase 6.5):
//   import {
//     createConsumer, runLoopGuard,
//     buildChildChainContext, mergeChainContextIntoParams,
//   } from '@/lib/chains';
// ═══════════════════════════════════════════════════════════════════

// Public API — event bus
export {
  emitEvent,
  createConsumer,
  streamKey,
  DEFAULT_MAX_LEN,
  DEFAULT_BLOCK_MS,
  DEFAULT_READ_COUNT,
  DEFAULT_CLAIM_IDLE_MS,
} from './event-bus';
export type { EmitResult } from './event-bus';

// Public API — ontology emitter
export {
  emitOntologyChange,
  emitOntologyChanges,
} from './ontology-emitter';
export type { EmitOntologyChangeInput } from './ontology-emitter';

// Public API — chain context
export {
  extractChainContext,
  buildChildChainContext,
  fetchChainSeed,
  mergeChainContextIntoParams,
  CHAIN_PARAM_UPSTREAM,
  CHAIN_PARAM_ROOT,
  CHAIN_PARAM_ROOT_TRACE,
  CHAIN_PARAM_DEPTH,
} from './chain-context';

// Public API — loop guard
export {
  checkDepth,
  detectCycle,
  runLoopGuard,
  MAX_CHAIN_DEPTH,
} from './loop-guard';

// Public API — dispatcher matching
export { matchEvent } from './dispatcher';
export type { MatchResult } from './dispatcher';

// Types
export type {
  OntologyEventType,
  OntologyEvent,
  ChainContext,
  ChainSeed,
  LoopGuardReason,
  LoopGuardResult,
  DispatcherMatch,
  EventBusConfig,
  ConsumedEvent,
  ConsumerHandle,
} from './types';
