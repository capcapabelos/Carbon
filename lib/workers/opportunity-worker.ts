/**
 * Opportunity Evaluator Worker (The Brain 2.1)
 * El "Sensor" del sistema: Detecta señales y despierta al Orquestador vía Batching.
 * Migrado a: Gemini 2.0 Flash SDK (2025) con Logs de Auditoría.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import {
  QUEUE_NAMES,
  getOrchestratorQueue
} from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { GoogleGenerativeAI } from "@google/generative-ai";

// Configuración de Gemini 2.0 Flash
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ 
  model: "gemini-2.0-flash",
  generationConfig: {
    responseMimeType: "application/json",
    temperature: 0.2,
  }
});

interface OpportunityJobData {
  userId: string;
  sourceTable: string;
  sourceId: string;
  content: string;
}

const BRAIN_SYSTEM_PROMPT = `
ROLE: Technical Intent Parser & Executor Bridge.
TASK: Transform input into an actionable EXECUTION PAYLOAD with high traceability.

LANGUAGE_RULE:
- MIRROR_LANGUAGE: You must detect the language of the input data and generate the final output strictly in that same language.

LOGIC_PIPELINE:
1. ENTITY_DETECTION: Identify key values (names, platforms, specifications).
2. TRACEABILITY_ANALYSIS: Develop a detailed technical justification based on the extracted data and the requested logical flow.
3. NATURAL_COMMAND_SYNTHESIS: Write a suggested action in imperative natural language, avoiding code syntax or curly braces.

OUTPUT SCHEMA (JSON):
{
  "category": "EXECUTION_COMMAND",
  "signal_strength": 1-10,
  "reason": "Exhaustive analysis of detected parameters and technical workflow",
  "suggested_action": "Direct instruction in natural language for the operator",
  "payload": {
    "intent": "PRIMARY_VERB",
    "technical_params": { "key": "value" },
    "urgency": "low|high"
  }
}
`;

async function evaluateOpportunity(job: Job<OpportunityJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content } = job.data;

  try {
    workerLogger.info({ sourceId, userId }, '🧠 [DEBUG] Sensor iniciando análisis con Gemini 2.0 Flash...');

    // 1. Obtener Perfil Vital para contexto
    const { data: businessProfile, error: profileError } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context, operational_rules')
      .eq('user_id', userId)
      .single();

    if (profileError) {
      workerLogger.warn({ userId, profileError }, '⚠️ [DEBUG] No se encontró perfil de negocio o hubo un error.');
    }

    const businessContext = businessProfile
      ? `CONTEXTO ACTUAL DEL NEGOCIO:\n${businessProfile.core_identity}`
      : 'Sin contexto previo.';

    // 2. Triage con Gemini 2.0 Flash
    workerLogger.info({ sourceId }, '📡 [DEBUG] Enviando prompt a Gemini...');
    
    const result = await model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            { text: `${BRAIN_SYSTEM_PROMPT}\n\n${businessContext}\n\nFUENTE: ${sourceTable}\nCONTENIDO:\n${content}` }
          ],
        },
      ],
    });

    const responseText = result.response.text();
    
    // LOG CRÍTICO: Ver qué respondió la IA exactamente
    workerLogger.info({ sourceId, responseText }, '🤖 [DEBUG] Respuesta RAW de Gemini recibida');

    let analysis;
    try {
        analysis = JSON.parse(responseText || '{}');
    } catch (parseError) {
        workerLogger.error({ sourceId, responseText }, '❌ [DEBUG] Error parseando JSON de Gemini');
        return;
    }

    // Filtro permisivo (> 3)
    if (analysis.category === 'RUIDO' || analysis.signal_strength <= 3) {
      workerLogger.info({ 
        sourceId, 
        cat: analysis.category, 
        strength: analysis.signal_strength 
      }, '🧹 [DEBUG] Señal filtrada por ser RUIDO o baja intensidad.');
      return;
    }

    // 3. PERSISTENCIA EN business_signals
    workerLogger.info({ sourceId }, '💾 [DEBUG] Intentando persistir señal en Supabase...');
    
    const { error: persistError } = await supabaseAdmin.from('business_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: analysis.category,
      signal_strength: analysis.signal_strength,
      reason: analysis.reason,
      suggested_action: analysis.suggested_action,
      payload: analysis.payload,
      created_at: new Date().toISOString()
    }, {
      onConflict: 'user_id, source_table, source_id'
    });

    if (persistError) {
        workerLogger.error({ sourceId, persistError }, '❌ [DEBUG] Error de base de datos al guardar señal');
        if (persistError.code === '23505') {
            workerLogger.warn({ sourceId }, '⚠️ Conflicto 23505 detectado, saltando.');
            return;
        }
        throw persistError;
    }

    workerLogger.info({ sourceId, cat: analysis.category }, '📡 ✅ Signal Persisted Successfully');

    // 4. DISPARO DEL ORQUESTADOR
    if (analysis.signal_strength >= 5 || analysis.payload?.is_contextual_link) {
      const orchestratorQueue = getOrchestratorQueue();
      const jobId = `batch-orchestrate-${userId}`;

      const existingJob = await orchestratorQueue.getJob(jobId);

      if (!existingJob) {
        const BATCH_DELAY = 1000; 

        await orchestratorQueue.add(
          'process-signals',
          { userId },
          {
            jobId: `batch-orchestrate-${userId}`,
            delay: BATCH_DELAY,
            removeOnComplete: true
          }
        );
        
        workerLogger.info({ userId }, `⏳ Orquestador programado (Batching iniciado).`);
      } else {
        workerLogger.info({ userId, sourceId }, '📥 Señal acumulada en el batch existente.');
      }
    }

  } catch (error: any) {
    if (error.code === '23505') {
        workerLogger.warn({ sourceId }, 'Race condition: signal already exists.');
        return;
    }

    workerLogger.error({ error: error.message, stack: error.stack, sourceId }, '❌ ERROR CRÍTICO en Opportunity Sensor Worker');
    throw error;
  }
}

/**
 * Worker Setup
 */
export function startOpportunityWorker(): Worker {
  return new Worker(
    QUEUE_NAMES.OPPORTUNITY_EVALUATION,
    evaluateOpportunity,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.OPPORTUNITY_WORKER_CONCURRENCY || '10', 10),
      settings: {
        backoffStrategy: (attempts: number) => attempts * 1000,
      }
    }
  );
}

export default startOpportunityWorker;