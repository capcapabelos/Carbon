// lib/workers/data-ingestion-worker.ts
/**
 * Data Ingestion Worker (The Sensorium v3.0)
 * 
 * FILOSOFÍA: "Everything is Signal, Nothing is Noise"
 * 
 * Este worker es el CEREBRO CENTRAL del sistema Palantir.
 * REEMPLAZA tanto al Persistence Worker como al Opportunity Worker.
 * 
 * Recibe data de CUALQUIER fuente:
 * - Webhooks: Gmail, Slack, Shopify, Outlook, Meta
 * - Polling: Oracle, MySQL, PostgreSQL, Supabase
 * - Manual: Imports, APIs externas
 * 
 * Proceso:
 * 1. Spam check (único filtro - solo basura técnica)
 * 2. Entity extraction (Gemini Flash - barato y rápido)
 * 3. Persist to data_signals (incluye raw_content para re-procesar)
 * 4. Notify orchestrator cuando hay batch suficiente
 * 
 * ÚNICO FILTRO: Spam técnico obvio (bounces, OTPs, system noise)
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getOrchestratorQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { GoogleGenerativeAI } from "@google/generative-ai";

// ============================================================================
// GEMINI SETUP
// ============================================================================

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const geminiModel = genAI.getGenerativeModel({ 
  model: "gemini-2.0-flash",
  generationConfig: {
    responseMimeType: "application/json",
    temperature: 0.1, 
  }
});

// ============================================================================
// TYPES
// ============================================================================

interface IngestJobData {
  userId: string;
  sourceTable: string;   // 'gmail_messages', 'oracle_orders', 'slack_messages', etc.
  sourceId: string;      // Unique ID within that source
  content: string;       // Markdown content for LLM processing
  metadata?: Record<string, any>;
}

type DataCategory = 
  | 'TRANSACTION'      // Compras, ventas, pagos, transferencias
  | 'COMMUNICATION'    // Mensajes, emails, llamadas
  | 'RELATIONSHIP'     // Menciones de personas, empresas, contactos
  | 'EVENT'            // Reuniones, deadlines, fechas importantes
  | 'METRIC'           // Números, KPIs, estadísticas
  | 'LOCATION'         // Lugares, direcciones, geografía
  | 'DOCUMENT'         // Referencias a archivos, contratos, docs
  | 'SENTIMENT'        // Feedback, opiniones, estados de ánimo
  | 'SYSTEM'           // Alertas técnicas, logs, estados
  | 'UNCATEGORIZED';   // Todo lo demás - TAMBIÉN SE GUARDA

interface ExtractedData {
  category: DataCategory;
  entities: {
    people?: string[];
    organizations?: string[];
    amounts?: { value: number; currency: string }[];
    dates?: string[];
    locations?: string[];
    products?: string[];
    references?: string[];
  };
  summary: string;
  raw_intent?: string;
  confidence: number;
}

interface SpamCheckResult {
  isSpam: boolean;
  spamType?: 'otp' | 'bounce' | 'automated' | 'marketing_bulk' | 'system_noise';
  confidence: number;
}

// ============================================================================
// PROMPTS
// ============================================================================

const SPAM_DETECTION_PROMPT = `
You are a spam detector. Identify ONLY technical spam that has ZERO informational value:

SPAM (reject):
- OTP/verification codes (6-digit codes, "your code is...")
- Email bounces/delivery failures
- Automated "do not reply" system messages
- Mass marketing with no personalization
- Generic newsletter subscriptions
- System health checks/pings

NOT SPAM (accept - even if seems trivial):
- Personal messages (even casual greetings)
- Business communications (even brief ones)
- Receipts/confirmations (contain transaction data)
- Calendar invites (contain scheduling data)
- Social media notifications (contain relationship data)
- Database records (contain business data)
- Any message mentioning names, amounts, dates, or places

Respond with JSON:
{
  "isSpam": boolean,
  "spamType": "otp" | "bounce" | "automated" | "marketing_bulk" | "system_noise" | null,
  "confidence": 0.0-1.0
}
`;

const ENTITY_EXTRACTION_PROMPT = `
You are a data extraction engine. Extract ALL potentially useful information from this text.
Your goal is to build a rich knowledge graph - extract everything, even if it seems minor.

CATEGORIES:
- TRANSACTION: Any exchange of value (money, goods, services)
- COMMUNICATION: Messages, calls, conversations
- RELATIONSHIP: Mentions of people, companies, contacts
- EVENT: Meetings, deadlines, appointments, dates
- METRIC: Numbers, statistics, KPIs, quantities
- LOCATION: Places, addresses, regions
- DOCUMENT: References to files, contracts, documents
- SENTIMENT: Opinions, feedback, emotional content
- SYSTEM: Technical alerts, status updates
- UNCATEGORIZED: Anything else (STILL EXTRACT IT)

Extract entities generously - it's better to over-extract than miss something.

Respond with JSON:
{
  "category": "CATEGORY_NAME",
  "entities": {
    "people": ["name1", "name2"],
    "organizations": ["company1"],
    "amounts": [{"value": 100, "currency": "USD"}],
    "dates": ["2024-01-15", "next Monday"],
    "locations": ["Madrid", "Calle Gran Vía 42"],
    "products": ["iPhone 15", "Plan Premium"],
    "references": ["ORD-12345", "INV-2024-001"]
  },
  "summary": "One-line summary of what this data represents",
  "raw_intent": "What the sender seems to want/communicate",
  "confidence": 0.85
}

Be generous with extraction. Empty arrays are fine, but try to find something in each relevant field.
`;

// ============================================================================
// CORE FUNCTIONS
// ============================================================================

/**
 * Spam check - ÚNICO FILTRO del sistema
 * Solo rechaza basura técnica obvia
 */
async function checkForSpam(content: string, sourceTable: string): Promise<SpamCheckResult> {
  try {
    // Fast-path: Database records are NEVER spam
    if (sourceTable.startsWith('oracle_') || 
        sourceTable.startsWith('mysql_') || 
        sourceTable.startsWith('postgresql_') ||
        sourceTable.startsWith('supabase_') ||
        sourceTable.endsWith('_discovery')) {
      return { isSpam: false, confidence: 1.0 };
    }

    // Fast-path: patrones obvios de spam sin usar LLM
    const obviousSpamPatterns = [
      /^your (?:otp|code|verification) (?:is|code)[:\s]*\d{4,8}/i,
      /delivery (?:failed|failure|status notification)/i,
      /this is an? (?:auto-?generated|automated) (?:message|email)/i,
      /do[ -]?not[ -]?reply/i,
      /unsubscribe from this list/i,
    ];

    for (const pattern of obviousSpamPatterns) {
      if (pattern.test(content)) {
        return { isSpam: true, spamType: 'automated', confidence: 0.95 };
      }
    }

    // Para mensajes muy cortos que parecen códigos OTP
    if (/^\d{4,8}$/.test(content.trim())) {
      return { isSpam: true, spamType: 'otp', confidence: 0.9 };
    }

    // Si no es spam obvio, usar Gemini para casos ambiguos
    const result = await geminiModel.generateContent({
      contents: [{
        role: 'user',
        parts: [{ 
          text: `${SPAM_DETECTION_PROMPT}\n\nSOURCE: ${sourceTable}\nCONTENT: ${content.substring(0, 300)}` 
        }]
      }]
    });

    const responseText = result.response.text().trim();
    const parsed = JSON.parse(responseText);

    return {
      isSpam: parsed.isSpam === true && parsed.confidence > 0.8,
      spamType: parsed.spamType || undefined,
      confidence: parsed.confidence || 0.5
    };

  } catch (error: any) {
    workerLogger.warn({ error: error.message }, '⚠️ Spam check failed, assuming NOT spam');
    return { isSpam: false, confidence: 0 };
  }
}

/**
 * Extracción de entidades - el corazón del sistema
 */
async function extractEntities(
  content: string, 
  sourceTable: string,
  metadata?: Record<string, any>
): Promise<ExtractedData> {
  try {
    const result = await geminiModel.generateContent({
      contents: [{
        role: 'user',
        parts: [{ 
          text: `${ENTITY_EXTRACTION_PROMPT}\n\nSOURCE: ${sourceTable}\nMETADATA: ${JSON.stringify(metadata || {})}\nCONTENT:\n${content}` 
        }]
      }]
    });

    const responseText = result.response.text().trim();
    const parsed = JSON.parse(responseText);

    const validCategories: DataCategory[] = [
      'TRANSACTION', 'COMMUNICATION', 'RELATIONSHIP', 'EVENT', 
      'METRIC', 'LOCATION', 'DOCUMENT', 'SENTIMENT', 'SYSTEM', 'UNCATEGORIZED'
    ];

    return {
      category: validCategories.includes(parsed.category) ? parsed.category : 'UNCATEGORIZED',
      entities: {
        people: Array.isArray(parsed.entities?.people) ? parsed.entities.people : [],
        organizations: Array.isArray(parsed.entities?.organizations) ? parsed.entities.organizations : [],
        amounts: Array.isArray(parsed.entities?.amounts) ? parsed.entities.amounts : [],
        dates: Array.isArray(parsed.entities?.dates) ? parsed.entities.dates : [],
        locations: Array.isArray(parsed.entities?.locations) ? parsed.entities.locations : [],
        products: Array.isArray(parsed.entities?.products) ? parsed.entities.products : [],
        references: Array.isArray(parsed.entities?.references) ? parsed.entities.references : [],
      },
      summary: parsed.summary || 'No summary extracted',
      raw_intent: parsed.raw_intent,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5
    };

  } catch (error: any) {
    workerLogger.error({ error: error.message }, '❌ Entity extraction failed');
    
    return {
      category: 'UNCATEGORIZED',
      entities: {},
      summary: content.substring(0, 100),
      confidence: 0
    };
  }
}

/**
 * Calcular "riqueza" del dato para priorización
 */
function calculateDataRichness(extracted: ExtractedData): number {
  let score = 0;
  
  const entities = extracted.entities;
  score += (entities.people?.length || 0) * 2;
  score += (entities.organizations?.length || 0) * 2;
  score += (entities.amounts?.length || 0) * 3;
  score += (entities.dates?.length || 0) * 1;
  score += (entities.locations?.length || 0) * 1;
  score += (entities.products?.length || 0) * 1;
  score += (entities.references?.length || 0) * 2;

  const highValueCategories: DataCategory[] = ['TRANSACTION', 'RELATIONSHIP', 'EVENT'];
  if (highValueCategories.includes(extracted.category)) {
    score += 3;
  }

  return Math.min(10, Math.max(1, Math.round(score)));
}

// ============================================================================
// MAIN WORKER PROCESSOR
// ============================================================================

const BATCH_THRESHOLD = 20;

async function ingestData(job: Job<IngestJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content, metadata } = job.data;

  try {
    workerLogger.info({ sourceId, userId, sourceTable }, '📥 [INGEST] Processing...');

    // =========================================================================
    // STAGE 1: Spam Check (único filtro)
    // =========================================================================
    const spamCheck = await checkForSpam(content, sourceTable);

    if (spamCheck.isSpam) {
      workerLogger.info({ 
        sourceId, 
        spamType: spamCheck.spamType,
        confidence: spamCheck.confidence
      }, '🚫 [SPAM] Discarded');
      return;
    }

    // =========================================================================
    // STAGE 2: Entity Extraction (siempre)
    // =========================================================================
    const extracted = await extractEntities(content, sourceTable, metadata);
    const richness = calculateDataRichness(extracted);

    workerLogger.info({ 
      sourceId,
      category: extracted.category,
      richness,
      entitiesFound: Object.values(extracted.entities).flat().length
    }, '🔍 [EXTRACT] Entities extracted');

    // =========================================================================
    // STAGE 3: Persistencia (SIEMPRE - todo se guarda)
    // =========================================================================
    const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: extracted.category,
      richness_score: richness,
      summary: extracted.summary,
      raw_intent: extracted.raw_intent,
      entities: extracted.entities,
      extraction_confidence: extracted.confidence,
      raw_content: content,
      status: 'indexed',
      metadata: {
        ...metadata,
        ingested_at: new Date().toISOString(),
        model_version: 'gemini-2.0-flash'
      }
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') {
      throw persistError;
    }

    workerLogger.info({ 
      sourceId, 
      userId,
      category: extracted.category,
      richness
    }, '✅ [INGEST] Indexed to data_signals');

    // =========================================================================
    // STAGE 4: Notificar al Orchestrator (batch threshold)
    // =========================================================================
    const { count, error: countError } = await supabaseAdmin
      .from('data_signals')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'indexed')
      .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    if (countError) throw countError;

    const recentCount = count || 0;

    if (recentCount >= BATCH_THRESHOLD) {
      workerLogger.info({ 
        userId, 
        recentCount 
      }, `🧠 [INGEST] Batch ready (${recentCount} signals). Notifying Orchestrator.`);
      
      const orchestratorQueue = getOrchestratorQueue();
      await orchestratorQueue.add('analyze-patterns', { 
        userId,
        signalCount: recentCount,
        triggerType: 'batch_threshold'
      }, { 
        jobId: `patterns-${userId}-${Date.now()}` 
      });
    }

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      sourceId,
      userId
    }, '❌ ERROR Data Ingestion Worker');
    
    // Incluso en error, intentar guardar el raw data
    try {
      await supabaseAdmin.from('data_signals').upsert({
        user_id: userId,
        source_table: sourceTable,
        source_id: sourceId,
        category: 'UNCATEGORIZED',
        richness_score: 1,
        summary: 'Extraction failed - raw data preserved',
        raw_content: content,
        status: 'extraction_failed',
        metadata: { error: error.message }
      }, { onConflict: 'user_id, source_table, source_id' });
    } catch (e) {
      // Ya hicimos lo que pudimos
    }
  }
}

// ============================================================================
// EXPORT
// ============================================================================

export function startDataIngestionWorker(): Worker {
  return new Worker(QUEUE_NAMES.DATA_INGESTION, ingestData, {
    connection: getRedisConnection(),
    concurrency: 10,
  });
}