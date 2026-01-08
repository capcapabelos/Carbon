/**
 * Opportunity Evaluator Worker (The Brain 2.4 - Strict Volume Edition)
 * Estrategia: "Silent Accumulator".
 * Rol: Destilar texto y persistir señales. Solo dispara si hay >= 5 pendientes.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getOrchestratorQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ 
  model: "gemini-2.0-flash",
  generationConfig: {
    responseMimeType: "application/json",
    temperature: 0.1, 
  }
});

interface OpportunityJobData {
  userId: string;
  sourceTable: string;
  sourceId: string;
  content: string;
}

const BRAIN_SYSTEM_PROMPT = `
ROLE: Senior Data Engineer & Intent Extraction Specialist.
OBJECTIVE: Distill raw unstructured text into High-Fidelity Business Signals.
PRINCIPIOS: Abstrakción total. No uses ejemplos predefinidos.

CORE DIRECTIVES:
1. SEMANTIC ENTITY CANONICALIZATION: Extrae entidades de negocio y corrige terminología técnica según estándares industriales.
2. OPERATIONAL RELEVANCE: Clasifica como HIGH RELEVANCE solo si implica un cambio de estado activo o transacción.
3. PAYLOAD INTEGRITY: Captura todos los metadatos, IDs, y valores numéricos presentes en el texto.

OUTPUT SCHEMA (JSON):
{
  "category": "EXECUTION_COMMAND" | "INFORMATION" | "NOISE",
  "signal_strength": 1-10, 
  "reason": "Technical justification.",
  "suggested_action": "Imperative action title.",
  "payload": {
    "intent": "Standardized Verb",
    "entities": { "key": "value" },
    "urgency": "low" | "medium" | "high"
  }
}
`;

const BATCH_THRESHOLD = 5; 

async function evaluateOpportunity(job: Job<OpportunityJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content } = job.data;

  try {
    workerLogger.info({ sourceId, userId }, '🧠 [SENSOR] Analizando entrada...');

    const { data: profile } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context')
      .eq('user_id', userId)
      .single();

    const context = `CONTEXT:\n${profile?.core_identity || 'General'}\nACTIVE: ${profile?.active_context || 'Standard'}`;

    const result = await model.generateContent({
      contents: [{
        role: 'user',
        parts: [{ text: `${BRAIN_SYSTEM_PROMPT}\n\n${context}\n\nSOURCE: ${sourceTable}\nCONTENT:\n${content}` }]
      }],
    });

    const analysis = JSON.parse(result.response.text() || '{}');

    // Filtro de ruido base
    if (analysis.category === 'NOISE' || analysis.signal_strength < 4) {
      workerLogger.info({ sourceId }, '🧹 [SENSOR] Ruido descartado.');
      return;
    }

    // Persistencia
    const { error: persistError } = await supabaseAdmin.from('business_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: analysis.category,
      signal_strength: analysis.signal_strength,
      reason: analysis.reason,
      suggested_action: analysis.suggested_action,
      payload: analysis.payload,
      status: 'pending' 
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') throw persistError;

    // Conteo de Masa Crítica
    const { count, error: countError } = await supabaseAdmin
      .from('business_signals')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'pending');

    if (countError) throw countError;

    const pendingCount = count || 0;

    if (pendingCount >= BATCH_THRESHOLD) {
      workerLogger.info({ userId, pendingCount }, `🚀 [SENSOR] MASA CRÍTICA ALCANZADA (${pendingCount}). Despertando Orquestador.`);
      const orchestratorQueue = getOrchestratorQueue();
      await orchestratorQueue.add('process-signals', { userId }, { jobId: `orch-${userId}-${Date.now()}` });
    } else {
      workerLogger.info({ userId, pendingCount }, `zzz [SENSOR] Acumulando (${pendingCount}/${BATCH_THRESHOLD})`);
    }

  } catch (error: any) {
    workerLogger.error({ error: error.message }, '❌ ERROR Opportunity Worker');
  }
}

export function startOpportunityWorker(): Worker {
  return new Worker(QUEUE_NAMES.OPPORTUNITY_EVALUATION, evaluateOpportunity, {
    connection: getRedisConnection(),
    concurrency: 5
  });
}