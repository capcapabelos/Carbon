/**
 * Opportunity Evaluator Worker (The Brain 2.4 - Hybrid Edition)
 * Estrategia: "Two-Stage Intelligent Filter"
 * Stage 1: Gemini (quick, cheap pre-filter)
 * Stage 2: Claude Haiku (deep, accurate analysis)
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getOrchestratorQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { GoogleGenerativeAI } from "@google/generative-ai";
import Anthropic from '@anthropic-ai/sdk';

// Gemini setup (Stage 1 - Quick Filter)
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const geminiModel = genAI.getGenerativeModel({ 
  model: "gemini-2.0-flash",
  generationConfig: {
    responseMimeType: "text/plain",
    temperature: 0.1, 
  }
});

// Claude setup (Stage 2 - Deep Analysis)
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

interface OpportunityJobData {
  userId: string;
  sourceTable: string;
  sourceId: string;
  content: string;
}

// Schema de validación manual (más confiable que Zod v4)
interface AnalysisResult {
  category: 'EXECUTION_COMMAND' | 'INFORMATION' | 'NOISE';
  signal_strength: number;
  reason: string;
  suggested_action: string;
  payload: {
    intent: string;
    entities: Record<string, any>;
    urgency: 'low' | 'medium' | 'high';
  };
}

const QUICK_FILTER_PROMPT = `
You are a rapid business event classifier.
Rate this event from 1-10:
- 1-2: Spam/Notifications/Automated messages
- 3-5: Informational but not actionable
- 6-8: Potentially actionable business event
- 9-10: Critical business opportunity

Respond with ONLY a number (1-10), nothing else.
`;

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

CRITICAL: Respond with ONLY valid JSON, no markdown code blocks, no additional text.
`;

const BATCH_THRESHOLD = 7; 
const QUICK_FILTER_THRESHOLD = 3; 

/**
 * Validación manual del schema de análisis
 */
function validateAnalysis(data: any): AnalysisResult | null {
  try {
    // Validar estructura básica
    if (!data || typeof data !== 'object') return null;
    
    // Validar category
    const validCategories = ['EXECUTION_COMMAND', 'INFORMATION', 'NOISE'];
    if (!validCategories.includes(data.category)) {
      workerLogger.warn({ category: data.category }, '⚠️ Categoría inválida');
      return null;
    }

    // Validar signal_strength
    if (typeof data.signal_strength !== 'number' || 
        data.signal_strength < 0 || 
        data.signal_strength > 10) {
      workerLogger.warn({ strength: data.signal_strength }, '⚠️ Signal strength inválido');
      return null;
    }

    // Validar payload
    if (!data.payload || typeof data.payload !== 'object') {
      workerLogger.warn({}, '⚠️ Payload inválido');
      return null;
    }

    const validUrgencies = ['low', 'medium', 'high'];
    if (!validUrgencies.includes(data.payload.urgency)) {
      workerLogger.warn({ urgency: data.payload.urgency }, '⚠️ Urgencia inválida');
      return null;
    }

    // Si pasó todas las validaciones, retornar el objeto tipado
    return {
      category: data.category as AnalysisResult['category'],
      signal_strength: data.signal_strength,
      reason: data.reason || 'No reason provided',
      suggested_action: data.suggested_action || 'No action suggested',
      payload: {
        intent: data.payload.intent || 'UNKNOWN',
        entities: data.payload.entities || {},
        urgency: data.payload.urgency as AnalysisResult['payload']['urgency']
      }
    };
  } catch (error: any) {
    workerLogger.error({ error: error.message }, '❌ Error validando análisis');
    return null;
  }
}

async function evaluateOpportunity(job: Job<OpportunityJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content } = job.data;

  try {
    workerLogger.info({ sourceId, userId }, '🧠 [SENSOR] Analizando entrada...');

    // ============================================
    // STAGE 1: Quick Filter con Gemini (barato)
    // ============================================
    const quickScore = await quickFilterWithGemini(content, sourceTable);
    
    workerLogger.info({ 
      sourceId, 
      userId, 
      quickScore 
    }, `⚡ [QUICK-FILTER] Score inicial: ${quickScore}`);

    if (quickScore < QUICK_FILTER_THRESHOLD) {
      workerLogger.info({ 
        sourceId, 
        quickScore 
      }, '🧹 [QUICK-FILTER] Ruido obvio descartado (no consume Claude).');
      return;
    }

    // ============================================
    // STAGE 2: Deep Analysis con Claude Haiku
    // ============================================
    workerLogger.info({ 
      sourceId, 
      userId 
    }, '🔬 [DEEP-ANALYSIS] Señal prometedora, analizando con Claude...');

    const analysis = await deepAnalysisWithClaude(userId, sourceTable, sourceId, content);

    if (analysis.category === 'NOISE' || analysis.signal_strength < 4) {
      workerLogger.info({ 
        sourceId, 
        category: analysis.category, 
        strength: analysis.signal_strength 
      }, '🧹 [DEEP-ANALYSIS] Descartado tras análisis profundo.');
      return;
    }

    // ============================================
    // Persistencia
    // ============================================
    const { error: persistError } = await supabaseAdmin.from('business_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: analysis.category,
      signal_strength: analysis.signal_strength,
      reason: analysis.reason,
      suggested_action: analysis.suggested_action,
      payload: analysis.payload,
      status: 'pending',
      metadata: {
        quick_score: quickScore,
        filter_stage: 'hybrid',
        model_version: 'gemini-2.0-flash + haiku-4.5'
      }
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') throw persistError;

    workerLogger.info({ 
      sourceId, 
      userId,
      category: analysis.category,
      strength: analysis.signal_strength
    }, '✅ [DEEP-ANALYSIS] Señal persistida');

    // ============================================
    // Conteo de Masa Crítica
    // ============================================
    const { count, error: countError } = await supabaseAdmin
      .from('business_signals')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'pending');

    if (countError) throw countError;

    const pendingCount = count || 0;

    if (pendingCount >= BATCH_THRESHOLD) {
      workerLogger.info({ 
        userId, 
        pendingCount 
      }, `🚀 [SENSOR] MASA CRÍTICA ALCANZADA (${pendingCount}). Despertando Orquestador.`);
      
      const orchestratorQueue = getOrchestratorQueue();
      await orchestratorQueue.add('process-signals', { userId }, { 
        jobId: `orch-${userId}-${Date.now()}` 
      });
    } else {
      workerLogger.info({ 
        userId, 
        pendingCount 
      }, `zzz [SENSOR] Acumulando (${pendingCount}/${BATCH_THRESHOLD})`);
    }

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      sourceId,
      userId
    }, '❌ ERROR Opportunity Worker');
  }
}

async function quickFilterWithGemini(
  content: string, 
  sourceTable: string
): Promise<number> {
  try {
    const result = await geminiModel.generateContent({
      contents: [{
        role: 'user',
        parts: [{ 
          text: `${QUICK_FILTER_PROMPT}

SOURCE: ${sourceTable}
CONTENT: ${content.substring(0, 500)}` 
        }]
      }]
    });
    
    const scoreText = result.response.text().trim();
    const score = parseInt(scoreText);
    
    if (isNaN(score) || score < 1 || score > 10) {
      workerLogger.warn({ scoreText }, '⚠️ Gemini devolvió score inválido, asumiendo 5');
      return 5; 
    }
    
    return score;
  } catch (error: any) {
    workerLogger.error({ 
      error: error.message 
    }, '❌ Error en quick filter, asumiendo score 5');
    return 5;
  }
}

/**
 * Stage 2: Deep analysis con Claude Haiku 4.5
 */
async function deepAnalysisWithClaude(
  userId: string,
  sourceTable: string,
  sourceId: string,
  content: string
): Promise<AnalysisResult> {
  try {
    const { data: profile } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context')
      .eq('user_id', userId)
      .single();

    const context = `CONTEXT:\n${profile?.core_identity || 'General'}\nACTIVE: ${profile?.active_context || 'Standard'}`;

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      temperature: 0.1,
      messages: [{
        role: 'user',
        content: `${BRAIN_SYSTEM_PROMPT}\n\n${context}\n\nSOURCE: ${sourceTable}\nCONTENT:\n${content}`
      }]
    });

    const textContent = message.content.find(block => block.type === 'text');
    let responseText = textContent?.type === 'text' ? textContent.text : '{}';
    
    workerLogger.info({ 
      rawLength: responseText.length,
      sample: responseText.substring(0, 100) 
    }, '🔍 [DEBUG] Respuesta cruda de Claude');

    // Limpiar markdown code blocks
    const cleanJsonString = responseText
      .replace(/```json\n?/g, '')
      .replace(/```\n?/g, '')
      .trim();

    workerLogger.info({ 
      cleanLength: cleanJsonString.length 
    }, '🔍 [DEBUG] String limpio');

    // Parsear JSON
    let jsonObject;
    try {
      jsonObject = JSON.parse(cleanJsonString);
    } catch (parseError: any) {
      workerLogger.error({ 
        error: parseError.message,
        cleanJsonString 
      }, '❌ Error parseando JSON de Claude');
      throw parseError;
    }

    // Validar estructura manualmente
    const validatedAnalysis = validateAnalysis(jsonObject);
    
    if (!validatedAnalysis) {
      throw new Error('Análisis no pasó validación de estructura');
    }
    
    workerLogger.info({ 
      sourceId,
      userId,
      category: validatedAnalysis.category,
      strength: validatedAnalysis.signal_strength
    }, '🔬 [DEEP-ANALYSIS] Claude completó análisis válido');

    return validatedAnalysis;

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      name: error.name,
      sourceId 
    }, '❌ Error en Deep Analysis con Claude');
    
    // Fallback: retornar NOISE
    return {
      category: 'NOISE',
      signal_strength: 0,
      reason: 'Analysis or validation failed',
      suggested_action: 'None',
      payload: {
        intent: 'FAILED_ANALYSIS',
        entities: {},
        urgency: 'low'
      }
    };
  }
}

export function startOpportunityWorker(): Worker {
  return new Worker(QUEUE_NAMES.OPPORTUNITY_EVALUATION, evaluateOpportunity, {
    connection: getRedisConnection(),
    concurrency: 5
  });
}