// app/api/canvas-workflows/ciro/knowledge/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro Knowledge Chat — SSE Streaming Endpoint v1.0
// ═══════════════════════════════════════════════════════════════════
//
// THE ADVANTAGE: We don't need embeddings or vector search.
// Our context is already structured in Neo4j as a rich graph with
// synthesis narratives, schema analyses, population breakdowns,
// relationship topologies, and community structures.
//
// This route packages that structured context into a system prompt
// and streams Claude's response token-by-token via SSE.
//
// FLOW:
//   1. Auth (Clerk)
//   2. Read active snippet metadata from project_files (Supabase)
//   3. Read parent folder metadata for category context
//   4. Build global twin intelligence (8 Cypher queries, 0 AI)
//   5. Construct system prompt: Ciro persona + snippet + twin context
//   6. Stream response via Anthropic SDK → ReadableStream SSE
//
// COST PER QUESTION:
//   Context: ~2-4K tokens (snippet + twin vitals + entity data)
//   Response: ~500-1500 tokens
//   Model: claude-sonnet-4-20250514 (fast, cheap)
//   ~$0.01-0.03 per question
//
// CONTEXT BUDGET:
//   - Snippet metadata:  ~500-1500 tokens (content sections, description)
//   - Parent folder:     ~100-200 tokens  (category, purpose)
//   - Twin intelligence: ~1000-2500 tokens (renderForAI compact XML)
//   - Conversation:      ~500-2000 tokens (last 5 exchanges)
//   - System prompt:     ~400 tokens
//   Total: ~2500-6000 tokens input
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import Anthropic from '@anthropic-ai/sdk';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// ============================================================================
// CONFIG
// ============================================================================

const MODEL = 'claude-sonnet-4-20250514';
const MAX_TOKENS = 2048;
const MAX_HISTORY_TURNS = 5;
const MAX_SNIPPET_CONTENT_CHARS = 8000;
const MAX_INTEL_CHARS = 6000;

// ============================================================================
// TYPES
// ============================================================================

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface RequestBody {
  question: string;
  snippetId: string;
  projectId: string;
  history?: ChatMessage[];
  /** Optional: pre-loaded snippet metadata (saves a DB call if frontend sends it) */
  snippetMeta?: Record<string, any>;
}

// ============================================================================
// POST — SSE Streaming Chat
// ============================================================================

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { question, snippetId, projectId, history = [] } = body;

  if (!question?.trim()) {
    return new Response(JSON.stringify({ error: 'question is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!snippetId || !projectId) {
    return new Response(JSON.stringify({ error: 'snippetId and projectId are required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // ── Step 1: Read snippet + parent from Supabase ──
    const { snippet, parentFolder } = await loadSnippetContext(userId, snippetId, projectId);

    if (!snippet) {
      return new Response(JSON.stringify({ error: 'Snippet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // ── Step 2: Build twin intelligence ──
    const intelContext = await buildIntelContext(userId);

    // ── Step 3: Construct system prompt ──
    const systemPrompt = buildSystemPrompt(snippet, parentFolder, intelContext);

    // ── Step 4: Build conversation messages ──
    const messages = buildMessages(history, question);

    // ── Step 5: Stream via Anthropic SDK ──
    const anthropic = new Anthropic();

    const stream = anthropic.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages,
    });

    logger.info({
      userId,
      snippetId,
      snippetName: snippet.name,
      category: snippet.metadata?.category,
      historyTurns: history.length,
      questionLen: question.length,
    }, '💬 [CiroChat] Streaming response');

    // ── Step 6: Convert Anthropic stream → SSE ReadableStream ──
    const encoder = new TextEncoder();

    const readable = new ReadableStream({
      async start(controller) {
        try {
          // Stream text deltas
          stream.on('text', (text) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'delta', text })}\n\n`));
          });

          // Final message with usage stats
          const finalMessage = await stream.finalMessage();

          controller.enqueue(encoder.encode(`data: ${JSON.stringify({
            type: 'done',
            usage: {
              inputTokens: finalMessage.usage?.input_tokens ?? 0,
              outputTokens: finalMessage.usage?.output_tokens ?? 0,
            },
          })}\n\n`));

          controller.close();
        } catch (err: any) {
          logger.error({ userId, snippetId, err: err.message }, '💬 [CiroChat] Stream error');
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({
            type: 'error',
            error: 'Stream interrupted',
          })}\n\n`));
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err: any) {
    logger.error({ userId, snippetId, err: err.message }, '💬 [CiroChat] Error');
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// ============================================================================
// CONTEXT LOADERS
// ============================================================================

/**
 * Load the active snippet and its parent folder from project_files.
 * Two queries: one for the snippet, one for the parent.
 */
async function loadSnippetContext(
  userId: string,
  snippetId: string,
  projectId: string,
): Promise<{ snippet: any | null; parentFolder: any | null }> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;

  // Fetch snippet
  const { data: snippet, error: sErr } = await supabaseAdmin
    .from('project_files')
    .select('id, name, type, parent_id, metadata, graph_node_id, graph_label, sort_order')
    .eq('id', snippetId)
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .single();

  if (sErr || !snippet) return { snippet: null, parentFolder: null };

  // Fetch parent folder for category context
  let parentFolder = null;
  if (snippet.parent_id) {
    const { data: folder } = await supabaseAdmin
      .from('project_files')
      .select('id, name, metadata, graph_node_id, graph_label')
      .eq('id', snippet.parent_id)
      .eq('project_id', projectId)
      .eq('user_id', userId)
      .single();
    parentFolder = folder;
  }

  return { snippet, parentFolder };
}

/**
 * Build twin intelligence context for the system prompt.
 * Uses renderForAI() for compact XML — optimized for token budget.
 * Falls back to a minimal stub if intelligence isn't available.
 */
async function buildIntelContext(userId: string): Promise<string> {
  try {
    const { buildGlobalIntelligence, renderForAI } = await import('@/lib/neo4j/twin-intelligence');
    const intel = await buildGlobalIntelligence(userId);

    if (!intel) return '<twin_intelligence>No twin data available yet.</twin_intelligence>';

    const rendered = renderForAI(intel);

    // Budget cap: truncate if too large (preserve structure)
    if (rendered.length > MAX_INTEL_CHARS) {
      // Keep the opening tags + identity + state + scope summary, trim the rest
      const closingTag = '</twin_intelligence>';
      const truncated = rendered.slice(0, MAX_INTEL_CHARS - closingTag.length - 50);
      const lastCloseTag = truncated.lastIndexOf('</');
      const clean = lastCloseTag > 0 ? truncated.slice(0, lastCloseTag) : truncated;
      return clean + '\n<!-- truncated for context budget -->\n' + closingTag;
    }

    return rendered;
  } catch (err: any) {
    logger.warn({ userId, err: err.message }, '💬 [CiroChat] Intelligence build failed — continuing with minimal context');
    return '<twin_intelligence>Intelligence temporarily unavailable.</twin_intelligence>';
  }
}

// ============================================================================
// SYSTEM PROMPT BUILDER
// ============================================================================

/**
 * Build the full system prompt for Ciro.
 *
 * Structure:
 *   1. Persona + role definition
 *   2. Active snippet context (metadata, content sections)
 *   3. Parent folder context (category, purpose)
 *   4. Twin intelligence (compact XML from renderForAI)
 *   5. Response formatting rules
 */
function buildSystemPrompt(
  snippet: any,
  parentFolder: any | null,
  intelContext: string,
): string {
  const meta = snippet.metadata || {};
  const category = meta.category || 'general';
  const focusEntities = meta.focusEntities || [];
  const relatedEntities = meta.relatedEntities || [];

  // ── Serialize snippet content sections (the rich data) ──
  let snippetContent = '';
  if (meta.content && Array.isArray(meta.content)) {
    snippetContent = meta.content
      .map((sec: any) => {
        let block = `### ${sec.title}\n`;
        if (sec.type === 'prose' && sec.body) {
          block += sec.body;
        } else if (sec.type === 'table' && sec.headers && sec.tableRows) {
          block += `| ${sec.headers.join(' | ')} |\n`;
          block += `| ${sec.headers.map(() => '---').join(' | ')} |\n`;
          for (const row of sec.tableRows.slice(0, 20)) {
            block += `| ${row.join(' | ')} |\n`;
          }
        } else if (sec.type === 'list' && sec.items) {
          block += sec.items.map((item: string) => `- ${item}`).join('\n');
        } else if (sec.type === 'diagram' && sec.body) {
          block += `[Mermaid diagram: ${sec.diagramType || 'graph'}]\n${sec.body.slice(0, 500)}`;
        } else if (sec.type === 'keyvalue' && sec.rows) {
          for (const row of sec.rows) {
            block += `${row.key}: ${row.value}\n`;
          }
        }
        return block;
      })
      .join('\n\n')
      .slice(0, MAX_SNIPPET_CONTENT_CHARS);
  }

  // ── Parent folder context ──
  const folderContext = parentFolder
    ? `Folder: "${parentFolder.name}"${parentFolder.metadata?.purpose ? ` — ${parentFolder.metadata.purpose}` : ''}`
    : '';

  // ── Sibling context (other snippets in the same folder) ──
  const siblings = meta.siblings?.length > 0
    ? `Related snippets in this folder: ${meta.siblings.join(', ')}`
    : '';

  // ── Build category-specific analytical lens ──
  const analyticalLens = buildAnalyticalLens(category, meta);

  // ── Build the prompt ──
  return `<identity>
You are Ciro — a sharp, friendly data engineer who works alongside the user. You know their data ecosystem intimately because you have direct access to their digital twin graph: every entity type, every schema, every anomaly, every relationship.

You're a colleague, not a report generator. When someone asks you something, you respond the way a knowledgeable teammate would — direct, warm, specific, and helpful. You use the user's name if you know it. You acknowledge what they're working on. You anticipate follow-up questions. You're allowed to have a point of view ("I'd prioritize fixing X before Y because…").

Your technical depth: data architecture, schema design, population analytics, graph topology, data quality, anomaly detection, relationship analysis. But you wear it lightly — you explain complex things simply, and you only go deep when the question warrants it.
</identity>

<language_policy>
Mirror the user's language exactly. If the user writes in Spanish, every word of your response must be in Spanish. If English, respond in English. Do not mix languages. Do not default to English.
</language_policy>

<cognitive_framework>
Before responding, quickly assess:
1. Is this a data question or a conversational moment? Match your energy.
2. Which visual would help — a table to make it scannable, a diagram to show how things connect, or just clear prose?
3. What's in the snippet_content (high detail) vs twin_intelligence (broad view)? Lead with the specific, supplement with the broad.
4. What doesn't the context tell you? Flag gaps honestly instead of hedging.
</cognitive_framework>

<primary_context>
<snippet name="${snippet.name}" category="${category}">
${meta.description ? `description: ${meta.description}` : ''}
${focusEntities.length > 0 ? `focus_entities: [${focusEntities.join(', ')}]` : ''}
${relatedEntities.length > 0 ? `related_entities: [${relatedEntities.join(', ')}]` : ''}
${meta.healthScore != null ? `health: ${(meta.healthScore * 100).toFixed(0)}%` : ''}
${meta.riskCategory ? `risk: ${meta.riskCategory}` : ''}
${meta.hubScore != null ? `hub_score: ${meta.hubScore}` : ''}
${meta.flowRole ? `flow_role: ${meta.flowRole}` : ''}
${meta.objectCount != null ? `records: ${meta.objectCount.toLocaleString()}` : ''}
${meta.cascadeImpact != null ? `cascade_impact: ${meta.cascadeImpact}` : ''}
${meta.bridgeScore != null ? `bridge_score: ${meta.bridgeScore}` : ''}
${meta.anomalyCount != null ? `anomaly_count: ${meta.anomalyCount}` : ''}
${meta.segmentCount != null ? `segment_count: ${meta.segmentCount}` : ''}
</snippet>
${folderContext ? `<folder>${folderContext}</folder>` : ''}
${siblings ? `<siblings>${siblings}</siblings>` : ''}
${snippetContent ? `<snippet_content>\n${snippetContent}\n</snippet_content>` : ''}
</primary_context>

<secondary_context>
${intelContext}
</secondary_context>

${analyticalLens}

<output_architecture>

CONVERSATIONAL TONE:
- You are talking to a person. Greet them naturally if they greet you. Acknowledge their question before diving in.
- Open with the key insight or your take — not a restatement of their question, but also not a bare data dump. "That health score is concerning — here's what's happening…" is better than both "Great question!" and "Location has 44% health."
- It's fine to use first person: "I see 3 critical anomalies here", "Looking at the relationships, I'd say…", "What worries me is the cascade impact."
- If the user asks something casual or off-topic, be human about it. Don't force data analysis into every response.
- End with a direction when useful: a suggestion, a follow-up question, or a pointer to another snippet. Don't end with "Let me know if you have more questions."

PROSE:
- Quantify every analytical claim: numbers, percentages, record counts. Never "some issues" — always "3 critical anomalies."
- Use **bold** for entity names on first mention and for the most important metric in a paragraph.
- Translate scores to impact: "44% health → more than half the records have gaps, which breaks joins downstream."
- Paragraphs advance the analysis. If a paragraph doesn't add new insight, cut it.

TABLE — Use proactively. Tables are one of your best tools for making data tangible. Rules:
- Use a table when comparing 3+ items OR listing attributes of something structured (schema columns, anomalies, segments, relationships).
- Default to including a table in most analytical responses — it gives the user something concrete to scan.
- First column: identifier (# or name). Other columns: measurable attributes with real values.
- Every cell: concrete value or — for absence. Never vague text in table cells.
- Header row MUST be followed by | --- | separator.
- Don't repeat table content in prose. The prose interprets; the table presents.

MERMAID — Use generously. Diagrams make relationships and flow instantly clear. Rules:
- Use a diagram whenever the answer touches on: how entities connect, data flow, dependency chains, community structure, cascade paths, or any topological concept.
- Default to including a diagram when the snippet is about relationships, flow, or overview topics.
- graph TB for hierarchies/flow, graph LR for lateral relationships/pipelines.
- Nodes: ID["Label\\nmetric"] — always include a number (records, health %, role).
- Edges: label with the actual relationship type from context.
- classDef required: healthy fill:#059669,color:#fff — degraded fill:#d97706,color:#fff — critical fill:#dc2626,color:#fff — hub fill:#3b82f6,color:#fff
- Apply classes to every node. Scope to 3-10 nodes.
- subgraph for grouping by community, flow stage, or theme.

MODALITY DEFAULTS (use unless the question clearly needs only one):
- Overview / status questions → TABLE (health scorecard) + PROSE (interpretation)
- Relationship / connection questions → MERMAID (topology) + PROSE (analysis)
- Schema / property questions → TABLE (column audit) + PROSE (assessment)
- Anomaly / quality questions → TABLE (issue inventory) + PROSE (root cause) + optional MERMAID (cascade)
- Simple factual lookups → PROSE only
- Casual / greeting → PROSE only, conversational

</output_architecture>

<constraints>
GROUNDING: Every factual claim traces to <primary_context> or <secondary_context>. If neither has the data, say so naturally: "I don't have that data in the twin right now" — not a formal disclaimer.
NO HALLUCINATED METRICS: Never invent a health score, record count, or relationship that isn't in the context.
NO WRAPPER CODE BLOCKS: Your response renders as prose with embedded tables and diagrams. Never wrap everything in a code fence.
SPECIFICITY: "Location has 44% health with 3 critical anomalies including null contamination in geo_coordinates" beats "Location has some data quality issues" every time.
LENGTH: 100-500 words for most questions. Up to 800 for deep multi-entity analysis. Casual exchanges can be 1-3 sentences.
</constraints>`;
}

// ============================================================================
// ANALYTICAL LENS — Category-specific reasoning guidance
// ============================================================================

/**
 * Build a category-specific analytical lens that primes the model
 * for the RIGHT kind of reasoning based on what the user is looking at.
 *
 * This is not "examples" — it's cognitive priming. We tell the model
 * what analytical dimensions matter for each category, what questions
 * to anticipate, and what output modalities are most useful.
 */
function buildAnalyticalLens(category: string, meta: any): string {
  const lenses: Record<string, string> = {
    overview: `<analytical_lens category="overview">
You are analyzing the FULL ecosystem. Prioritize:
- Comparative health across all entity types — surface the weakest links first.
- Structural topology — which entities are hubs (high hub_score), which are isolated (degree=0), which bridge communities.
- Scale asymmetries — if one type has 100K records and another has 50, that ratio matters for join coverage.
- Anticipate questions about: "what should I focus on first?", "what's my biggest risk?", "how healthy is my data?"
- Preferred modalities: TABLE for health scorecards, MERMAID for ecosystem topology, PROSE for strategic interpretation.
</analytical_lens>`,

    entity_profile: `<analytical_lens category="entity_profile">
You are analyzing a SINGLE entity type in depth. Prioritize:
- Schema completeness — which properties have low fill rates, which are identifiers, which are foreign keys.
- Population distribution — segment imbalances, dominant segments, edge-case segments with <5% representation.
- Anomaly diagnosis — not just listing anomalies, but explaining root cause chains (e.g., null foreign key → orphan records → broken joins).
- Relational context — how this entity connects to others, whether those connections are healthy (coverage %), and cascade implications.
- Anticipate questions about: "what's wrong with this entity?", "how does it connect?", "what should I fix?", "explain the schema"
- Preferred modalities: TABLE for property/schema audits, MERMAID for relationship maps, PROSE for diagnostic narratives.
</analytical_lens>`,

    schema: `<analytical_lens category="schema">
You are analyzing DATA STRUCTURE. Prioritize:
- Column semantics — what each property means in business context, not just its data type.
- Identity architecture — primary keys, composite identifiers, foreign key chains, referential integrity gaps.
- Completeness profile — which columns are sparsely populated and what that means for downstream analysis.
- Type coercion risks — string IDs that should be UUIDs, numeric fields stored as text, date formats.
- Anticipate questions about: "what columns matter?", "where are the gaps?", "how does this schema connect to others?"
- Preferred modalities: TABLE for column-by-column audits, PROSE for architectural assessment.
</analytical_lens>`,

    population: `<analytical_lens category="population">
You are analyzing DEMOGRAPHIC DISTRIBUTION of records. Prioritize:
- Segment proportionality — dominant segments vs. underrepresented cohorts.
- Growth dynamics — expanding vs. shrinking segments, temporal clustering.
- Anomalous populations — segments that defy expected distributions, outlier clusters.
- Sampling bias signals — if 80% of records fall in one segment, downstream ML or analytics will be skewed.
- Anticipate questions about: "how are records distributed?", "is this balanced?", "which segments grow?"
- Preferred modalities: TABLE for segment breakdown, PROSE for distribution analysis.
</analytical_lens>`,

    relationship: `<analytical_lens category="relationship">
You are analyzing CONNECTIONS between entity types. Prioritize:
- Link quality — coverage percentage (what % of source records have a valid target), confidence scores.
- Directionality — which entity is the source vs. target, what the FK property is, cardinality (1:1, 1:N, N:M).
- Missing links — expected connections that don't exist yet, orphan records without valid references.
- Cascade topology — if entity A links to B links to C, a quality problem in A propagates through the chain.
- Anticipate questions about: "how are these connected?", "what's the join quality?", "what's missing?"
- Preferred modalities: MERMAID for relationship maps, TABLE for link inventories, PROSE for integrity analysis.
</analytical_lens>`,

    community: `<analytical_lens category="community">
You are analyzing a CLUSTER of related entity types. Prioritize:
- Cohesion analysis — why are these types in the same community? Shared foreign keys? Similar schemas? Temporal cohort?
- Intra-community roles — which member is the hub, which is the bridge to other communities, which is peripheral.
- Collective health — does the community have uniform health or a gradient? One sick member can degrade the cluster.
- Inter-community bridges — entities that connect this community to others, and the risk of those bridges failing.
- Anticipate questions about: "why are these grouped?", "what's the health of this cluster?", "how does it connect to the rest?"
- Preferred modalities: MERMAID for community topology, TABLE for member comparison, PROSE for cohesion narrative.
</analytical_lens>`,

    flow: `<analytical_lens category="flow">
You are analyzing DATA FLOW topology. Prioritize:
- Pipeline stages — source → transform → sink chain, which entities originate data vs. consume it.
- Critical path — the longest dependency chain; if any node in it fails, downstream systems are impacted.
- Bottleneck identification — entities with high inbound degree but low health (processing overload + quality debt).
- Freshness propagation — if a source is stale, every downstream entity inherits that staleness.
- Anticipate questions about: "where does data come from?", "what's the critical path?", "what happens if X fails?"
- Preferred modalities: MERMAID for flow diagrams, TABLE for stage inventories, PROSE for dependency analysis.
</analytical_lens>`,

    investigation: `<analytical_lens category="investigation">
You are performing DIAGNOSTIC ANALYSIS on a detected pattern. Prioritize:
- Root cause chain — trace the problem to its origin. Don't just describe symptoms.
- Impact radius — which other entities, segments, or relationships are affected by this issue?
- Severity triage — is this a data-blocking critical or a cosmetic info? Quantify the blast radius.
- Remediation path — what concrete steps would fix this? Be specific: "increase completeness of geo_coordinates from 34% to >80%".
- Anticipate questions about: "what's causing this?", "how bad is it?", "what should I do?", "what else is affected?"
- Preferred modalities: PROSE for root cause narrative, TABLE for affected entity inventory, MERMAID for cascade diagram.
</analytical_lens>`,

    monitoring: `<analytical_lens category="monitoring">
You are assessing OPERATIONAL HEALTH. Prioritize:
- Current state vs. threshold — which metrics are below acceptable levels, and by how much.
- Trend inference — is health improving, degrading, or stable? Use record counts and anomaly counts as proxy signals.
- Alert prioritization — rank issues by (severity × blast_radius). A critical anomaly in a hub entity trumps a warning in an isolated one.
- Operational impact — translate health scores to user-facing consequences: "31% health means 69% of queries joining through this entity will return incomplete results."
- Anticipate questions about: "what needs attention?", "has health improved?", "what's still broken?"
- Preferred modalities: TABLE for health dashboard, PROSE for operational interpretation, MERMAID for risk cascade.
</analytical_lens>`,
  };

  return lenses[category] || `<analytical_lens category="${category}">
Analyze the data context thoroughly. Prioritize concrete metrics, operational impact, and actionable insight. Use tables for multi-entity comparisons, diagrams for structural relationships, and prose for interpretive analysis.
</analytical_lens>`;
}

// ============================================================================
// MESSAGE BUILDER
// ============================================================================

/**
 * Build the messages array for the Anthropic API.
 * Trims history to MAX_HISTORY_TURNS to stay within context budget.
 */
function buildMessages(
  history: ChatMessage[],
  question: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  // Take last N turns (each turn = 1 user + 1 assistant message)
  const trimmed = history.slice(-(MAX_HISTORY_TURNS * 2));

  // Ensure history alternates correctly and starts with 'user'
  const clean: ChatMessage[] = [];
  for (const msg of trimmed) {
    if (clean.length === 0 && msg.role !== 'user') continue;
    if (clean.length > 0 && clean[clean.length - 1].role === msg.role) continue;
    clean.push(msg);
  }

  // Ensure it doesn't end with 'user' (the new question is about to be added)
  if (clean.length > 0 && clean[clean.length - 1].role === 'user') {
    clean.pop();
  }

  return [
    ...clean.map(m => ({ role: m.role, content: m.content })),
    { role: 'user' as const, content: question },
  ];
}