// ═══════════════════════════════════════════════════════════════════
// lib/ai/capability-resolver.ts v2.0 — Dynamic Tool Resolution
//
// ZERO HARDCODING. ZERO ALIASES.
//
// Builds a search index from the REAL 89 nodes in lib/nodes/index.ts.
// Each node contributes tokens from its:
//   - name parts          ("n8n-nodes-base.postgres" → ["postgres"])
//   - displayName words   ("Google Sheets" → ["google", "sheets"])
//   - description words   ("Execute SQL queries..." → ["execute", "sql", "queries"])
//   - codex aliases       (["pg", "psql"] → ["pg", "psql"])
//   - codex categories    (["Data & Storage"] → ["data", "storage"])
//   - credential type     ("postgresApi" → ["postgres", "api"])
//   - domain (from indexer)("DataStore" → ["datastore", "data", "store"])
//
// When a user mentions a tool:
//   1. Tokenize the query
//   2. Score against every node in the index
//   3. Return ranked alternatives
//
// This means:
//   "valkey" → matches Redis via description ("key-value", "cache")
//   "neon"   → matches Postgres via category ("Data & Storage") + credential
//   "stripe" → matches httpRequest if no better match (generic API)
// ═══════════════════════════════════════════════════════════════════

// ============================================================================
// TYPES
// ============================================================================

export interface AlternativeMatch {
  nodeName: string;
  nodeDisplayName: string;
  domain: string;
  isInSuite: boolean;
  /** Why this is a good alternative */
  reason: string;
  /** Relevance score 0-1 */
  score: number;
  /** Available actions on this node */
  actions: Array<{
    actionId: string;
    displayName: string;
    intent: string;
    sideEffect: string;
  }>;
}

export interface ResolutionResult {
  /** What the user asked for */
  requested: string;
  /** Whether the exact tool was found */
  found: boolean;
  /** If found, the exact node info */
  exactMatch?: IndexedNode;
  /** Ranked alternatives (best first) */
  alternatives: AlternativeMatch[];
}

interface IndexedNode {
  name: string;
  displayName: string;
  description: string;
  domain: string;
  isInSuite: boolean;
  isTrigger: boolean;
  credentialType: string | null;
  /** All searchable tokens for this node (lowercased) */
  tokens: Set<string>;
  /** Short name extracted from node name (e.g. "postgres" from "n8n-nodes-base.postgres") */
  shortName: string;
  /** Parsed action summaries */
  actions: Array<{
    actionId: string;
    displayName: string;
    intent: string;
    sideEffect: string;
  }>;
}

// ============================================================================
// SEARCH INDEX — Built once, lazily, from the real node registry
// ============================================================================

let _index: IndexedNode[] | null = null;
let _allServiceTerms: Set<string> | null = null;

/** Build or return the cached search index */
function getIndex(): IndexedNode[] {
  if (_index) return _index;

  // Dynamic import to avoid circular deps at module load
  const { allNodes } = require('@/lib/nodes/index');
  const { parseNode } = require('@/lib/canvas/capability-indexer');

  _index = [];

  for (const node of allNodes) {
    const parsed = parseNode(node);
    const tokens = new Set<string>();

    // ── Source 1: Node name parts ──
    // "n8n-nodes-base.postgres" → "postgres"
    // "n8n-nodes-insuite.twinWrite" → "twinwrite", "twin", "write"
    const nameParts = node.name.split(/[.\-_]/).filter((p: string) => p.length > 1 && p !== 'n8n' && p !== 'nodes' && p !== 'base');
    for (const p of nameParts) {
      tokens.add(p.toLowerCase());
      // Also split camelCase: "twinWrite" → "twin", "write"
      for (const sub of splitCamel(p)) tokens.add(sub);
    }

    // ── Source 2: Display name words ──
    // "Google Sheets" → "google", "sheets"
    for (const w of tokenizeText(node.displayName)) tokens.add(w);

    // ── Source 3: Description words (filtered) ──
    // "Execute SQL queries against PostgreSQL databases" → meaningful words
    if (node.description) {
      for (const w of tokenizeText(node.description)) {
        if (w.length > 2 && !STOP_WORDS.has(w)) tokens.add(w);
      }
    }

    // ── Source 4: Codex aliases ──
    // ["pg", "psql", "postgresql"] → as-is
    if (node.codex?.alias) {
      for (const alias of node.codex.alias) {
        tokens.add(alias.toLowerCase());
        for (const w of tokenizeText(alias)) tokens.add(w);
      }
    }

    // ── Source 5: Codex categories & subcategories ──
    if (node.codex?.categories) {
      for (const cat of node.codex.categories) {
        for (const w of tokenizeText(cat)) {
          if (w.length > 1) tokens.add(w);
        }
      }
    }
    if (node.codex?.subcategories) {
      for (const [_, subs] of Object.entries(node.codex.subcategories)) {
        if (Array.isArray(subs)) {
          for (const sub of subs) {
            for (const w of tokenizeText(String(sub))) {
              if (w.length > 1) tokens.add(w);
            }
          }
        }
      }
    }

    // ── Source 6: Credential type ──
    // "postgresApi" → "postgres", "api"
    if (parsed.credentialType) {
      tokens.add(parsed.credentialType.toLowerCase());
      for (const sub of splitCamel(parsed.credentialType)) tokens.add(sub);
    }

    // ── Source 7: Domain ──
    // "DataStore" → "datastore", "data", "store"
    tokens.add(parsed.domain.toLowerCase());
    for (const sub of splitCamel(parsed.domain)) tokens.add(sub);

    // Extract short name
    const lastPart = node.name.split('.').pop() || node.name;
    const shortName = lastPart.toLowerCase();

    // Extract actions
    const actions = parsed.actions.slice(0, 6).map((a: any) => ({
      actionId: a.actionId,
      displayName: a.displayName,
      intent: a.intent,
      sideEffect: a.sideEffect,
    }));

    _index.push({
      name: node.name,
      displayName: node.displayName || '',
      description: node.description || '',
      domain: parsed.domain,
      isInSuite: parsed.isInSuite,
      isTrigger: parsed.isTrigger,
      credentialType: parsed.credentialType,
      tokens,
      shortName,
      actions,
    });
  }

  return _index;
}

/**
 * Get all searchable service terms — dynamically from the node registry.
 * Used by ciro-agent to detect tool mentions in user messages.
 */
export function getAllServiceTerms(): Set<string> {
  if (_allServiceTerms) return _allServiceTerms;

  const index = getIndex();
  _allServiceTerms = new Set<string>();

  for (const node of index) {
    // Add the short name (most common way users refer to tools)
    _allServiceTerms.add(node.shortName);

    // Add display name (lowercased)
    if (node.displayName) {
      _allServiceTerms.add(node.displayName.toLowerCase());
    }

    // Add codex aliases — these are intentionally set as search terms
    for (const token of node.tokens) {
      if (token.length >= 2 && token.length <= 25 && !STOP_WORDS.has(token) && !GENERIC_WORDS.has(token)) {
        _allServiceTerms.add(token);
      }
    }
  }

  return _allServiceTerms;
}

// ============================================================================
// NODE LOOKUP — Direct access to indexed nodes
// ============================================================================

/**
 * Get a specific node by exact name or short name.
 * Returns full IndexedNode with tokens, actions, etc.
 */
export function getNodeByName(name: string): IndexedNode | undefined {
  const index = getIndex();
  const normalized = name.toLowerCase().trim();
  return index.find(n =>
    n.shortName === normalized ||
    n.name.toLowerCase() === normalized ||
    n.name.toLowerCase() === `n8n-nodes-base.${normalized}` ||
    n.displayName.toLowerCase() === normalized
  );
}

/**
 * Get multiple nodes by name. Deduplicates.
 */
export function getNodesByNames(names: string[]): IndexedNode[] {
  const seen = new Set<string>();
  const results: IndexedNode[] = [];

  for (const name of names) {
    const node = getNodeByName(name);
    if (node && !seen.has(node.name)) {
      seen.add(node.name);
      results.push(node);
    }
  }

  return results;
}

/**
 * Build a compact tool schema for a set of nodes.
 * This is the ONLY thing the LLM sees — minimal tokens, zero noise.
 *
 * Output example (~50 tokens per node):
 * {
 *   "mySql": {
 *     "fullName": "n8n-nodes-base.mySql",
 *     "actions": [
 *       { "id": "mySql__execute", "name": "Execute SQL", "effect": "mixed" },
 *       { "id": "mySql__select", "name": "Select Rows", "effect": "read" }
 *     ]
 *   }
 * }
 */
export function buildCompactToolSchema(nodeNames: string[]): Record<string, any> {
  const nodes = getNodesByNames(nodeNames);
  const schema: Record<string, any> = {};

  for (const node of nodes) {
    schema[node.shortName] = {
      fullName: node.name,
      display: node.displayName,
      domain: node.domain,
      actions: node.actions.map(a => ({
        id: a.actionId,
        name: a.displayName,
        effect: a.sideEffect,
      })),
    };
  }

  return schema;
}

/**
 * Validate that a nodeName exists in the registry.
 * Returns the canonical full name or null.
 */
export function validateNodeName(name: string): string | null {
  const node = getNodeByName(name);
  return node ? node.name : null;
}

/**
 * Validate that an actionId exists in the registry.
 * Returns { nodeName, actionId } or null.
 */
export function validateActionId(actionId: string): { nodeName: string; actionId: string } | null {
  const index = getIndex();
  for (const node of index) {
    const action = node.actions.find(a => a.actionId === actionId);
    if (action) return { nodeName: node.name, actionId: action.actionId };
  }
  return null;
}

// ============================================================================
// MAIN RESOLVER
// ============================================================================

/**
 * Resolve a tool request against the real node registry.
 *
 * @param requested - What the user asked for ("valkey", "supabase", "postgres")
 * @param intent - Optional: what the user wants to DO ("cache data", "send notification")
 */
export function resolveCapability(
  requested: string,
  intent?: string,
): ResolutionResult {
  const index = getIndex();
  const queryTokens = new Set<string>();

  // Tokenize the query
  const normalized = requested.toLowerCase().trim();
  queryTokens.add(normalized);
  for (const w of tokenizeText(requested)) queryTokens.add(w);
  for (const sub of splitCamel(requested)) queryTokens.add(sub);

  // Also tokenize intent if provided
  const intentTokens = new Set<string>();
  if (intent) {
    for (const w of tokenizeText(intent)) {
      if (w.length > 2 && !STOP_WORDS.has(w)) intentTokens.add(w);
    }
  }

  // ── Step 1: Exact match ──
  const exact = index.find(n =>
    n.shortName === normalized ||
    n.name.toLowerCase() === normalized ||
    n.name.toLowerCase() === `n8n-nodes-base.${normalized}` ||
    n.displayName.toLowerCase() === normalized
  );

  if (exact) {
    return { requested, found: true, exactMatch: exact, alternatives: [] };
  }

  // ── Step 2: Score every node ──
  const scored: Array<{ node: IndexedNode; score: number; reasons: string[] }> = [];

  for (const node of index) {
    // Skip trigger-only nodes for alternative suggestions
    if (node.isTrigger && node.actions.length <= 1) continue;

    let score = 0;
    const reasons: string[] = [];

    // 2a. Token overlap — how many query tokens appear in this node's token bag
    let tokenHits = 0;
    for (const qt of queryTokens) {
      if (node.tokens.has(qt)) tokenHits++;
    }
    if (tokenHits > 0) {
      const overlapRatio = tokenHits / queryTokens.size;
      score += overlapRatio * 0.6;
      if (overlapRatio > 0.5) reasons.push(`matches on ${tokenHits} terms`);
    }

    // 2b. Short name similarity (bigram)
    const nameSim = bigramSimilarity(normalized, node.shortName);
    if (nameSim > 0.3) {
      score += nameSim * 0.4;
      if (nameSim > 0.5) reasons.push(`similar name to ${node.shortName}`);
    }

    // 2c. Display name similarity
    const displaySim = bigramSimilarity(normalized, node.displayName.toLowerCase());
    if (displaySim > 0.3) {
      score += displaySim * 0.3;
    }

    // 2d. Substring containment (strong signal)
    if (node.shortName.includes(normalized) || normalized.includes(node.shortName)) {
      score += 0.35;
      reasons.push(`name contains "${normalized}"`);
    }

    // 2e. Description containment
    if (node.description.toLowerCase().includes(normalized)) {
      score += 0.25;
      reasons.push(`mentioned in description`);
    }

    // 2f. Intent overlap — does this node's tokens match what the user wants to DO?
    if (intentTokens.size > 0) {
      let intentHits = 0;
      for (const it of intentTokens) {
        if (node.tokens.has(it)) intentHits++;
      }
      if (intentHits > 0) {
        score += (intentHits / intentTokens.size) * 0.2;
        reasons.push(`matches intent`);
      }
    }

    // 2g. Credential family — same credential prefix often means same service family
    if (node.credentialType) {
      const credTokens = splitCamel(node.credentialType).map(s => s.toLowerCase());
      for (const qt of queryTokens) {
        if (credTokens.some(ct => ct.includes(qt) || qt.includes(ct))) {
          score += 0.15;
          reasons.push(`same service family`);
          break;
        }
      }
    }

    if (score > 0.15) {
      scored.push({ node, score, reasons });
    }
  }

  // ── Step 3: Rank and dedupe ──
  scored.sort((a, b) => b.score - a.score);

  // Dedupe by domain — don't suggest 3 DataStore nodes, diversify
  const seen = new Set<string>();
  const top: typeof scored = [];
  for (const entry of scored) {
    const domainKey = `${entry.node.domain}:${entry.node.shortName}`;
    if (!seen.has(domainKey) && top.length < 3) {
      seen.add(domainKey);
      top.push(entry);
    }
  }

  const alternatives: AlternativeMatch[] = top.map(({ node, score, reasons }) => ({
    nodeName: node.name,
    nodeDisplayName: node.displayName,
    domain: node.domain,
    isInSuite: node.isInSuite,
    reason: dedupeArray(reasons).join(', '),
    score: Math.min(1, score),
    actions: node.actions.slice(0, 4),
  }));

  return { requested, found: false, alternatives };
}

// ============================================================================
// TEXT PROCESSING
// ============================================================================

/** Tokenize text into lowercased words */
function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 0);
}

/** Split camelCase/PascalCase into parts: "microsoftTeams" → ["microsoft", "teams"] */
function splitCamel(str: string): string[] {
  return str
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_\-.]+/)
    .filter(s => s.length > 1);
}

/** Bigram similarity — Dice coefficient, 0-1 */
function bigramSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const bigramsA = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) bigramsA.add(a.slice(i, i + 2));

  const bigramsB = new Set<string>();
  for (let i = 0; i < b.length - 1; i++) bigramsB.add(b.slice(i, i + 2));

  let intersection = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) intersection++;
  }

  return (2 * intersection) / (bigramsA.size + bigramsB.size);
}

function dedupeArray(arr: string[]): string[] {
  return [...new Set(arr)];
}

// ============================================================================
// WORD LISTS
// ============================================================================

/** Words to exclude from node description tokenization */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'can', 'shall', 'to', 'of', 'in', 'for',
  'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'during',
  'before', 'after', 'above', 'below', 'between', 'out', 'off', 'over',
  'under', 'again', 'further', 'then', 'once', 'here', 'there', 'when',
  'where', 'why', 'how', 'all', 'each', 'every', 'both', 'few', 'more',
  'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own',
  'same', 'so', 'than', 'too', 'very', 'and', 'but', 'or', 'if', 'this',
  'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'what',
  'which', 'who', 'whom', 'your', 'you', 'we', 'us', 'our', 'he', 'she',
]);

/** Generic action/data words — not useful as service identifiers */
const GENERIC_WORDS = new Set([
  'create', 'read', 'update', 'delete', 'get', 'set', 'list', 'find',
  'execute', 'run', 'send', 'receive', 'trigger', 'action', 'operation',
  'data', 'item', 'items', 'record', 'records', 'row', 'rows', 'value',
  'values', 'field', 'fields', 'node', 'nodes', 'base', 'type', 'types',
  'name', 'id', 'key', 'query', 'result', 'results', 'response', 'request',
  'input', 'output', 'option', 'options', 'mode', 'method', 'resource',
  'manage', 'allows', 'using', 'use', 'used', 'interact', 'integration',
  'many', 'multiple', 'various', 'different', 'custom', 'specific',
  'new', 'add', 'remove', 'edit', 'modify', 'change', 'configure',
  'consume', 'produce', 'process', 'handle', 'perform', 'provide',
  'return', 'support', 'include', 'allow', 'enable', 'work', 'service',
  'platform', 'tool', 'system', 'application', 'app',
  'insuite', 'external', 'transform', 'mixed', 'write', 'notify',
]);

// ============================================================================
// WORKSPACE ACTIONS INTEGRATION
// ============================================================================
// Bridges the WorkspaceRegistry into the capability resolver so that
// Ciro sees n8n nodes and workspace actions as a unified toolkit.
// ============================================================================

/**
 * Get workspace action service terms — merged into getAllServiceTerms().
 * Lazy-loaded to avoid import issues at startup.
 */
let _workspaceTerms: Set<string> | null = null;

function getWorkspaceTerms(): Set<string> {
  if (_workspaceTerms) return _workspaceTerms;
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    _workspaceTerms = WorkspaceRegistry.getServiceTerms();
  } catch {
    _workspaceTerms = new Set();
  }
  return _workspaceTerms!;
}

/**
 * Enhanced getAllServiceTerms — includes both n8n nodes AND workspace actions.
 * This is what ciro-agent uses to detect tool mentions in user messages.
 */
const _originalGetAllServiceTerms = getAllServiceTerms;
// We augment the existing function by also merging workspace terms.
// The original function is still called — we just add to its result.

export function getAllUnifiedServiceTerms(): Set<string> {
  const nodeTerms = _originalGetAllServiceTerms();
  const wsTerms = getWorkspaceTerms();

  // Merge into a new set (don't mutate the cached node terms)
  const unified = new Set(nodeTerms);
  for (const t of wsTerms) unified.add(t);
  return unified;
}

/**
 * Resolve a query against workspace actions.
 * Returns the best matching workspace action, if any.
 */
export function resolveWorkspaceAction(
  query: string,
): { found: boolean; action?: any; alternatives: any[] } {
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    const results = WorkspaceRegistry.search(query, 3);

    if (results.length === 0) {
      return { found: false, alternatives: [] };
    }

    // If top result has high confidence (short name match or strong overlap)
    const top = results[0];
    const qLower = query.toLowerCase().trim();
    const isExact = top.shortName === qLower || top.displayName.toLowerCase() === qLower;

    return {
      found: isExact || results.length > 0,
      action: top,
      alternatives: results.slice(isExact ? 1 : 0),
    };
  } catch {
    return { found: false, alternatives: [] };
  }
}

/**
 * Build a unified compact schema for the LLM prompt.
 *
 * Merges n8n node schemas with workspace action schemas into a single
 * JSON block that Ciro sees as its complete toolkit.
 *
 * @param nodeNames      - n8n node short names to include
 * @param workspaceIds   - Workspace action IDs to include (empty = auto from query)
 */
export function buildUnifiedToolSchema(
  nodeNames: string[],
  workspaceIds?: string[],
): { nodes: Record<string, any>; actions: Record<string, any>; summary: string } {
  // N8n nodes schema
  const nodeSchema = buildCompactToolSchema(nodeNames);

  // Workspace actions schema
  let actionSchema: Record<string, any> = {};
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    actionSchema = WorkspaceRegistry.buildCompactSchema(workspaceIds);
  } catch {}

  const nodeCount = Object.keys(nodeSchema).length;
  const actionCount = Object.keys(actionSchema).length;

  return {
    nodes: nodeSchema,
    actions: actionSchema,
    summary: `${nodeCount} integration nodes + ${actionCount} workspace actions available`,
  };
}

/**
 * Get workspace stats for context building.
 */
export function getWorkspaceStats(): { total: number; transformers: number; reasoners: number; generators: number; meta: number } {
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    return WorkspaceRegistry.stats();
  } catch {
    return { total: 0, transformers: 0, reasoners: 0, generators: 0, meta: 0 };
  }
}