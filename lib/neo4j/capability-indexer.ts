// lib/neo4j/capability-indexer.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Capability Organism Indexer
// ═══════════════════════════════════════════════════════════════════════════════
//
// Reads ALL node definitions (INodeTypeDescription[]) programmatically,
// parses resources, operations, triggers, credentials, codex metadata,
// and materializes the Capability Organism subgraph in Neo4j.
//
// The AI never sees 600 actions. It traverses ~8 domains → relevant nodes →
// specific actions. Context compression: 2000 tokens → 200 tokens.
//
// GRAPH STRUCTURE:
//   :CapabilityDomain { name, intent, description, patterns[] }
//      ↓ :HAS_NODE
//   :NodeCapability { name, displayName, version, domain, category, isInSuite,
//                     credentialType, patterns[], maturity }
//      ↓ :HAS_ACTION
//   :NodeAction { actionId, name, displayName, type, intent, resource,
//                 sideEffect, complexity }
//      ↓ :HAS_SIGNATURE
//   :ActionSignature { sigId, solves[], requires[], produces[] }
//
// USAGE:
//   import { indexCapabilities } from '@/lib/neo4j/capability-indexer';
//   await indexCapabilities();  // Call once on deploy or schema change
//
// ═══════════════════════════════════════════════════════════════════════════════

import { neo4jTransaction, neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// ============================================================================
// TYPES
// ============================================================================

interface ParsedAction {
  actionId: string;          // unique: nodeName__resource__operation
  name: string;              // operation value
  displayName: string;       // human-readable
  type: 'action' | 'trigger';
  intent: string;            // what this does (from description or action field)
  resource: string | null;   // resource value if present
  sideEffect: 'read' | 'write' | 'delete' | 'notify' | 'trigger' | 'mixed';
  complexity: number;        // 1-5
}

interface ParsedNode {
  name: string;
  displayName: string;
  description: string;
  domain: string;
  category: 'external' | 'insuite' | 'transform' | 'trigger';
  isInSuite: boolean;
  isTrigger: boolean;
  version: number;
  credentialType: string | null;
  patterns: string[];        // from codex.alias
  actions: ParsedAction[];
}

// ============================================================================
// DOMAIN CLASSIFICATION
// ============================================================================

// Node name → domain override (when codex/credentials aren't enough)
const DOMAIN_MAP: Record<string, string> = {
  // Communication
  gmail: 'Communication', gmailTrigger: 'Communication',
  slack: 'Communication', slackTrigger: 'Communication',
  telegram: 'Communication', telegramTrigger: 'Communication',
  whatsapp: 'Communication', whatsappTrigger: 'Communication',
  discord: 'Communication',
  microsoftTeams: 'Communication', microsoftTeamsTrigger: 'Communication',
  microsoftOutlook: 'Communication', microsoftOutlookTrigger: 'Communication',
  mailchimp: 'Communication', mailchimpTrigger: 'Communication',
  facebookGraphApi: 'Communication', facebookTrigger: 'Communication',

  // DataStore
  postgres: 'DataStore', postgresTrigger: 'DataStore',
  awsDynamoDb: 'DataStore',
  supabase: 'DataStore',
  airtable: 'DataStore', airtableTrigger: 'DataStore',
  notion: 'DataStore', notionTrigger: 'DataStore',
  googleSheets: 'DataStore', googleSheetsTrigger: 'DataStore',
  microsoftExcel: 'DataStore',
  mySql: 'DataStore',
  oracleSql: 'DataStore',
  microsoftSql: 'DataStore',
  googleBigQuery: 'Analytics',

  // Streaming
  kafka: 'Streaming', kafkaTrigger: 'Streaming',
  redis: 'CacheState', redisTrigger: 'CacheState',

  // Storage / Files
  dropbox: 'FileStorage',
  box: 'FileStorage', boxTrigger: 'FileStorage',
  microsoftOneDrive: 'FileStorage', microsoftOneDriveTrigger: 'FileStorage',
  microsoftSharePoint: 'FileStorage',
  azureStorage: 'FileStorage',
  cloudflare: 'FileStorage',
  googleCalendar: 'Communication',

  // Dev / Git
  git: 'DevOps', github: 'DevOps', gitlab: 'DevOps',
  npm: 'DevOps',
  jira: 'DevOps', jiraTrigger: 'DevOps',
  linear: 'DevOps', linearTrigger: 'DevOps',
  figmaTrigger: 'DevOps',

  // Commerce / CRM
  shopify: 'Commerce', shopifyTrigger: 'Commerce',
  wooCommerce: 'Commerce', wooCommerceTrigger: 'Commerce',
  hubspot: 'Commerce', hubspotTrigger: 'Commerce',
  salesforce: 'Commerce', salesforceTrigger: 'Commerce',
  quickBooks: 'Commerce',
  microsoftDynamicsCrm: 'Commerce',
  microsoftEntra: 'Commerce',
  microsoftGraphSecurity: 'Commerce',
  microsoftToDo: 'Communication',
  youtube: 'Communication',

  // Transform / Utility
  set: 'Transform', code: 'Transform', langChainCode: 'Transform',
  function: 'Transform', functionItem: 'Transform',

  // Orchestration / Control
  webhook: 'Orchestration', manualTrigger: 'Orchestration',
  scheduleTrigger: 'Orchestration', cron: 'Orchestration',
  workflowTrigger: 'Orchestration', n8n: 'Orchestration',

  // InSuite
  twinQuery: 'InSuite', twinWrite: 'InSuite',
  canvasTrigger: 'InSuite', decisionGate: 'InSuite',
  dataTable: 'InSuite',
  alert: 'InSuite', eventLog: 'InSuite', report: 'InSuite',
};

// ── Domain definitions ──
const CAPABILITY_DOMAINS = [
  {
    name: 'Communication',
    intent: 'Send, receive, and route messages across channels',
    description: 'Email, chat, messaging, social media, notifications',
    patterns: ['send_message', 'notification', 'email', 'chat', 'alert_user', 'broadcast'],
  },
  {
    name: 'DataStore',
    intent: 'Read, write, and manage persistent data',
    description: 'Databases, spreadsheets, tables, structured data storage',
    patterns: ['data_refresh', 'stale_data', 'crud', 'query', 'sync', 'backup', 'migration'],
  },
  {
    name: 'Streaming',
    intent: 'Publish, consume, and route real-time event streams',
    description: 'Message queues, event buses, pub/sub systems',
    patterns: ['event_stream', 'real_time', 'queue', 'publish', 'subscribe', 'pipeline'],
  },
  {
    name: 'CacheState',
    intent: 'Fast read/write of ephemeral or session state',
    description: 'In-memory caches, session stores, key-value lookups',
    patterns: ['cache', 'session', 'state', 'ttl', 'invalidation', 'lookup'],
  },
  {
    name: 'FileStorage',
    intent: 'Store, retrieve, and manage files and documents',
    description: 'Cloud drives, object storage, file sharing, document management',
    patterns: ['upload', 'download', 'file_sync', 'document', 'attachment', 'archive'],
  },
  {
    name: 'Analytics',
    intent: 'Query and aggregate data for analysis and reporting',
    description: 'Data warehouses, BI tools, large-scale analytics',
    patterns: ['aggregate', 'report', 'metrics', 'trend', 'warehouse', 'olap'],
  },
  {
    name: 'DevOps',
    intent: 'Manage code, issues, deployments, and development workflows',
    description: 'Git repos, issue trackers, CI/CD, project management',
    patterns: ['deploy', 'issue', 'commit', 'pull_request', 'sprint', 'release'],
  },
  {
    name: 'Commerce',
    intent: 'Manage customers, orders, products, and business operations',
    description: 'CRM, e-commerce, invoicing, customer data platforms',
    patterns: ['order', 'customer', 'invoice', 'product', 'lead', 'deal', 'pipeline'],
  },
  {
    name: 'Transform',
    intent: 'Reshape, filter, enrich, and convert data between steps',
    description: 'Data manipulation, format conversion, ETL operations',
    patterns: ['filter', 'map', 'reduce', 'convert', 'enrich', 'clean', 'deduplicate'],
  },
  {
    name: 'Orchestration',
    intent: 'Control workflow execution, timing, and routing',
    description: 'Triggers, scheduling, branching, loops, error handling',
    patterns: ['schedule', 'branch', 'loop', 'wait', 'retry', 'webhook', 'condition'],
  },
  {
    name: 'InSuite',
    intent: 'Operate on the digital twin, canvas organism, and native platform capabilities',
    description: 'Twin queries, twin writes, organism triggers, decision gates, native storage, alerts, audit',
    patterns: ['twin', 'organism', 'health', 'drift', 'anomaly', 'audit', 'gate', 'canvas'],
  },
];

// ============================================================================
// SIDE-EFFECT CLASSIFICATION
// ============================================================================

function classifySideEffect(opName: string, nodeName: string): ParsedAction['sideEffect'] {
  const op = opName.toLowerCase();
  if (/^(delete|remove|clear|purge|drop)/.test(op)) return 'delete';
  if (/^(create|insert|add|append|update|upsert|set|write|send|publish|push|tag|annotate|flag)/.test(op)) return 'write';
  if (/^(notify|alert|acknowledge|resolve)/.test(op)) return 'notify';
  if (/^(get|list|search|query|read|scan|export|find|check|getAll)/.test(op)) return 'read';
  // Triggers are their own side-effect type
  if (nodeName.toLowerCase().includes('trigger') || /trigger/i.test(op)) return 'trigger';
  return 'mixed';
}

function classifyComplexity(opName: string, hasResource: boolean): number {
  const op = opName.toLowerCase();
  if (['get', 'list', 'getAll', 'check', 'listTables'].includes(op)) return 1;
  if (['create', 'insert', 'delete', 'update', 'set'].includes(op)) return 2;
  if (['upsert', 'search', 'query', 'export'].includes(op)) return 3;
  if (['scan', 'aggregate', 'migrate'].includes(op)) return 4;
  return hasResource ? 2 : 1;
}

// ============================================================================
// NODE PARSER — Extracts structured data from INodeTypeDescription
// ============================================================================

const IN_SUITE_NAMES = new Set([
  'twinQuery', 'twinWrite', 'canvasTrigger', 'decisionGate',
  'dataTable', 'alert', 'eventLog', 'report',
]);

const OPERATION_PROP_NAMES = ['operation', 'action', 'method', 'reportType', 'gateType'];
const TRIGGER_PROP_NAMES = ['triggerType', 'triggerOn', 'event', 'events', 'mode', 'type'];

export function parseNode(node: INodeTypeDescription): ParsedNode {
  const isTrigger = node.group?.includes('trigger') ?? false;
  const isInSuite = IN_SUITE_NAMES.has(node.name);
  const version = Array.isArray(node.version) ? node.version[node.version.length - 1] : node.version;
  const credentialType = node.credentials?.[0]?.name || null;
  const patterns = node.codex?.alias || [];
  const domain = DOMAIN_MAP[node.name] || guessDomain(node);

  let category: ParsedNode['category'] = 'external';
  if (isInSuite) category = 'insuite';
  else if (isTrigger) category = 'trigger';
  else if (['Transform', 'Orchestration'].includes(domain)) category = 'transform';

  const actions = isTrigger
    ? parseTriggerActions(node)
    : parseNodeActions(node);

  return {
    name: node.name,
    displayName: node.displayName,
    description: node.description,
    domain, category, isInSuite, isTrigger, version,
    credentialType, patterns, actions,
  };
}

function guessDomain(node: INodeTypeDescription): string {
  // Try codex categories
  const cats = node.codex?.categories || [];
  if (cats.includes('Communication')) return 'Communication';
  if (cats.includes('Data & Storage')) return 'DataStore';
  if (cats.includes('Development')) return 'DevOps';
  if (cats.includes('Sales')) return 'Commerce';
  if (cats.includes('Marketing')) return 'Commerce';
  if (cats.includes('Finance & Accounting')) return 'Commerce';
  if (cats.includes('Productivity')) return 'Communication';
  if (cats.includes('AI')) return 'Transform';
  // By group
  if (node.group?.includes('trigger')) return 'Orchestration';
  return 'Transform'; // default fallback
}

// ── Parse standard action nodes ──
function parseNodeActions(node: INodeTypeDescription): ParsedAction[] {
  if (!node.properties?.length) return [];
  const actions: ParsedAction[] = [];

  const resourceProp = node.properties.find((p: any) => p.name === 'resource' && p.type === 'options');

  if (resourceProp?.options) {
    // Multi-resource node (e.g., Gmail with message/draft/label resources)
    for (const rOpt of resourceProp.options) {
      if (typeof rOpt !== 'object' || !('value' in rOpt)) continue;
      const resourceValue = rOpt.value as string;
      const resourceName = (rOpt.name || resourceValue) as string;

      // Find operation prop scoped to this resource
      const opProp = node.properties.find((p: any) =>
        OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options' &&
        p.displayOptions?.show?.resource?.includes(resourceValue));

      if (!opProp?.options) continue;

      for (const op of opProp.options) {
        if (typeof op !== 'object' || !('value' in op)) continue;
        const opValue = op.value as string;
        actions.push({
          actionId: `${node.name}__${resourceValue}__${opValue}`,
          name: opValue,
          displayName: (op.action || op.name || `${opValue} ${resourceName}`) as string,
          type: 'action',
          intent: (op.description || `${opValue} a ${resourceName}`) as string,
          resource: resourceValue,
          sideEffect: classifySideEffect(opValue, node.name),
          complexity: classifyComplexity(opValue, true),
        });
      }
    }
  } else {
    // Single-resource node — look for operation/action/method/reportType/gateType
    const opProp = node.properties.find((p: any) =>
      OPERATION_PROP_NAMES.includes(p.name) && p.type === 'options');

    if (opProp?.options) {
      for (const op of opProp.options) {
        if (typeof op !== 'object' || !('value' in op)) continue;
        const opValue = op.value as string;
        actions.push({
          actionId: `${node.name}__${opValue}`,
          name: opValue,
          displayName: (op.action || op.name || opValue) as string,
          type: 'action',
          intent: (op.description || opValue) as string,
          resource: null,
          sideEffect: classifySideEffect(opValue, node.name),
          complexity: classifyComplexity(opValue, false),
        });
      }
    }
  }

  // If we found nothing, create a single generic action
  if (actions.length === 0) {
    actions.push({
      actionId: `${node.name}__execute`,
      name: 'execute',
      displayName: node.displayName,
      type: 'action',
      intent: node.description,
      resource: null,
      sideEffect: 'mixed',
      complexity: 2,
    });
  }

  return actions;
}

// ── Parse trigger nodes ──
function parseTriggerActions(node: INodeTypeDescription): ParsedAction[] {
  if (!node.properties?.length) {
    return [{
      actionId: `${node.name}__trigger`,
      name: 'trigger',
      displayName: node.displayName,
      type: 'trigger',
      intent: node.description,
      resource: null,
      sideEffect: 'trigger',
      complexity: 1,
    }];
  }

  const actions: ParsedAction[] = [];

  // Find trigger type / event props
  const triggerProp = node.properties.find((p: any) =>
    TRIGGER_PROP_NAMES.includes(p.name) && (p.type === 'options' || p.type === 'multiOptions'));

  if (triggerProp?.options) {
    for (const opt of triggerProp.options) {
      if (typeof opt !== 'object' || !('value' in opt)) continue;
      const val = opt.value as string;
      actions.push({
        actionId: `${node.name}__${val}`,
        name: val,
        displayName: (opt.name || val) as string,
        type: 'trigger',
        intent: (opt.description || `Trigger on ${val}`) as string,
        resource: null,
        sideEffect: 'trigger',
        complexity: 1,
      });
    }
  }

  if (actions.length === 0) {
    actions.push({
      actionId: `${node.name}__trigger`,
      name: 'trigger',
      displayName: node.displayName,
      type: 'trigger',
      intent: node.description,
      resource: null,
      sideEffect: 'trigger',
      complexity: 1,
    });
  }

  return actions;
}

// ============================================================================
// SIGNATURE GENERATION — Derives solves/requires/produces from action metadata
// ============================================================================

function generateSignature(action: ParsedAction, node: ParsedNode): {
  sigId: string;
  solves: string[];
  requires: string[];
  produces: string[];
} {
  const solves: string[] = [];
  const requires: string[] = [];
  const produces: string[] = [];

  // Derive from side effect
  if (action.sideEffect === 'read') {
    solves.push('data_retrieval', 'query');
    produces.push('data_records', 'query_result');
  }
  if (action.sideEffect === 'write') {
    solves.push('data_persistence', 'data_update');
    requires.push('input_data');
    produces.push('confirmation', 'updated_record');
  }
  if (action.sideEffect === 'delete') {
    solves.push('data_cleanup', 'removal');
    requires.push('record_id');
    produces.push('deletion_confirmation');
  }
  if (action.sideEffect === 'notify') {
    solves.push('notification', 'alert_delivery');
    requires.push('message_content', 'recipient');
    produces.push('delivery_status');
  }
  if (action.sideEffect === 'trigger') {
    solves.push('event_detection', 'workflow_initiation');
    produces.push('event_payload', 'trigger_data');
  }

  // Derive from domain
  if (node.domain === 'Communication') solves.push('messaging');
  if (node.domain === 'DataStore') solves.push('data_access');
  if (node.domain === 'Streaming') solves.push('event_streaming');
  if (node.domain === 'InSuite') solves.push('organism_operation');

  // Derive from patterns
  for (const p of node.patterns) {
    if (!solves.includes(p)) solves.push(p);
  }

  // Credentials = requires
  if (node.credentialType) requires.push(`credential:${node.credentialType}`);

  return {
    sigId: `sig__${action.actionId}`,
    solves: [...new Set(solves)],
    requires: [...new Set(requires)],
    produces: [...new Set(produces)],
  };
}

// ============================================================================
// CYPHER GENERATION — Builds the materialization queries
// ============================================================================

function buildMaterializationOps(
  domains: typeof CAPABILITY_DOMAINS,
  parsedNodes: ParsedNode[],
): Array<{ cypher: string; params?: Record<string, any> }> {
  const ops: Array<{ cypher: string; params?: Record<string, any> }> = [];

  // 1. Merge domains
  for (const d of domains) {
    ops.push({
      cypher: `
        MERGE (cd:CapabilityDomain { name: $name })
        SET cd.intent = $intent,
            cd.description = $description,
            cd.patterns = $patterns,
            cd.updatedAt = datetime()
      `,
      params: { name: d.name, intent: d.intent, description: d.description, patterns: d.patterns },
    });
  }

  // 2. For each parsed node → MERGE NodeCapability + actions + signatures
  for (const pn of parsedNodes) {
    // Merge NodeCapability
    ops.push({
      cypher: `
        MERGE (nc:NodeCapability { name: $name })
        SET nc.displayName = $displayName,
            nc.description = $description,
            nc.domain = $domain,
            nc.category = $category,
            nc.isInSuite = $isInSuite,
            nc.isTrigger = $isTrigger,
            nc.version = $version,
            nc.credentialType = $credentialType,
            nc.patterns = $patterns,
            nc.actionCount = $actionCount,
            nc.updatedAt = datetime()
        WITH nc
        MATCH (cd:CapabilityDomain { name: $domain })
        MERGE (cd)-[:HAS_NODE]->(nc)
      `,
      params: {
        name: pn.name, displayName: pn.displayName, description: pn.description,
        domain: pn.domain, category: pn.category, isInSuite: pn.isInSuite,
        isTrigger: pn.isTrigger, version: pn.version,
        credentialType: pn.credentialType, patterns: pn.patterns,
        actionCount: pn.actions.length,
      },
    });

    // Merge each action + signature
    for (const action of pn.actions) {
      const sig = generateSignature(action, pn);

      ops.push({
        cypher: `
          MERGE (na:NodeAction { actionId: $actionId })
          SET na.name = $name,
              na.displayName = $displayName,
              na.type = $type,
              na.intent = $intent,
              na.resource = $resource,
              na.sideEffect = $sideEffect,
              na.complexity = $complexity,
              na.nodeName = $nodeName,
              na.domain = $domain,
              na.updatedAt = datetime()
          WITH na
          MATCH (nc:NodeCapability { name: $nodeName })
          MERGE (nc)-[:HAS_ACTION]->(na)
          WITH na
          MERGE (asig:ActionSignature { sigId: $sigId })
          SET asig.solves = $solves,
              asig.requires = $requires,
              asig.produces = $produces,
              asig.updatedAt = datetime()
          MERGE (na)-[:HAS_SIGNATURE]->(asig)
        `,
        params: {
          actionId: action.actionId, name: action.name,
          displayName: action.displayName, type: action.type,
          intent: action.intent, resource: action.resource || '',
          sideEffect: action.sideEffect, complexity: action.complexity,
          nodeName: pn.name, domain: pn.domain,
          sigId: sig.sigId, solves: sig.solves,
          requires: sig.requires, produces: sig.produces,
        },
      });
    }
  }

  return ops;
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Index all capabilities from node definitions into Neo4j.
 * Call once on deploy or when node definitions change.
 * Idempotent — uses MERGE, safe to re-run.
 */
export async function indexCapabilities(): Promise<{
  domains: number;
  nodes: number;
  actions: number;
  signatures: number;
  durationMs: number;
}> {
  const start = Date.now();

  // 1. Load all node definitions
  let allNodes: INodeTypeDescription[] = [];
  try {
    const mod = await import('@/lib/nodes');
    allNodes = mod.allNodes || mod.appNodes || [];
  } catch (e: any) {
    logger.error({ err: e.message }, 'Failed to load node definitions for capability indexing');
    throw new Error(`Node definitions import failed: ${e.message}`);
  }

  logger.info({ nodeCount: allNodes.length }, '🧬 Capability Indexer: parsing node definitions...');

  // 2. Parse every node
  const parsedNodes = allNodes.map(parseNode);

  // 3. Count
  const totalActions = parsedNodes.reduce((s, n) => s + n.actions.length, 0);
  const totalSignatures = totalActions; // 1:1 for now

  logger.info({
    nodes: parsedNodes.length,
    actions: totalActions,
    domains: CAPABILITY_DOMAINS.length,
  }, '🧬 Parsed. Materializing to Neo4j...');

  // 4. Build Cypher operations
  const ops = buildMaterializationOps(CAPABILITY_DOMAINS, parsedNodes);

  // 5. Execute in batches (Neo4j transactions have limits)
  const BATCH_SIZE = 50;
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const batch = ops.slice(i, i + BATCH_SIZE);
    await neo4jTransaction(batch);
  }

  const durationMs = Date.now() - start;

  logger.info({
    domains: CAPABILITY_DOMAINS.length,
    nodes: parsedNodes.length,
    actions: totalActions,
    durationMs,
  }, '🧬 Capability Organism indexed successfully');

  return {
    domains: CAPABILITY_DOMAINS.length,
    nodes: parsedNodes.length,
    actions: totalActions,
    signatures: totalSignatures,
    durationMs,
  };
}

/**
 * Query capabilities relevant to a pattern or intent.
 * This is what the AI calls during DISCOVERY phase.
 *
 * @param intent - what the AI is trying to accomplish
 * @returns relevant actions, pre-filtered by graph traversal
 */
export async function discoverCapabilities(intent: string): Promise<{
  domains: Array<{ name: string; intent: string; nodeCount: number }>;
  actions: Array<{
    actionId: string;
    displayName: string;
    intent: string;
    nodeName: string;
    nodeDisplayName: string;
    domain: string;
    type: string;
    sideEffect: string;
    complexity: number;
    solves: string[];
    requires: string[];
    produces: string[];
  }>;
}> {
  // Step 1: Full-text search on actions (fuzzy match on intent)
  const searchResults = await neo4jQuery<any>(`
    CALL db.index.fulltext.queryNodes('capability_search', $intent)
    YIELD node, score
    WHERE score > 0.5
    WITH node AS na, score
    ORDER BY score DESC
    LIMIT 20
    MATCH (nc:NodeCapability)-[:HAS_ACTION]->(na)
    MATCH (na)-[:HAS_SIGNATURE]->(sig:ActionSignature)
    MATCH (cd:CapabilityDomain)-[:HAS_NODE]->(nc)
    RETURN
      na.actionId AS actionId,
      na.displayName AS displayName,
      na.intent AS intent,
      nc.name AS nodeName,
      nc.displayName AS nodeDisplayName,
      cd.name AS domain,
      na.type AS type,
      na.sideEffect AS sideEffect,
      na.complexity AS complexity,
      sig.solves AS solves,
      sig.requires AS requires,
      sig.produces AS produces,
      score
    ORDER BY score DESC
  `, { intent }, 'READ');

  // Step 2: Also match by pattern keywords on domains
  const words = intent.toLowerCase().split(/\s+/).filter(w => w.length > 2);
  const domainResults = await neo4jQuery<any>(`
    MATCH (cd:CapabilityDomain)
    WHERE any(w IN $words WHERE
      any(p IN cd.patterns WHERE p CONTAINS w) OR
      toLower(cd.intent) CONTAINS w OR
      toLower(cd.description) CONTAINS w
    )
    OPTIONAL MATCH (cd)-[:HAS_NODE]->(nc:NodeCapability)
    RETURN cd.name AS name, cd.intent AS intent, count(nc) AS nodeCount
    ORDER BY nodeCount DESC
  `, { words }, 'READ');

  return {
    domains: domainResults,
    actions: searchResults,
  };
}

/**
 * Get actions by domain — for when AI has already narrowed to a domain.
 */
export async function getActionsByDomain(domainName: string, options?: {
  sideEffect?: string;
  type?: 'action' | 'trigger';
  limit?: number;
}): Promise<Array<{
  actionId: string;
  displayName: string;
  intent: string;
  nodeName: string;
  nodeDisplayName: string;
  nodeDescription: string;
  isInSuite: boolean;
  type: string;
  sideEffect: string;
  complexity: number;
}>> {
  let whereClause = '';
  const params: Record<string, any> = { domain: domainName };

  if (options?.sideEffect) {
    whereClause += ' AND na.sideEffect = $sideEffect';
    params.sideEffect = options.sideEffect;
  }
  if (options?.type) {
    whereClause += ' AND na.type = $type';
    params.type = options.type;
  }

  const limit = options?.limit || 50;

  return neo4jQuery(`
    MATCH (cd:CapabilityDomain { name: $domain })-[:HAS_NODE]->(nc)-[:HAS_ACTION]->(na)
    WHERE true ${whereClause}
    RETURN na.actionId AS actionId, na.displayName AS displayName,
           na.intent AS intent, nc.name AS nodeName,
           nc.displayName AS nodeDisplayName,
           nc.description AS nodeDescription,
           nc.isInSuite AS isInSuite,
           na.type AS type, na.sideEffect AS sideEffect,
           na.complexity AS complexity
    ORDER BY na.complexity ASC
    LIMIT ${limit}
  `, params, 'READ');
}

/**
 * Get full capability graph stats.
 */
export async function getCapabilityStats(): Promise<{
  domains: number;
  nodes: number;
  actions: number;
  signatures: number;
  byDomain: Record<string, { nodes: number; actions: number }>;
}> {
  const stats = await neo4jQuery<any>(`
    MATCH (cd:CapabilityDomain)
    OPTIONAL MATCH (cd)-[:HAS_NODE]->(nc:NodeCapability)
    OPTIONAL MATCH (nc)-[:HAS_ACTION]->(na:NodeAction)
    WITH cd.name AS domain, count(DISTINCT nc) AS nodes, count(DISTINCT na) AS actions
    RETURN domain, nodes, actions
    ORDER BY actions DESC
  `, {}, 'READ');

  const byDomain: Record<string, { nodes: number; actions: number }> = {};
  let totalNodes = 0, totalActions = 0;

  for (const row of stats) {
    byDomain[row.domain] = { nodes: row.nodes, actions: row.actions };
    totalNodes += row.nodes;
    totalActions += row.actions;
  }

  const sigCount = await neo4jQuery<any>(
    'MATCH (s:ActionSignature) RETURN count(s) AS c', {}, 'READ');

  return {
    domains: stats.length,
    nodes: totalNodes,
    actions: totalActions,
    signatures: sigCount[0]?.c || 0,
    byDomain,
  };
}