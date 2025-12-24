/**
 * Opportunity Evaluator Worker (The Brain 2.1)
 * El "Sensor" del sistema: Detecta señales y despierta al Orquestador vía Batching.
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import {
  QUEUE_NAMES,
  getOrchestratorQueue // 🚀 Nueva cola para Batching
} from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

interface OpportunityJobData {
  userId: string;
  sourceTable: string;
  sourceId: string;
  content: string;
}

const BRAIN_SYSTEM_PROMPT = `
Eres el **Analista de Potencial de Orquestación** del negocio.
Tu objetivo es detectar situaciones donde una inteligencia artificial pueda **asumir, asistir o coordinar acciones** dentro del sistema operativo del negocio.

Piensa en términos de **flujos, decisiones y fricciones**, no solo en eventos explícitos.

### FOCO OPERATIVO
Detecta señales que indiquen:
- **Fricción operativa** (procesos manuales, repetitivos o costosos en atención humana)
- **Puntos de decisión** (elecciones implícitas o no formalizadas)
- **Desviaciones** (estados inesperados o inconsistentes)
- **Dependencias o bloqueos** (acciones detenidas por falta de inputs o sincronización)
- **Patrones recurrentes** (situaciones automatizables)
- **Oportunidades de anticipación** (actuar antes de que la urgencia sea explícita)

### CRITERIO DE FUERZA
- **8–10**: Alta probabilidad de intervención inmediata por impacto o bloqueo.
- **4–7**: Señal relevante para contexto u orquestación futura.
- **1–3**: RUIDO (información descriptiva sin implicaciones operativas).

### SALIDA JSON
{
  "category": "ORCHESTRATION_POTENTIAL" | "DECISION_POINT" | "OPERATIONAL_FRICTION" | "NOISE",
  "signal_strength": 1-10,
  "reason": "Por qué esta señal importa para el sistema.",
  "suggested_action": "Acción que una inteligencia podría iniciar o preparar.",
  "payload": {
    "key_trigger": "disparador_semántico",
    "urgency": "low | high | critical",
    "impact_level": 1-5,
    "automation_candidate": true | false,
    "is_contextual_link": true | false
  }
}

REGLA DE ORO:
Si no hay fricción, decisión, dependencia, desviación, patrón u oportunidad de automatización, es RUIDO.
`;

async function evaluateOpportunity(job: Job<OpportunityJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content } = job.data;

  try {
    workerLogger.info({ sourceId, userId }, '🧠 Sensor analyzing potential signal...');

    // 1. Obtener Perfil Vital para contexto
    const { data: businessProfile } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context, operational_rules')
      .eq('user_id', userId)
      .single();

    const businessContext = businessProfile
      ? `CONTEXTO ACTUAL DEL NEGOCIO:\n${businessProfile.core_identity}`
      : 'Sin contexto previo.';

    // 2. Triage con GPT-4o-mini
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: `${BRAIN_SYSTEM_PROMPT}\n\n${businessContext}` },
        { role: "user", content: `FUENTE: ${sourceTable}\nCONTENIDO:\n${content}` }
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
    });

    const analysis = JSON.parse(completion.choices[0].message.content || '{}');

    // Filtro permisivo (> 3)
    if (analysis.category === 'RUIDO' || analysis.signal_strength <= 3) {
      workerLogger.debug({ sourceId }, '🧹 Noise filtered.');
      return;
    }

    // 3. PERSISTENCIA CON MANEJO DE CONFLICTOS
    // 🚀 MEJORA: Evita el error 23505 actualizando la señal si ya existe.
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
        if (persistError.code === '23505') {
            workerLogger.warn({ sourceId }, '⚠️ Signal conflict detected during upsert, skipping.');
            return;
        }
        throw persistError;
    }

    workerLogger.info({ sourceId, cat: analysis.category }, '📡 Signal Persisted');

    // 🚀 4. DISPARO DEL ORQUESTADOR CON BATCHING Y HARD LIMIT
    // En lugar de resetear el delay con cada señal, garantizamos una ejecución fija.
    if (analysis.signal_strength >= 5 || analysis.payload?.is_contextual_link) {
      const orchestratorQueue = getOrchestratorQueue();
      const jobId = `batch-orchestrate-${userId}`;

      // Verificamos si ya hay un plan de orquestación en espera para este usuario
      const existingJob = await orchestratorQueue.getJob(jobId);

      if (!existingJob) {
        // --- ⏱️ CONFIGURACIÓN DE LA VENTANA DE TIEMPO ---
        // 1000ms * 60s * 20m = 1,200,000 ms
        const BATCH_DELAY = 1000; // 1 segundo en lugar de 20 minutos

        await orchestratorQueue.add(
          'process-signals',
          { userId },
          {
            jobId: `batch-orchestrate-${userId}`,
            delay: BATCH_DELAY,
            removeOnComplete: true
          }
        );
        
        workerLogger.info({ userId }, `⏳ Primera señal detectada. Orquestador programado para ejecutarse en 20 min.`);
      } else {
        // Si ya hay un job con este ID, BullMQ lo ignora automáticamente.
        // Esto garantiza que el orquestador se ejecute 20 min después del PRIMER evento importante.
        workerLogger.info({ userId, sourceId }, '📥 Señal acumulada. El cronómetro de 20 min sigue su curso.');
      }
    }

  } catch (error: any) {
    // Protección contra Race Conditions
    if (error.code === '23505') {
        workerLogger.warn({ sourceId }, 'Race condition: signal already exists.');
        return;
    }

    workerLogger.error({ error: error.message, sourceId }, 'Error in Opportunity Sensor Worker');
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