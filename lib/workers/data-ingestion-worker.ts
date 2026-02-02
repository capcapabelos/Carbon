// lib/workers/data-ingestion-worker.ts
/**
 * Data Ingestion Worker (The Sensorium v3.1)
 * 
 * FILOSOFÍA: "Everything is Signal, Nothing is Noise"
 * 
 * Recibe data de CUALQUIER fuente:
 * - Webhooks: Gmail, Slack, Shopify, Outlook, Meta
 * - Polling: Oracle, MySQL, PostgreSQL, Supabase
 * - Manual: Imports, APIs externas
 * 
 * Proceso DINÁMICO según la fuente:
 * 
 * DB SOURCES (oracle_, mysql_, postgresql_, supabase_):
 *   → FAST PATH: No Gemini. El worker de polling ya genera markdown rico.
 *     Se guarda directo con categoría y richness inferidos del metadata.
 *     Ahorro: 0 llamadas LLM, ~50ms vs ~2s.
 * 
 * COMMUNICATION SOURCES (gmail_, slack_, outlook_, etc.):
 *   → FULL PATH: Spam check + Entity extraction con Gemini.
 *     Estos sí necesitan NLP para extraer valor del texto libre.
 * 
 * STRUCTURED SOURCES (shopify_, calendar_, etc.):
 *   → LIGHT PATH: Sin spam check (ya filtrado), entity extraction rápida.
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
  sourceTable: string;
  sourceId: string;
  content: string;
  metadata?: Record<string, any>;
}

type DataCategory = 
  | 'TRANSACTION' | 'COMMUNICATION' | 'RELATIONSHIP' | 'EVENT'
  | 'METRIC' | 'LOCATION' | 'DOCUMENT' | 'SENTIMENT'
  | 'SYSTEM' | 'UNCATEGORIZED';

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
// SOURCE CLASSIFICATION
// ============================================================================

/** DB sources: ya vienen como markdown rico. NO necesitan Gemini. */
const DB_SOURCE_PREFIXES = [
  'oracle_', 'mysql_', 'postgresql_', 'supabase_', 'sqlserver_',
  'mongodb_', 'dynamodb_', 'redis_',
];

/** Structured sources: ya vienen parseados. No spam check, extraction ligera. */
const STRUCTURED_SOURCE_PREFIXES = [
  'shopify_', 'calendar_', 'drive_', 'notion_',
];

/** Communication sources: texto libre. Full pipeline. */
const COMMUNICATION_SOURCE_PREFIXES = [
  'gmail_', 'slack_', 'outlook_', 'discord_', 'meta_', 'facebook_',
];

type SourceType = 'database' | 'structured' | 'communication' | 'unknown';

function classifySource(sourceTable: string): SourceType {
  const lower = sourceTable.toLowerCase();
  if (DB_SOURCE_PREFIXES.some(p => lower.startsWith(p)) || lower.endsWith('_discovery')) return 'database';
  if (STRUCTURED_SOURCE_PREFIXES.some(p => lower.startsWith(p))) return 'structured';
  if (COMMUNICATION_SOURCE_PREFIXES.some(p => lower.startsWith(p))) return 'communication';
  return 'unknown';
}

// ============================================================================
// FAST PATH: DB SOURCES
// ============================================================================

/**
 * Para DB sources, el polling worker ya genera markdown rico con:
 * - Estructura de tablas y columnas
 * - Estadísticas (min/max/avg/sum)
 * - Top values por columna
 * - Sample rows y recent rows
 * 
 * Pasar esto por Gemini es: costoso, lento, y pierde información.
 * Lo guardamos directo con metadata inteligente inferida.
 */
function extractFromDatabaseSource(
  content: string,
  sourceTable: string,
  metadata?: Record<string, any>
): ExtractedData {
  const lower = sourceTable.toLowerCase();

  // Inferir categoría del tipo de documento
  let category: DataCategory = 'METRIC';
  if (lower.includes('schema') || lower.includes('discovery')) category = 'DOCUMENT';
  else if (lower.includes('profile')) category = 'METRIC';

  // Extraer entidades básicas del contenido sin LLM
  const entities: ExtractedData['entities'] = {
    people: [],
    organizations: [],
    amounts: [],
    dates: [],
    locations: [],
    products: [],
    references: [],
  };

  // Extraer nombres de tablas mencionadas
  const tableMatches = content.match(/### (\w+)/g);
  if (tableMatches) {
    entities.references = tableMatches.map(m => m.replace('### ', ''));
  }

  // Extraer montos si hay columnas numéricas con sum/total
  const amountMatches = content.match(/sum=([0-9,.]+)/gi);
  if (amountMatches) {
    entities.amounts = amountMatches.slice(0, 10).map(m => ({
      value: parseFloat(m.replace('sum=', '').replace(/,/g, '')),
      currency: 'USD', // default, se podría mejorar
    })).filter(a => !isNaN(a.value));
  }

  // Extraer fechas mencionadas
  const dateMatches = content.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) {
    entities.dates = [...new Set(dateMatches)].slice(0, 10);
  }

  // Generar summary basado en metadata
  const tableName = metadata?.table_name || sourceTable;
  const totalRows = metadata?.total_rows || 'unknown';
  const jobType = metadata?.job_type || 'sync';
  
  let summary: string;
  if (jobType === 'schema_overview') {
    const tablesCount = metadata?.tables_count || '?';
    summary = `Database schema with ${tablesCount} tables discovered`;
  } else if (jobType === 'table_profile' || jobType === 'incremental_profile') {
    const recentRows = metadata?.recent_rows_ingested || '?';
    summary = `Profile of ${tableName}: ${totalRows} total rows, ${recentRows} recent rows ingested with statistics`;
  } else {
    summary = `Database data from ${tableName} (${totalRows} rows)`;
  }

  // Richness basada en cuánta info tiene el contenido
  const contentLength = content.length;
  const hasStats = content.includes('**Total Rows:**');
  const hasSample = content.includes('## Sample Data');
  const hasRecent = content.includes('## Most Recent');
  const hasRelationships = content.includes('## Detected Relationships');

  let richness = 5; // Base alta — DB data siempre es valiosa
  if (hasStats) richness += 1;
  if (hasSample) richness += 1;
  if (hasRecent) richness += 1;
  if (hasRelationships) richness += 1;
  if (contentLength > 2000) richness += 1;

  return {
    category,
    entities,
    summary,
    raw_intent: `Database ${jobType} for ${tableName}`,
    confidence: 0.95, // Alta confianza porque es data estructurada
  };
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

async function checkForSpam(content: string, sourceTable: string): Promise<SpamCheckResult> {
  try {
    // Fast-path: patrones obvios sin LLM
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

    if (/^\d{4,8}$/.test(content.trim())) {
      return { isSpam: true, spamType: 'otp', confidence: 0.9 };
    }

    // Gemini para casos ambiguos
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
  if (highValueCategories.includes(extracted.category)) score += 3;

  return Math.min(10, Math.max(1, Math.round(score)));
}

// ============================================================================
// MAIN WORKER PROCESSOR
// ============================================================================

const BATCH_THRESHOLD = 20;

async function ingestData(job: Job<IngestJobData>): Promise<void> {
  const { userId, sourceTable, sourceId, content, metadata } = job.data;
  const sourceType = classifySource(sourceTable);

  try {
    workerLogger.info({ sourceId, userId, sourceTable, sourceType }, '📥 [INGEST] Processing...');

    let extracted: ExtractedData;
    let richness: number;

    // =========================================================================
    // ROUTING POR TIPO DE FUENTE
    // =========================================================================

    if (sourceType === 'database') {
      // =====================================================================
      // 🚀 FAST PATH: DB Sources
      // No spam check (DB data nunca es spam)
      // No Gemini (el polling worker ya genera markdown rico)
      // Ahorro: ~2s y $0.001 por documento
      // =====================================================================
      extracted = extractFromDatabaseSource(content, sourceTable, metadata);
      richness = Math.min(10, Math.max(1, Math.round(
        5 + // base alta
        (content.length > 5000 ? 2 : content.length > 1000 ? 1 : 0) +
        (content.includes('## Statistics') ? 1 : 0) +
        (content.includes('## Most Recent') ? 1 : 0) +
        (content.includes('## Detected Relationships') ? 1 : 0)
      )));

      workerLogger.info({
        sourceId, sourceType: 'database',
        category: extracted.category,
        richness,
        contentLength: content.length,
      }, '🚀 [FAST PATH] DB source — skipped Gemini');

    } else if (sourceType === 'structured') {
      // =====================================================================
      // ⚡ LIGHT PATH: Structured Sources (Shopify, Calendar, etc.)
      // No spam check (ya filtrado por webhook)
      // Sí entity extraction (puede haber nombres, montos, etc.)
      // =====================================================================
      extracted = await extractEntities(content, sourceTable, metadata);
      richness = calculateDataRichness(extracted);

      workerLogger.info({
        sourceId, sourceType: 'structured',
        category: extracted.category, richness,
      }, '⚡ [LIGHT PATH] Structured source — entity extraction only');

    } else {
      // =====================================================================
      // 🔍 FULL PATH: Communication & Unknown Sources
      // Spam check + Entity extraction
      // =====================================================================
      const spamCheck = await checkForSpam(content, sourceTable);

      if (spamCheck.isSpam) {
        workerLogger.info({
          sourceId, spamType: spamCheck.spamType, confidence: spamCheck.confidence,
        }, '🚫 [SPAM] Discarded');
        return;
      }

      extracted = await extractEntities(content, sourceTable, metadata);
      richness = calculateDataRichness(extracted);

      workerLogger.info({
        sourceId, sourceType,
        category: extracted.category, richness,
        entitiesFound: Object.values(extracted.entities).flat().length,
      }, '🔍 [FULL PATH] Full extraction complete');
    }

    // =========================================================================
    // PERSIST (SIEMPRE — todo se guarda con raw_content intacto)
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
      raw_content: content,  // ← EL MARKDOWN RICO SE GUARDA INTACTO
      status: 'indexed',
      metadata: {
        ...metadata,
        ingestion_source_type: sourceType,
        ingested_at: new Date().toISOString(),
        ...(sourceType !== 'database' ? { model_version: 'gemini-2.0-flash' } : {}),
      }
    }, { onConflict: 'user_id, source_table, source_id' });

    if (persistError && persistError.code !== '23505') throw persistError;

    workerLogger.info({
      sourceId, userId, category: extracted.category, richness, sourceType,
    }, '✅ [INGEST] Indexed to data_signals');

    // =========================================================================
    // NOTIFY ORCHESTRATOR (batch threshold)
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
      workerLogger.info({ userId, recentCount }, `🧠 [INGEST] Batch ready (${recentCount} signals). Notifying Orchestrator.`);
      
      const orchestratorQueue = getOrchestratorQueue();
      await orchestratorQueue.add('analyze-patterns', { 
        userId, signalCount: recentCount, triggerType: 'batch_threshold',
      }, { 
        jobId: `patterns-${userId}-${Date.now()}` 
      });
    }

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message, stack: error.stack, sourceId, userId,
    }, '❌ ERROR Data Ingestion Worker');
    
    // Fallback: guardar raw data incluso si falla el procesamiento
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