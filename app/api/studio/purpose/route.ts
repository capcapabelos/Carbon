// app/api/studio/purpose/route.ts
/**
 * Studio Purpose Engine — Capa 2
 *
 * POST /api/studio/purpose
 *   Body: { digest, baseModel, modelType, provider }
 *   → Calls LLM with the compact digest (~2-4KB)
 *   → Returns structured purpose suggestions as JSON
 *
 * The LLM never sees the raw data. It only sees the statistical digest
 * (column names, types, cardinalities, distributions, Twin metadata).
 * This is both cheap (~$0.01-0.03) and fast (3-8s).
 *
 * RESPONSE FORMAT:
 *   {
 *     purposes: [
 *       {
 *         id: "purpose_1",
 *         title: "Customer Churn Predictor",
 *         description: "Classify customers by churn risk...",
 *         taskType: "classification",
 *         systemPrompt: "You are a customer analytics expert...",
 *         inputTemplate: "Given customer: {name}, transactions: {count}...",
 *         outputFormat: "Respond with JSON: { risk: high|medium|low, ... }",
 *         relevantSources: ["dataset_id_1", "twin_type_customer"],
 *         estimatedExamples: 5000,
 *         confidence: 0.92,
 *         tags: ["churn", "classification", "customer"]
 *       },
 *       ...
 *     ],
 *     globalContext: "Based on your sales and customer data...",
 *     suggestedEpochs: 3,
 *     dataQualityNotes: ["Column 'status' has 15% nulls — consider filtering"]
 *   }
 *
 * COST: ~$0.01-0.03 per call (single LLM request with ~3-5K tokens input)
 * LATENCY: 3-8 seconds
 */

import { NextRequest, NextResponse } from 'next/server';

// ============================================================================
// TYPES
// ============================================================================

interface PurposeSuggestion {
  id: string;
  title: string;
  description: string;
  taskType: 'classification' | 'extraction' | 'generation' | 'question-answering' | 'summarization' | 'regression' | 'anomaly-detection' | 'recommendation';
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
  relevantSources: string[];
  estimatedExamples: number;
  confidence: number;
  tags: string[];
}

interface PurposeResponse {
  purposes: PurposeSuggestion[];
  globalContext: string;
  suggestedEpochs: number;
  dataQualityNotes: string[];
}

// ============================================================================
// LLM PROMPT
// ============================================================================

function buildPurposePrompt(
  digest: string,
  baseModel: string,
  modelType: string,
  provider: string,
): string {
  return `You are a senior ML architect designing fine-tuning strategies for production systems.

A user is preparing to fine-tune ${baseModel} (${provider}, ${modelType}) on their proprietary data. Your role is to analyze their data landscape and architect training purposes that unlock the highest value from what their data can teach a model.

Think about this as a data-to-capability mapping exercise. The data digest reveals what the user's domain looks like — its entities, relationships, distributions, quality signals, and semantic structure. Your job is to identify the latent capabilities that fine-tuning could surface.

Consider: what questions could this data answer that a base model cannot? What domain-specific reasoning patterns exist in the relationships between entities? Where do the data distributions suggest classification boundaries, generation opportunities, or extraction targets? What operational workflows could a fine-tuned model automate given this domain topology?

${digest}

Reason through the data topology, then produce a JSON response with this structure:

{
  "purposes": [
    {
      "id": "unique_identifier",
      "title": "operational name for this capability",
      "description": "what this fine-tuned capability does and the business value it creates",
      "taskType": "the ML task category that best describes this",
      "systemPrompt": "the instruction set that will govern this model in production — written as if briefing a domain expert",
      "inputTemplate": "the structure of what goes into each training example, referencing actual fields and entities from the digest",
      "outputFormat": "what the model produces — the shape and semantics of its output",
      "relevantSources": ["which data sources from the digest feed this purpose"],
      "estimatedExamples": approximate_training_pairs_derivable,
      "confidence": data_quality_and_coverage_score_0_to_1,
      "tags": ["domain", "capability", "task"]
    }
  ],
  "globalContext": "a synthesis of the user's data landscape — what domain this is, what the data reveals about their operations, and what makes this data suitable for fine-tuning",
  "suggestedEpochs": optimal_epoch_count_given_data_volume_and_task_complexity,
  "dataQualityNotes": ["observations about data completeness, distribution skews, or preparation recommendations"]
}

Ground every suggestion in the actual names, types, distributions, and relationships present in the digest. The user's data is the source of truth — your suggestions should feel like they were designed by someone who understands their specific domain.

Respond only with valid JSON.`;
}

// ============================================================================
// LLM CALL — Claude Sonnet (single provider, consistent quality)
// ============================================================================

async function callLLM(prompt: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is required for the Purpose Engine.');
  }

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      temperature: 0.7,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Anthropic API error (${resp.status}): ${err.error?.message || 'Unknown'}`);
  }

  const data = await resp.json();
  const text = data.content?.[0]?.text || '';

  if (!text) {
    throw new Error('Empty response from Anthropic API');
  }

  return text;
}

// ============================================================================
// PARSE LLM RESPONSE
// ============================================================================

function parsePurposeResponse(raw: string): PurposeResponse {
  // Strip markdown fences if present
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  }

  try {
    const parsed = JSON.parse(cleaned);

    // Validate structure
    if (!parsed.purposes || !Array.isArray(parsed.purposes)) {
      throw new Error('Missing purposes array');
    }

    // Ensure IDs exist and are unique
    parsed.purposes = parsed.purposes.map((p: any, i: number) => ({
      id: p.id || `purpose_${i + 1}`,
      title: p.title || `Purpose ${i + 1}`,
      description: p.description || '',
      taskType: p.taskType || 'generation',
      systemPrompt: p.systemPrompt || '',
      inputTemplate: p.inputTemplate || '',
      outputFormat: p.outputFormat || '',
      relevantSources: p.relevantSources || [],
      estimatedExamples: p.estimatedExamples || 0,
      confidence: Math.min(1, Math.max(0, p.confidence || 0.5)),
      tags: p.tags || [],
    }));

    return {
      purposes: parsed.purposes,
      globalContext: parsed.globalContext || '',
      suggestedEpochs: parsed.suggestedEpochs || 3,
      dataQualityNotes: parsed.dataQualityNotes || [],
    };
  } catch (err: any) {
    console.error('[Purpose] Failed to parse LLM response:', err.message);
    console.error('[Purpose] Raw response:', cleaned.substring(0, 500));

    // Return a fallback with a generic purpose
    return {
      purposes: [{
        id: 'purpose_fallback',
        title: 'General Fine-tune',
        description: 'Fine-tune the model on your data to improve domain-specific understanding.',
        taskType: 'generation',
        systemPrompt: 'You are a domain expert assistant trained on the user\'s proprietary data.',
        inputTemplate: 'Given the following data context, answer the user\'s question.',
        outputFormat: 'Provide a detailed, accurate response based on the training data.',
        relevantSources: [],
        estimatedExamples: 100,
        confidence: 0.3,
        tags: ['general', 'domain-adaptation'],
      }],
      globalContext: 'Unable to fully analyze data. Using general-purpose configuration.',
      suggestedEpochs: 3,
      dataQualityNotes: ['Purpose analysis encountered an error. Consider reviewing the suggested configuration manually.'],
    };
  }
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { digest, baseModel, modelType, provider } = body;

  if (!digest || typeof digest !== 'string') {
    return NextResponse.json({ error: 'digest (string) required' }, { status: 400 });
  }

  if (!baseModel || !modelType) {
    return NextResponse.json({ error: 'baseModel and modelType required' }, { status: 400 });
  }

  const startTime = Date.now();

  try {
    // Build prompt
    const prompt = buildPurposePrompt(
      digest,
      baseModel,
      modelType,
      provider || 'unknown',
    );

    // Call LLM
    const rawResponse = await callLLM(prompt);

    // Parse response
    const result = parsePurposeResponse(rawResponse);

    const durationMs = Date.now() - startTime;

    console.log(`[Purpose] Generated ${result.purposes.length} purposes in ${durationMs}ms`);

    return NextResponse.json({
      ...result,
      durationMs,
      generatedAt: new Date().toISOString(),
    });

  } catch (err: any) {
    console.error('[Purpose] POST error:', err);
    return NextResponse.json({
      error: err.message,
      hint: 'Ensure ANTHROPIC_API_KEY is set in your environment variables.',
    }, { status: 500 });
  }
}