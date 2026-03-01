// ═══════════════════════════════════════════════════════════════════
// lib/workspace/intent/intent-signals.ts
//
// SIGNAL EXTRACTION — Ciro's ears for intent
//
// Every interaction carries signals about what the user wants.
// This module extracts them from:
//
//   Conversations:  "I want to monitor bird migrations" → goal_statement
//   Actions:        User runs completeness_audit 3 times → action_pattern
//   Data changes:   New data types appear → data_change
//   Direct answers: User answers Ciro's question → question_answered
//
// Signals feed into the intent model, which evolves the understanding.
// ═══════════════════════════════════════════════════════════════════

export interface IntentSignal {
  type: SignalType;
  content: string;
  confidence: number;      // 0-1: how sure are we this is a real signal?
  source: SignalSource;
  timestamp: string;
  // Optional context
  isRevision?: boolean;    // Is this replacing an existing belief?
  actionId?: string;       // For action_pattern signals
  questionId?: string;     // For question_answered signals
}

export type SignalType =
  | 'goal_statement'      // User stated a goal
  | 'domain_context'      // User revealed domain info
  | 'constraint'          // User specified a constraint
  | 'frequency_hint'      // User mentioned data frequency
  | 'urgency_hint'        // User mentioned urgency
  | 'action_pattern'      // Inferred from repeated actions
  | 'question_answered'   // User answered Ciro's question
  | 'autonomy_change'     // User changed trust level
  | 'data_change';        // Data itself changed

export type SignalSource = 'conversation' | 'action' | 'system' | 'onboarding';

// ============================================================================
// CONVERSATION SIGNAL EXTRACTION
// ============================================================================

/**
 * Extract intent signals from a user message.
 * Returns 0-N signals — a single message can carry multiple signals.
 */
export function extractSignalsFromMessage(
  message: string,
  existingGoal?: string,
): IntentSignal[] {
  const signals: IntentSignal[] = [];
  const lower = message.toLowerCase();
  const now = new Date().toISOString();

  // ── Goal detection ──
  const goalPatterns = [
    /(?:i want to|quiero|my goal is|mi objetivo es|i need to|necesito)\s+(.{10,})/i,
    /(?:the purpose is|el propósito es|we're trying to|estamos intentando)\s+(.{10,})/i,
    /(?:i'm looking to|busco|we need|necesitamos)\s+(.{10,})/i,
    /(?:help me|ayúdame a)\s+(.{10,})/i,
  ];
  for (const pattern of goalPatterns) {
    const match = message.match(pattern);
    if (match) {
      signals.push({
        type: 'goal_statement',
        content: match[1].trim().replace(/[.!?]+$/, ''),
        confidence: 0.9,
        source: 'conversation',
        timestamp: now,
        isRevision: !!existingGoal,
      });
      break; // Only one goal per message
    }
  }

  // ── Domain detection ──
  const domainPatterns = [
    /(?:we work with|trabajamos con|our data is about|nuestros datos son de|this is for)\s+(.{5,})/i,
    /(?:in the field of|en el campo de|industry:|sector:)\s+(.{5,})/i,
  ];
  for (const pattern of domainPatterns) {
    const match = message.match(pattern);
    if (match) {
      signals.push({
        type: 'domain_context',
        content: match[1].trim().replace(/[.!?]+$/, ''),
        confidence: 0.85,
        source: 'conversation',
        timestamp: now,
      });
      break;
    }
  }

  // ── Constraint detection ──
  const constraintKeywords = [
    /(?:must|tiene que|should always|siempre debe|never|nunca|only via|solo por)\s+(.{5,})/i,
    /(?:can't|no puede|don't|no)\s+(.{5,})/i,
  ];
  for (const pattern of constraintKeywords) {
    const match = message.match(pattern);
    if (match) {
      signals.push({
        type: 'constraint',
        content: match[1].trim().replace(/[.!?]+$/, ''),
        confidence: 0.7,
        source: 'conversation',
        timestamp: now,
      });
    }
  }

  // ── Frequency hints ──
  const freqPatterns: Array<[RegExp, string]> = [
    [/real.?time|tiempo real|live|en vivo/, 'real-time'],
    [/every hour|cada hora|hourly/, 'hourly'],
    [/daily|diario|cada día|every day/, 'daily'],
    [/weekly|semanal|cada semana/, 'weekly'],
    [/monthly|mensual|cada mes/, 'monthly'],
    [/batch|lote|upload|subida/, 'batch upload'],
  ];
  for (const [pattern, freq] of freqPatterns) {
    if (pattern.test(lower)) {
      signals.push({
        type: 'frequency_hint',
        content: freq,
        confidence: 0.8,
        source: 'conversation',
        timestamp: now,
      });
      break;
    }
  }

  // ── Urgency hints ──
  const urgencyPatterns: Array<[RegExp, string]> = [
    [/immediate|inmediato|right away|ahora mismo|asap/, 'immediate (minutes)'],
    [/within an hour|en una hora|same hour/, 'within 1 hour'],
    [/same day|mismo día|today|hoy/, 'same day'],
    [/weekly digest|resumen semanal|weekly summary/, 'weekly digest'],
    [/no rush|no hay prisa|when you can|cuando puedas/, 'no urgency'],
  ];
  for (const [pattern, urgency] of urgencyPatterns) {
    if (pattern.test(lower)) {
      signals.push({
        type: 'urgency_hint',
        content: urgency,
        confidence: 0.8,
        source: 'conversation',
        timestamp: now,
      });
      break;
    }
  }

  // ── Autonomy signals ──
  if (/do it|hazlo|go ahead|adelante|just do|solo haz|don't ask|no preguntes/.test(lower)) {
    signals.push({
      type: 'autonomy_change',
      content: '1', // Upgrade to level 1
      confidence: 0.7,
      source: 'conversation',
      timestamp: now,
    });
  }
  if (/always ask|siempre pregunta|let me decide|déjame decidir|ask first|pregunta primero/.test(lower)) {
    signals.push({
      type: 'autonomy_change',
      content: '0', // Downgrade to level 0
      confidence: 0.9,
      source: 'conversation',
      timestamp: now,
    });
  }

  return signals;
}

// ============================================================================
// ACTION PATTERN EXTRACTION
// ============================================================================

/**
 * Extract intent signal from an action the user executed.
 * Over time, repeated actions reveal implicit goals.
 */
export function extractSignalFromAction(
  actionId: string,
  params: Record<string, any>,
  wasSuccessful: boolean,
): IntentSignal {
  return {
    type: 'action_pattern',
    content: `Executed ${actionId}${params.typeName ? ` on ${params.typeName}` : ''}`,
    confidence: wasSuccessful ? 0.6 : 0.3,
    source: 'action',
    timestamp: new Date().toISOString(),
    actionId,
  };
}

// ============================================================================
// DATA CHANGE SIGNALS
// ============================================================================

/**
 * Signal that the data landscape changed — new types, volumes shifted, etc.
 */
export function createDataChangeSignal(description: string): IntentSignal {
  return {
    type: 'data_change',
    content: description,
    confidence: 1,
    source: 'system',
    timestamp: new Date().toISOString(),
  };
}

// ============================================================================
// ONBOARDING ANSWER SIGNALS
// ============================================================================

/**
 * Signal from a user answering one of Ciro's questions.
 */
export function createAnswerSignal(
  questionId: string,
  answer: string,
): IntentSignal {
  return {
    type: 'question_answered',
    content: answer,
    confidence: 0.95,
    source: 'onboarding',
    timestamp: new Date().toISOString(),
    questionId,
  };
}