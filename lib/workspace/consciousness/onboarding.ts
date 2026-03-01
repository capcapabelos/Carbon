// ═══════════════════════════════════════════════════════════════════
// lib/workspace/consciousness/onboarding.ts
//
// ONBOARDING — Ciro's first conversation with purpose
//
// This is NOT a setup wizard. It's an intelligent dialog where
// Ciro examines what data already exists and asks the RIGHT
// questions to understand what the user needs.
//
// If the data is about birds → "I see migration tracking data.
//   Are you monitoring routes in real-time, or analyzing
//   historical patterns?"
//
// If the data is about orders → "You have 12,000 orders across
//   3 regions. Are you focused on fulfillment performance,
//   or customer analytics?"
//
// The onboarding adapts to what's already known and skips
// questions the data itself answers.
// ═══════════════════════════════════════════════════════════════════

import type { CanvasIntent, CiroProactiveMessage } from '../types';
import { createEmptyIntent } from '../intent/intent-model';

// ============================================================================
// ONBOARDING STAGE
// ============================================================================

export type OnboardingStage =
  | 'welcome'           // First contact — examine data, initial question
  | 'purpose'           // Understanding the primary goal
  | 'specifics'         // Drilling into details (frequency, urgency, output)
  | 'confirmation'      // Reflecting back understanding, asking to confirm
  | 'complete';         // Onboarding done — Ciro is operational

export interface OnboardingState {
  stage: OnboardingStage;
  /** What Ciro has learned so far */
  partialIntent: Partial<CanvasIntent>;
  /** Questions already asked (don't repeat) */
  askedQuestions: string[];
  /** User answers collected */
  answers: Array<{ question: string; answer: string }>;
  /** Data-derived context (what Ciro inferred from the organism) */
  dataContext: DataContext;
}

interface DataContext {
  hasData: boolean;
  typeNames: string[];
  totalRecords: number;
  domainHint: string;    // Inferred from type names and synthesis
  complexityHint: 'simple' | 'moderate' | 'complex';
  anomalyCount: number;
}

// ============================================================================
// ONBOARDING ENGINE
// ============================================================================

/**
 * Generate the next onboarding message based on current state.
 * Each call advances the conversation by one step.
 */
export function generateOnboardingMessage(
  state: OnboardingState,
  userResponse?: string,
): OnboardingOutput {
  switch (state.stage) {
    case 'welcome':
      return generateWelcome(state);
    case 'purpose':
      return generatePurposeQuestion(state, userResponse);
    case 'specifics':
      return generateSpecificsQuestion(state, userResponse);
    case 'confirmation':
      return generateConfirmation(state, userResponse);
    case 'complete':
      return { message: null, nextState: state, complete: true };
  }
}

/**
 * Create the initial onboarding state from the organism data.
 */
export function createOnboardingState(
  types: Array<{ name: string; total: number; synthesis: string }>,
  anomalyCount: number,
): OnboardingState {
  const totalRecords = types.reduce((s, t) => s + t.total, 0);
  const domainHint = inferDomain(types);
  const complexity: DataContext['complexityHint'] =
    types.length <= 2 ? 'simple' : types.length <= 5 ? 'moderate' : 'complex';

  return {
    stage: 'welcome',
    partialIntent: {},
    askedQuestions: [],
    answers: [],
    dataContext: {
      hasData: types.length > 0,
      typeNames: types.map(t => t.name),
      totalRecords,
      domainHint,
      complexityHint: complexity,
      anomalyCount,
    },
  };
}

// ============================================================================
// STAGE: WELCOME
// ============================================================================

function generateWelcome(state: OnboardingState): OnboardingOutput {
  const ctx = state.dataContext;
  let content: string;
  let choices: CiroProactiveMessage['choices'];

  if (!ctx.hasData) {
    // Empty canvas — no data yet
    content = `¡Hola! Soy Ciro, tu asistente de datos. Veo que este espacio de trabajo está vacío todavía. ¿Qué tipo de datos vas a trabajar aquí?`;
    choices = [
      { label: 'Voy a subir datos', value: 'will_upload', description: 'Tengo archivos o bases de datos que conectar' },
      { label: 'Estoy explorando', value: 'exploring', description: 'Quiero ver qué puede hacer la plataforma' },
    ];
  } else if (ctx.totalRecords < 100) {
    // Small dataset
    content = `¡Hola! Soy Ciro. Veo que tienes ${ctx.typeNames.join(' y ')} con ${ctx.totalRecords.toLocaleString()} registros${ctx.domainHint ? ` — parece que trabajas con ${ctx.domainHint}` : ''}. ¿Qué necesitas hacer con estos datos?`;
    choices = [
      { label: 'Entender mis datos', value: 'explore', description: 'Quiero saber qué tengo y qué significa' },
      { label: 'Tengo un objetivo concreto', value: 'goal', description: 'Sé lo que necesito lograr' },
      { label: 'Solo vigilar', value: 'monitor', description: 'Quiero que me avises si algo cambia' },
    ];
  } else {
    // Substantial dataset
    const typeList = ctx.typeNames.slice(0, 3).join(', ');
    const moreTypes = ctx.typeNames.length > 3 ? ` y ${ctx.typeNames.length - 3} más` : '';
    const issueNote = ctx.anomalyCount > 0
      ? ` He detectado ${ctx.anomalyCount} situaciones que necesitan atención.`
      : ' Los datos se ven bien de entrada.';

    content = `¡Hola! Soy Ciro y ya conozco tus datos: ${typeList}${moreTypes} — ${ctx.totalRecords.toLocaleString()} registros en total${ctx.domainHint ? ` del ámbito de ${ctx.domainHint}` : ''}.${issueNote} ¿Qué es lo más importante para ti con estos datos?`;
    choices = [
      { label: 'Que estén siempre bien', value: 'quality', description: 'Calidad, limpieza, sin errores' },
      { label: 'Sacar insights', value: 'insights', description: 'Entender patrones, tendencias, oportunidades' },
      { label: 'Automatizar procesos', value: 'automate', description: 'Monitoreo, alertas, reportes automáticos' },
      { label: 'Tengo un objetivo específico', value: 'goal', description: 'Déjame explicarte lo que necesito' },
    ];
  }

  return {
    message: buildMessage('onboarding', 'high', content, choices),
    nextState: { ...state, stage: 'purpose', askedQuestions: ['welcome'] },
    complete: false,
  };
}

// ============================================================================
// STAGE: PURPOSE
// ============================================================================

function generatePurposeQuestion(state: OnboardingState, userResponse?: string): OnboardingOutput {
  const updated = { ...state };

  if (userResponse) {
    updated.answers = [...state.answers, { question: 'welcome', answer: userResponse }];

    // Map response to partial intent
    const intentFromResponse = mapWelcomeResponse(userResponse, state.dataContext);
    updated.partialIntent = { ...state.partialIntent, ...intentFromResponse };
  }

  // If user said they have a specific goal, ask for it
  if (userResponse === 'goal' || (userResponse && /objetivo|goal|necesito|i need/i.test(userResponse))) {
    return {
      message: buildMessage('intent_question', 'medium',
        '¿Cuál es tu objetivo principal? Cuanto más específico, mejor puedo ayudarte. Por ejemplo: "Detectar retrasos en las rutas migratorias en menos de 6 horas" o "Generar un informe semanal de ventas por región".',
      ),
      nextState: { ...updated, stage: 'specifics', askedQuestions: [...updated.askedQuestions, 'purpose_goal'] },
      complete: false,
    };
  }

  // For quality/insights/automate responses, infer partial intent and ask specifics
  let followUp: string;
  let choices: CiroProactiveMessage['choices'] | undefined;

  if (userResponse === 'quality') {
    updated.partialIntent.primaryGoal = 'Maintain high data quality — clean, complete, consistent';
    followUp = `Entendido — la calidad es prioritaria. ¿Qué tan seguido llegan datos nuevos?`;
    choices = [
      { label: 'Tiempo real', value: 'real-time' },
      { label: 'Cada día', value: 'daily' },
      { label: 'Cada semana', value: 'weekly' },
      { label: 'Puntualmente', value: 'batch' },
    ];
  } else if (userResponse === 'insights') {
    updated.partialIntent.primaryGoal = 'Extract patterns, trends, and actionable insights from data';
    followUp = `Perfecto — vamos a encontrar lo que tus datos esconden. ¿Para quién son estos insights?`;
    choices = [
      { label: 'Para mí', value: 'self' },
      { label: 'Para mi equipo', value: 'team' },
      { label: 'Para dirección', value: 'executive' },
      { label: 'Para un cliente', value: 'client' },
    ];
  } else if (userResponse === 'automate') {
    updated.partialIntent.primaryGoal = 'Automate data monitoring, alerting, and reporting';
    followUp = `Automatización — mi especialidad. ¿Cuándo algo sale mal, cuánto tiempo tienes para reaccionar?`;
    choices = [
      { label: 'Minutos', value: 'immediate' },
      { label: 'Mismo día', value: 'same-day' },
      { label: 'Resumen semanal', value: 'weekly' },
    ];
  } else if (userResponse === 'monitor') {
    updated.partialIntent.primaryGoal = 'Monitor data for anomalies and alert when issues arise';
    followUp = `Vigilancia activa. ¿Qué canal prefieres para recibir alertas?`;
    choices = [
      { label: 'Aquí en el chat', value: 'chat' },
      { label: 'Slack', value: 'slack' },
      { label: 'Email', value: 'email' },
    ];
  } else {
    // Free-form response — extract what we can
    followUp = `Gracias. Para entenderte mejor: ¿cada cuánto llegan datos nuevos a este workspace?`;
    choices = [
      { label: 'Tiempo real', value: 'real-time' },
      { label: 'Diario', value: 'daily' },
      { label: 'Semanal', value: 'weekly' },
      { label: 'Puntual', value: 'batch' },
    ];
  }

  return {
    message: buildMessage('intent_question', 'medium', followUp, choices),
    nextState: { ...updated, stage: 'specifics', askedQuestions: [...updated.askedQuestions, 'purpose'] },
    complete: false,
  };
}

// ============================================================================
// STAGE: SPECIFICS
// ============================================================================

function generateSpecificsQuestion(state: OnboardingState, userResponse?: string): OnboardingOutput {
  const updated = { ...state };

  if (userResponse) {
    updated.answers = [...state.answers, { question: state.askedQuestions.at(-1) || 'specifics', answer: userResponse }];

    // Apply response to intent
    if (isFrequencyAnswer(userResponse)) {
      updated.partialIntent.dataFrequency = normalizeFrequency(userResponse);
    } else if (isUrgencyAnswer(userResponse)) {
      updated.partialIntent.urgencyProfile = normalizeUrgency(userResponse);
    } else if (isChannelAnswer(userResponse)) {
      updated.partialIntent.constraints = [
        ...(updated.partialIntent.constraints || []),
        `Notifications via ${userResponse}`,
      ];
    } else {
      // Free-form — treat as goal refinement
      if (!updated.partialIntent.primaryGoal) {
        updated.partialIntent.primaryGoal = userResponse;
      } else if (userResponse.length > 10) {
        updated.partialIntent.secondaryGoals = [
          ...(updated.partialIntent.secondaryGoals || []),
          userResponse,
        ];
      }
    }
  }

  // Check what we still need
  const missing = identifyMissingIntent(updated.partialIntent);

  if (missing.length === 0 || updated.answers.length >= 4) {
    // We have enough — move to confirmation
    return generateConfirmation({ ...updated, stage: 'confirmation' });
  }

  // Ask the next most important missing piece
  const nextQuestion = missing[0];

  return {
    message: buildMessage('intent_question', 'medium', nextQuestion.question, nextQuestion.choices),
    nextState: {
      ...updated,
      stage: missing.length <= 1 ? 'confirmation' : 'specifics',
      askedQuestions: [...updated.askedQuestions, nextQuestion.id],
    },
    complete: false,
  };
}

// ============================================================================
// STAGE: CONFIRMATION
// ============================================================================

function generateConfirmation(state: OnboardingState, userResponse?: string): OnboardingOutput {
  if (userResponse) {
    state.answers = [...state.answers, { question: 'confirmation', answer: userResponse }];
  }

  // Build the confirmation message
  const intent = state.partialIntent;
  const parts: string[] = [];

  if (intent.primaryGoal) {
    parts.push(`**Tu objetivo:** ${intent.primaryGoal}`);
  }
  if (intent.dataFrequency) {
    parts.push(`**Frecuencia de datos:** ${intent.dataFrequency}`);
  }
  if (intent.urgencyProfile) {
    parts.push(`**Urgencia de alertas:** ${intent.urgencyProfile}`);
  }
  if (intent.constraints?.length) {
    parts.push(`**Restricciones:** ${intent.constraints.join(', ')}`);
  }

  const summary = parts.length > 0
    ? `Esto es lo que entiendo:\n\n${parts.join('\n')}\n\n¿Es correcto? Si hay algo que ajustar, dime.`
    : 'Tengo una idea general de lo que necesitas. Voy a empezar a trabajar y te iré preguntando sobre la marcha.';

  return {
    message: buildMessage('intent_question', 'medium', summary, [
      { label: 'Perfecto, adelante', value: 'confirm' },
      { label: 'Necesito ajustar algo', value: 'adjust' },
    ]),
    nextState: { ...state, stage: 'complete' },
    complete: true,
    finalIntent: buildFinalIntent(state),
  };
}

// ============================================================================
// INTENT ASSEMBLY
// ============================================================================

function buildFinalIntent(state: OnboardingState): CanvasIntent {
  const base = createEmptyIntent();
  const partial = state.partialIntent;

  return {
    ...base,
    primaryGoal: partial.primaryGoal || '',
    secondaryGoals: partial.secondaryGoals || [],
    constraints: partial.constraints || [],
    domainContext: state.dataContext.domainHint || partial.domainContext || '',
    dataFrequency: partial.dataFrequency || '',
    urgencyProfile: partial.urgencyProfile || '',
    inferredWorkflows: inferInitialWorkflows(partial, state.dataContext),
    confidenceLevel: calculateInitialConfidence(partial, state.answers.length),
    openQuestions: generateRemainingQuestions(partial),
    autonomyLevel: 0, // Always start at level 0
  };
}

function calculateInitialConfidence(partial: Partial<CanvasIntent>, answerCount: number): number {
  let score = 0;
  if (partial.primaryGoal) score += 0.35;
  if (partial.dataFrequency) score += 0.15;
  if (partial.urgencyProfile) score += 0.15;
  if (partial.domainContext) score += 0.15;
  score += Math.min(answerCount * 0.05, 0.2);
  return Math.round(Math.min(score, 0.85) * 100) / 100;
}

function inferInitialWorkflows(partial: Partial<CanvasIntent>, ctx: DataContext): string[] {
  const workflows: string[] = [];
  const goal = (partial.primaryGoal || '').toLowerCase();

  if (/quality|calidad|clean|limpi/.test(goal)) {
    workflows.push('Data quality pipeline: audit → fix issues → validate');
  }
  if (/monitor|vigil|alert|aviso/.test(goal)) {
    workflows.push('Monitoring: watch conditions → alert when triggered');
  }
  if (/report|informe|digest|resumen/.test(goal)) {
    workflows.push('Reporting: gather insights → generate report → deliver');
  }
  if (/automat|pipeline|flow|flujo/.test(goal)) {
    workflows.push('Automation: trigger → process → output → notify');
  }
  if (ctx.anomalyCount > 0) {
    workflows.push('Issue resolution: investigate anomalies → fix → prevent');
  }

  return workflows;
}

function generateRemainingQuestions(partial: Partial<CanvasIntent>): string[] {
  const questions: string[] = [];
  if (!partial.primaryGoal) questions.push('What is the main purpose of this workspace?');
  if (!partial.dataFrequency) questions.push('How often does your data change?');
  if (!partial.urgencyProfile) questions.push('How quickly do you need to know about issues?');
  return questions.slice(0, 3);
}

// ============================================================================
// HELPERS
// ============================================================================

interface OnboardingOutput {
  message: CiroProactiveMessage | null;
  nextState: OnboardingState;
  complete: boolean;
  finalIntent?: CanvasIntent;
}

function buildMessage(
  trigger: CiroProactiveMessage['trigger'],
  priority: CiroProactiveMessage['priority'],
  content: string,
  choices?: CiroProactiveMessage['choices'],
): CiroProactiveMessage {
  return {
    id: `msg_${trigger}_${Date.now()}`,
    trigger,
    priority,
    content,
    choices,
    createdAt: new Date().toISOString(),
    seen: false,
    actedOn: false,
  };
}

function inferDomain(types: Array<{ name: string; synthesis: string }>): string {
  const allText = types.map(t => `${t.name} ${t.synthesis}`).join(' ').toLowerCase();

  const domainPatterns: Array<[RegExp, string]> = [
    [/bird|migration|tracking|route|device|gps|species/, 'seguimiento y migración animal'],
    [/order|product|customer|sale|revenue|cart|payment/, 'comercio electrónico'],
    [/patient|diagnosis|treatment|hospital|medical|health/, 'datos médicos'],
    [/student|course|grade|enrollment|school/, 'educación'],
    [/employee|salary|department|hiring|hr/, 'recursos humanos'],
    [/ticket|incident|sla|support|issue/, 'soporte y servicio'],
    [/campaign|lead|conversion|click|impression/, 'marketing digital'],
    [/sensor|iot|temperature|humidity|reading/, 'IoT y sensores'],
    [/transaction|account|balance|transfer|bank/, 'finanzas'],
    [/shipment|delivery|warehouse|inventory|logistics/, 'logística'],
  ];

  for (const [pattern, domain] of domainPatterns) {
    if (pattern.test(allText)) return domain;
  }
  return '';
}

function mapWelcomeResponse(response: string, ctx: DataContext): Partial<CanvasIntent> {
  const partial: Partial<CanvasIntent> = {};
  if (ctx.domainHint) partial.domainContext = ctx.domainHint;
  return partial;
}

function identifyMissingIntent(partial: Partial<CanvasIntent>): Array<{
  id: string; question: string; choices?: CiroProactiveMessage['choices'];
}> {
  const missing = [];

  if (!partial.dataFrequency) {
    missing.push({
      id: 'frequency',
      question: '¿Con qué frecuencia llegan datos nuevos?',
      choices: [
        { label: 'Tiempo real', value: 'real-time' },
        { label: 'Diario', value: 'daily' },
        { label: 'Semanal', value: 'weekly' },
        { label: 'Puntual', value: 'batch' },
      ],
    });
  }

  if (!partial.urgencyProfile && partial.primaryGoal) {
    missing.push({
      id: 'urgency',
      question: 'Cuando hay un problema, ¿cuánto tiempo tienes para reaccionar?',
      choices: [
        { label: 'Minutos', value: 'immediate' },
        { label: 'Mismo día', value: 'same-day' },
        { label: 'Resumen semanal basta', value: 'weekly-digest' },
      ],
    });
  }

  return missing;
}

function isFrequencyAnswer(r: string): boolean {
  return /real-time|daily|weekly|batch|tiempo real|diario|semanal|puntual/i.test(r);
}
function isUrgencyAnswer(r: string): boolean {
  return /immediate|same-day|weekly-digest|minutos|mismo día|semanal/i.test(r);
}
function isChannelAnswer(r: string): boolean {
  return /chat|slack|email/i.test(r);
}
function normalizeFrequency(r: string): string {
  if (/real-time|tiempo real/i.test(r)) return 'real-time';
  if (/daily|diario/i.test(r)) return 'daily';
  if (/weekly|semanal/i.test(r)) return 'weekly';
  return 'batch upload';
}
function normalizeUrgency(r: string): string {
  if (/immediate|minutos/i.test(r)) return 'immediate (minutes)';
  if (/same-day|mismo día/i.test(r)) return 'same day';
  return 'weekly digest';
}