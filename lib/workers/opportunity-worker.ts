/**
 * Opportunity Evaluator Worker (The Brain 2.4 - Volume Trigger Edition)
 * Estrategia: "Silent Accumulator".
 * Solo despierta al Orquestador cuando se alcanza una masa crítica de 5 señales pendientes.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getOrchestratorQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { GoogleGenerativeAI } from "@google/generative-ai";

// Configuración de Gemini 2.0 Flash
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

// Mantenemos el PROMPT basado en Principios (Funcionaba bien)
const BRAIN_SYSTEM_PROMPT = `
ROLE: Senior Data Engineer & Intent Extraction Specialist.
OBJECTIVE: Distill raw unstructured text into High-Fidelity Business Signals.

CORE DIRECTIVES:
1. **SEMANTIC ENTITY CANONICALIZATION**: 
   - Detect and extract business entities. 
   - **CRITICAL**: Strictly correct spelling errors/typos to match standard industry terminology within the payload.

2. **OPERATIONAL RELEVANCE FILTER**:
   - **Transaction vs. Notification**: Distinguish Active State Changes vs Passive Info.
   - **Passive Info** -> Classify as LOW RELEVANCE.
   - **Active Transaction** -> Classify as HIGH RELEVANCE.

3. **INTENT ATOMICITY**:
   - Extract the single most critical verb.

OUTPUT SCHEMA (JSON):
{
  "category": "EXECUTION_COMMAND" | "INFORMATION" | "NOISE",
  "signal_strength": 1-10, 
  "reason": "Brief technical justification.",
  "suggested_action": "Concise imperative action title.",
  "payload": {
    "intent": "Standardized Verb",
    "entities": { "key": "canonical_value" },
    "urgency": "low" | "medium" | "high"
  }
}
`;

// CONFIGURACIÓN DEL TRIGGER
const BATCH_THRESHOLD = 5; // <--- EL NÚMERO MÁGICO

async function evaluateOpportunity(job: Job<OpportunityJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content } = job.data;

  try {
    workerLogger.info({ sourceId, userId }, '🧠 [SENSOR] Iniciando análisis de señal...');

    // 1. Contexto de Negocio
    const { data: businessProfile } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context')
      .eq('user_id', userId)
      .single();

    const context = businessProfile 
      ? `BUSINESS CONTEXT:\n${businessProfile.core_identity}\nACTIVE CONTEXT: ${businessProfile.active_context}` 
      : 'CONTEXT: General Business Operations';

    // 2. Análisis Gemini
    const result = await model.generateContent({
      contents: [{
        role: 'user',
        parts: [{ text: `${BRAIN_SYSTEM_PROMPT}\n\n${context}\n\nSOURCE METADATA: ${sourceTable}\nRAW CONTENT:\n${content}` }]
      }],
    });

    let analysis;
    try {
        analysis = JSON.parse(result.response.text() || '{}');
    } catch (e) {
        workerLogger.error({ sourceId }, '❌ [SENSOR] Error JSON Gemini');
        return;
    }

    // 3. Filtrado de Ruido (Hard Filter)
    if (analysis.category === 'NOISE' || analysis.signal_strength < 4) {
      workerLogger.info({ sourceId }, '🧹 [SENSOR] Descartado (Ruido).');
      return;
    }

    // 4. Persistencia
    const { error: persistError } = await supabaseAdmin.from('business_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: analysis.category,
      signal_strength: analysis.signal_strength,
      reason: analysis.reason,
      suggested_action: analysis.suggested_action,
      payload: analysis.payload,
      created_at: new Date().toISOString(),
      status: 'pending' 
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') throw persistError;

    workerLogger.info({ sourceId }, '💎 [SENSOR] Señal guardada.');

    // 5. LÓGICA DE DISPARO POR VOLUMEN (BATCH TRIGGER)
    // Consultamos cuántas señales PENDIENTES hay en total para este usuario.
    const { count, error: countError } = await supabaseAdmin
      .from('business_signals')
      .select('*', { count: 'exact', head: true }) // head: true es mucho más rápido, solo cuenta
      .eq('user_id', userId)
      .eq('status', 'pending');

    if (countError) throw countError;

    const pendingCount = count || 0;

    if (pendingCount >= BATCH_THRESHOLD) {
      // HEMOS ALCANZADO LA MASA CRÍTICA
      workerLogger.info({ userId, pendingCount }, `🚀 [SENSOR] TRIGGER ACTIVADO (Umbral ${BATCH_THRESHOLD} alcanzado).`);
      
      const orchestratorQueue = getOrchestratorQueue();
      const jobId = `orchestrate-${userId}-${Date.now()}`; // ID único para asegurar ejecución inmediata

      await orchestratorQueue.add(
        'process-signals',
        { userId },
        { 
          jobId: jobId,
          removeOnComplete: true 
          // SIN DELAY: La masa crítica ya existe.
        }
      );
    } else {
      // AÚN NO ES SUFICIENTE
      workerLogger.info(
        { userId, pendingCount, threshold: BATCH_THRESHOLD }, 
        `zzz [SENSOR] Acumulando señales (${pendingCount}/${BATCH_THRESHOLD}).`
      );
    }

  } catch (error: any) {
    workerLogger.error({ error: error.message, sourceId }, '❌ ERROR CRÍTICO Opportunity Worker');
  }
}

export function startOpportunityWorker(): Worker {
  return new Worker(
    QUEUE_NAMES.OPPORTUNITY_EVALUATION,
    evaluateOpportunity,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.OPPORTUNITY_WORKER_CONCURRENCY || '5', 10),
      settings: { backoffStrategy: (attempts) => attempts * 1000 }
    }
  );
}

export default startOpportunityWorker;