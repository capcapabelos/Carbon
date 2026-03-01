// lib/workspace/intent/index.ts — Intent System Public API

export { loadIntent, saveIntent, loadIntentHistory, loadIntentFromGraph } from './intent-store';
export type { StoredIntent, IntentSnapshot, IntentSource } from './intent-store';

export { evolveIntent, createEmptyIntent } from './intent-model';

export {
  extractSignalsFromMessage,
  extractSignalFromAction,
  createDataChangeSignal,
  createAnswerSignal,
} from './intent-signals';
export type { IntentSignal, SignalType, SignalSource } from './intent-signals';