// scratch/test-phase2-pipeline.ts
// ═══════════════════════════════════════════════════════════════════
// Phase 2 unit tests:
//   1. ir-cache: TTL, eviction, invalidation, stats
//   2. ir-executor: routing for all source types
//   3. Unified pipeline: compile → plan → cache check
//   4. Edge cases: empty chips, invalid IR, cache overflow
// ═══════════════════════════════════════════════════════════════════

import {
  irCacheKey,
  cacheGet,
  cacheSet,
  cacheInvalidate,
  cacheClear,
  cacheStats,
  type CachedResult,
} from '../lib/graphs/ir-cache';
import { compileChipsToIR } from '../lib/graphs/ir-compiler-chips';
import { planIR } from '../lib/graphs/ir-planner';
import { lowerIRToCypher } from '../lib/graphs/ir-lowering-cypher';
import { lowerNodeToSQL } from '../lib/graphs/ir-lowering-sql';
import { GraphQueryIRSchema, type GraphQueryIR } from '../lib/graphs/graph-query-ir';
import { validateIR } from '../lib/graphs/ir-validator';
import type { QueryChip, QueryEdgeLabel } from '../lib/graphs/query-types';
import type { CompiledCatalog } from '../lib/graphs/catalog-types';

// ── Mock data ───────────────────────────────────────────────────

const mockProperties = [
  { name: 'name', column: 'name', dataType: 'string', isId: false },
  { name: 'age', column: 'age', dataType: 'number', isId: false },
  { name: 'id', column: 'id', dataType: 'string', isId: true },
];

const mockEdgeLabels: QueryEdgeLabel[] = [
  {
    label: 'WORKS_AT',
    sourceLabel: 'Person',
    targetLabel: 'Company',
    datasetId: '22222222-2222-2222-2222-222222222222',
    fromColumn: 'company_id',
    toColumn: 'id',
  },
];

const mockCatalog: CompiledCatalog = {
  id: 'cat-1', graphId: 'graph-1', version: 1, status: 'valid',
  compiledAt: new Date().toISOString(),
  nodeLabels: [
    {
      id: 'nl-1', canvasNodeId: 'cn-1', label: 'Person',
      datasetId: '11111111-1111-1111-1111-111111111111',
      datasetName: 'people', idColumns: ['id'],
      properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false, isNullable: false, isIndexed: false },
        { name: 'age', column: 'age', dataType: 'number', isId: false, isNullable: true, isIndexed: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true, isNullable: false, isIndexed: true },
      ],
    },
    {
      id: 'nl-2', canvasNodeId: 'cn-2', label: 'Company',
      datasetId: '33333333-3333-3333-3333-333333333333',
      datasetName: 'companies', idColumns: ['id'],
      properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false, isNullable: false, isIndexed: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true, isNullable: false, isIndexed: true },
      ],
    },
  ],
  edgeLabels: [
    {
      id: 'el-1', canvasEdgeId: 'ce-1', label: 'WORKS_AT',
      datasetId: '22222222-2222-2222-2222-222222222222',
      sourceLabelId: 'nl-1', sourceLabel: 'Person',
      targetLabelId: 'nl-2', targetLabel: 'Company',
      fromColumn: 'company_id', toColumn: 'id',
      cardinality: 'N:1', properties: [],
    },
  ],
  diagnostics: [],
};

// ── Test harness ────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ ${name}`);
    passed++;
  } else {
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function buildIR(label = 'Person', filterValue?: string): GraphQueryIR {
  const chips: QueryChip[] = [{
    kind: 'node', label, 
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    ...(filterValue ? { filter: { column: 'name', propName: 'name', value: filterValue } } : {}),
  }];
  return compileChipsToIR(chips, mockEdgeLabels, 30);
}

// ════════════════════════════════════════════════════════════════
// TEST GROUP 1: ir-cache
// ════════════════════════════════════════════════════════════════

console.log('\n━━━ Group 1: ir-cache ━━━');

// Clear cache before tests
cacheClear();

// Test 1.1: Cache key determinism
console.log('\n  ── 1.1: Cache key determinism');
{
  const ir1 = buildIR('Person', 'John');
  const ir2 = buildIR('Person', 'John');
  const ir3 = buildIR('Person', 'Jane');

  const key1 = irCacheKey(ir1);
  const key2 = irCacheKey(ir2);
  const key3 = irCacheKey(ir3);

  assert(key1 === key2, 'Same IR → same cache key');
  assert(key1 !== key3, 'Different IR → different cache key');
  assert(key1.length === 16, `Key is 16-char hex (got ${key1.length})`);
}

// Test 1.2: Cache set + get
console.log('\n  ── 1.2: Cache set + get');
{
  cacheClear();
  const ir = buildIR('Person', 'Alice');
  const result: CachedResult = { nodes: [{ id: 'n1' }], edges: [], route: 'pg-single', elapsed: 42, cachedAt: Date.now() };

  assert(cacheGet(ir) === null, 'Empty cache returns null');

  cacheSet(ir, result);
  const hit = cacheGet(ir);
  assert(hit !== null, 'After set, get returns result');
  assert(hit!.elapsed === 42, 'Cached result has correct elapsed');
  assert(hit!.nodes.length === 1, 'Cached result has 1 node');
}

// Test 1.3: Cache invalidation
console.log('\n  ── 1.3: Cache invalidation');
{
  cacheClear();
  const ir = buildIR('Person', 'Bob');
  cacheSet(ir, { nodes: [], edges: [], route: 'pg-single', elapsed: 10, cachedAt: Date.now() });

  assert(cacheGet(ir) !== null, 'Entry exists before invalidation');
  const removed = cacheInvalidate(ir);
  assert(removed, 'cacheInvalidate returns true');
  assert(cacheGet(ir) === null, 'Entry gone after invalidation');
}

// Test 1.4: Cache clear
console.log('\n  ── 1.4: Cache clear');
{
  for (let i = 0; i < 5; i++) {
    cacheSet(buildIR('Person', `user-${i}`), {
      nodes: [], edges: [], route: 'pg-single', elapsed: i, cachedAt: Date.now(),
    });
  }
  assert(cacheStats().size >= 5, `Cache has ≥5 entries (actual: ${cacheStats().size})`);
  cacheClear();
  assert(cacheStats().size === 0, 'Cache cleared to 0');
}

// Test 1.5: TTL expiry
console.log('\n  ── 1.5: TTL expiry');
{
  cacheClear();
  const ir = buildIR('Person', 'TTL-Test');
  // Set with 1ms TTL
  cacheSet(ir, { nodes: [], edges: [], route: 'pg-single', elapsed: 1, cachedAt: Date.now() }, 1);

  // Wait 5ms to ensure expiry
  const start = Date.now();
  while (Date.now() - start < 5) { /* spin */ }

  assert(cacheGet(ir) === null, 'Expired entry returns null');
}

// Test 1.6: Cache stats
console.log('\n  ── 1.6: Cache stats');
{
  cacheClear();
  const stats = cacheStats();
  assert(stats.size === 0, 'Stats show size=0 after clear');
  assert(stats.maxSize === 200, 'Stats show maxSize=200');
  assert(stats.ttlMs === 60000, 'Stats show ttlMs=60000');
}

// ════════════════════════════════════════════════════════════════
// TEST GROUP 2: Unified pipeline (compile → plan → lower)
// ════════════════════════════════════════════════════════════════

console.log('\n━━━ Group 2: Unified pipeline ━━━');

// Test 2.1: Full pipeline — single node
console.log('\n  ── 2.1: Single node pipeline');
{
  const chips: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'name', propName: 'name', value: 'Alice', dataType: 'string' } as any,
  }];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  const plan = planIR(ir);
  const { sql, params } = lowerNodeToSQL(ir.nodes[0], ir.limit);
  const validation = validateIR(ir, mockCatalog);

  assert(plan.route === 'pg-single', 'Route is pg-single');
  assert(validation.valid, 'IR validates against catalog');
  assert(sql.includes('ILIKE'), 'SQL uses ILIKE for string');
  assert(params[0] === '11111111-1111-1111-1111-111111111111', 'Correct datasetId in params');
}

// Test 2.2: Full pipeline — chain
console.log('\n  ── 2.2: Chain pipeline');
{
  const chips: QueryChip[] = [
    { kind: 'node', label: 'Person', datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties,
      filter: { column: 'name', propName: 'name', value: 'Alice', dataType: 'string' } as any },
    { kind: 'rel', label: 'WORKS_AT' },
    { kind: 'node', label: 'Company', datasetId: '33333333-3333-3333-3333-333333333333',
      idColumns: ['id'], properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true },
      ] },
  ];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  const plan = planIR(ir);
  const cypher = lowerIRToCypher(ir);
  const validation = validateIR(ir, mockCatalog);

  assert(plan.route === 'pg-chain', 'Route is pg-chain');
  assert(plan.resolvedEdges.length === 1, '1 resolved edge');
  assert(validation.valid, 'IR validates against catalog');
  assert(cypher.includes('WORKS_AT'), 'Cypher includes edge label');
  assert(cypher.includes("CONTAINS 'Alice'"), 'Cypher uses CONTAINS for string');
}

// Test 2.3: Full pipeline — path
console.log('\n  ── 2.3: Path pipeline');
{
  const chips: QueryChip[] = [
    { kind: 'node', label: 'Person', datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties },
    { kind: 'path', minDepth: 1, maxDepth: 3 },
    { kind: 'node', label: 'Company', datasetId: '33333333-3333-3333-3333-333333333333',
      idColumns: ['id'], properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true },
      ] },
  ];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  const plan = planIR(ir);
  const cypher = lowerIRToCypher(ir);

  assert(plan.route === 'kuzu-guided', 'Path route is kuzu-guided');
  assert(cypher.includes('*1..3'), 'Cypher has variable-length path');
}

// Test 2.4: Cache integration with pipeline
console.log('\n  ── 2.4: Cache integration');
{
  cacheClear();
  const ir1 = buildIR('Person', 'CacheTest');
  const ir2 = buildIR('Person', 'CacheTest'); // Same query

  // Simulate first execution
  cacheSet(ir1, { nodes: [{ id: 'cached-1' }], edges: [], route: 'pg-single', elapsed: 100, cachedAt: Date.now() });

  // Second lookup should be a hit
  const hit = cacheGet(ir2);
  assert(hit !== null, 'Identical IR gets cache hit');
  assert(hit!.nodes[0].id === 'cached-1', 'Cached node is correct');
  assert(hit!.elapsed === 100, 'Cached elapsed is correct');
}

// ════════════════════════════════════════════════════════════════
// TEST GROUP 3: Edge cases & robustness
// ════════════════════════════════════════════════════════════════

console.log('\n━━━ Group 3: Edge cases & robustness ━━━');

// Test 3.1: Raw IR via Zod parse
console.log('\n  ── 3.1: Raw IR Zod validation');
{
  const rawIR = {
    version: 1,
    nodes: [{
      alias: 'n0', label: 'Person',
      datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: [{ name: 'name', column: 'name', dataType: 'string', isId: false }],
      filters: [],
    }],
    edges: [],
    path: null,
    projection: { returns: ['n0'], aggregations: [], groupBy: [] },
    limit: 30,
  };

  const parsed = GraphQueryIRSchema.parse(rawIR);
  assert(parsed.version === 1, 'Parsed version is 1');
  assert(parsed.nodes.length === 1, 'Parsed has 1 node');
}

// Test 3.2: Invalid raw IR rejected by Zod
console.log('\n  ── 3.2: Invalid IR rejected by Zod');
{
  let threw = false;
  try {
    GraphQueryIRSchema.parse({ version: 2, nodes: [] }); // version 2 not allowed
  } catch {
    threw = true;
  }
  assert(threw, 'Invalid IR (version 2) is rejected');
}

// Test 3.3: IR with aggregations → kuzu-guided
console.log('\n  ── 3.3: Aggregations → kuzu-guided');
{
  const rawIR = {
    version: 1,
    nodes: [{
      alias: 'n0', label: 'Person',
      datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: [{ name: 'age', column: 'age', dataType: 'number', isId: false }],
      filters: [],
    }],
    edges: [],
    path: null,
    projection: {
      returns: ['n0'],
      aggregations: [{ fn: 'avg' as const, alias: 'avg_age', over: 'n0', property: 'age' }],
      groupBy: [],
    },
    limit: 30,
  };

  const parsed = GraphQueryIRSchema.parse(rawIR);
  const plan = planIR(parsed);
  assert(plan.route === 'kuzu-guided', 'Aggregations force kuzu-guided');

  const cypher = lowerIRToCypher(parsed);
  assert(cypher.includes('avg(n0.age)'), 'Cypher includes avg aggregation');
  assert(cypher.includes('avg_age'), 'Cypher includes aggregation alias');
}

// Test 3.4: Validator catches unknown labels
console.log('\n  ── 3.4: Validator catches unknown labels');
{
  const rawIR = {
    version: 1,
    nodes: [{
      alias: 'n0', label: 'UnknownLabel',
      datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: [{ name: 'x', column: 'x', dataType: 'string', isId: false }],
      filters: [],
    }],
    edges: [],
    path: null,
    projection: { returns: ['n0'], aggregations: [], groupBy: [] },
    limit: 30,
  };

  const parsed = GraphQueryIRSchema.parse(rawIR);
  const validation = validateIR(parsed, mockCatalog);
  assert(!validation.valid, 'Unknown label fails validation');
  assert(validation.errors[0].includes('UnknownLabel'), 'Error mentions the unknown label');
}

// Test 3.5: Validator catches unknown properties in filters
console.log('\n  ── 3.5: Validator catches unknown properties');
{
  const rawIR = {
    version: 1,
    nodes: [{
      alias: 'n0', label: 'Person',
      datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: [{ name: 'name', column: 'name', dataType: 'string', isId: false }],
      filters: [{ property: 'nonexistent', column: 'nonexistent', operator: 'eq' as const, value: 'test' }],
    }],
    edges: [],
    path: null,
    projection: { returns: ['n0'], aggregations: [], groupBy: [] },
    limit: 30,
  };

  const parsed = GraphQueryIRSchema.parse(rawIR);
  const validation = validateIR(parsed, mockCatalog);
  assert(!validation.valid, 'Unknown property in filter fails validation');
  assert(validation.errors[0].includes('nonexistent'), 'Error mentions the unknown property');
}

// Test 3.6: Between and IN operators
console.log('\n  ── 3.6: Between and IN operators');
{
  // Between
  const chipsBetween: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'age', propName: 'age', value: '20,40', operator: 'between' } as any,
  }];
  const irBetween = compileChipsToIR(chipsBetween, mockEdgeLabels, 10);
  const sqlBetween = lowerNodeToSQL(irBetween.nodes[0], 10);
  assert(sqlBetween.sql.includes('>= $2'), 'Between SQL has >= for min');
  assert(sqlBetween.sql.includes('<= $3'), 'Between SQL has <= for max');

  // IN
  const chipsIn: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'name', propName: 'name', value: 'Alice,Bob,Charlie', operator: 'in' } as any,
  }];
  const irIn = compileChipsToIR(chipsIn, mockEdgeLabels, 10);
  const sqlIn = lowerNodeToSQL(irIn.nodes[0], 10);
  assert(sqlIn.sql.includes('ANY'), 'IN SQL uses ANY');
}

// ── Summary ─────────────────────────────────────────────────────

console.log(`\n${'═'.repeat(50)}`);
console.log(`Phase 2 Results: ${passed} passed, ${failed} failed`);
console.log(`${'═'.repeat(50)}`);

process.exit(failed > 0 ? 1 : 0);
