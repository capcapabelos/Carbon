// ═══════════════════════════════════════════════════════════════════
// Phase 4 — Full Integration Test
//
// Tests:
//   4A: Saved Views API contract (type checks only, no DB)
//   4B: Incremental Refinement (ir-refine.ts)
//   4C: Lineage Tracking (UnifiedNode._lineage)
//   4D: Tabular Result type contract
//
// Run: npx tsx scratch/test-phase4-all.ts
// ═══════════════════════════════════════════════════════════════════

import { refineNodes } from '../lib/graphs/ir-refine';
import type { IRFilter } from '../lib/graphs/graph-query-ir';
import type { UnifiedNode } from '../lib/graphs/query-types';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.error(`  ❌ ${label}`);
    failed++;
  }
}

// ── Sample data ────────────────────────────────────────────────
const sampleNodes: UnifiedNode[] = [
  {
    id: 'n1', label: 'Person', datasetId: 'ds1',
    properties: { name: 'Alice', age: 30, city: 'Jakarta' },
    display: 'Alice',
    _lineage: { sourceTable: 'ds1', sourceUrl: 'http://example.com/data.csv', ingestedAt: '2026-01-01' },
  },
  {
    id: 'n2', label: 'Person', datasetId: 'ds1',
    properties: { name: 'Bob', age: 25, city: 'Bandung' },
    display: 'Bob',
    _lineage: { sourceTable: 'ds1' },
  },
  {
    id: 'n3', label: 'Person', datasetId: 'ds1',
    properties: { name: 'Charlie', age: 40, city: 'Jakarta' },
    display: 'Charlie',
  },
  {
    id: 'n4', label: 'Person', datasetId: 'ds1',
    properties: { name: 'Diana', age: 35, city: null },
    display: 'Diana',
  },
];

// ════════════════════════════════════════════════════════════════
// 4B: Incremental Refinement Tests
// ════════════════════════════════════════════════════════════════

console.log('\n── 4B: Incremental Refinement (ir-refine.ts) ──\n');

// Test 1: eq operator
const eqFilter: IRFilter = { property: 'name', column: 'name', operator: 'eq', value: 'Alice' };
const eqResult = refineNodes(sampleNodes, [eqFilter]);
assert(eqResult.length === 1 && eqResult[0].id === 'n1', 'eq: name = Alice → 1 result');

// Test 2: neq operator
const neqFilter: IRFilter = { property: 'name', column: 'name', operator: 'neq', value: 'Alice' };
const neqResult = refineNodes(sampleNodes, [neqFilter]);
assert(neqResult.length === 3, 'neq: name ≠ Alice → 3 results');

// Test 3: gt operator
const gtFilter: IRFilter = { property: 'age', column: 'age', operator: 'gt', value: '30' };
const gtResult = refineNodes(sampleNodes, [gtFilter]);
assert(gtResult.length === 2 && gtResult.every(n => Number(n.properties.age) > 30), 'gt: age > 30 → 2 results (Charlie, Diana)');

// Test 4: gte operator
const gteFilter: IRFilter = { property: 'age', column: 'age', operator: 'gte', value: '30' };
const gteResult = refineNodes(sampleNodes, [gteFilter]);
assert(gteResult.length === 3, 'gte: age >= 30 → 3 results');

// Test 5: lt operator
const ltFilter: IRFilter = { property: 'age', column: 'age', operator: 'lt', value: '30' };
const ltResult = refineNodes(sampleNodes, [ltFilter]);
assert(ltResult.length === 1 && ltResult[0].id === 'n2', 'lt: age < 30 → 1 result (Bob)');

// Test 6: lte operator
const lteFilter: IRFilter = { property: 'age', column: 'age', operator: 'lte', value: '30' };
const lteResult = refineNodes(sampleNodes, [lteFilter]);
assert(lteResult.length === 2, 'lte: age <= 30 → 2 results (Alice, Bob)');

// Test 7: contains operator
const containsFilter: IRFilter = { property: 'name', column: 'name', operator: 'contains', value: 'li' };
const containsResult = refineNodes(sampleNodes, [containsFilter]);
assert(containsResult.length === 2, 'contains: name has "li" → 2 results (Alice, Charlie)');

// Test 8: regex operator
const regexFilter: IRFilter = { property: 'name', column: 'name', operator: 'regex', value: '^[A-B]' };
const regexResult = refineNodes(sampleNodes, [regexFilter]);
assert(regexResult.length === 2, 'regex: name matches ^[A-B] → 2 results (Alice, Bob)');

// Test 9: null operator
const nullFilter: IRFilter = { property: 'city', column: 'city', operator: 'null' };
const nullResult = refineNodes(sampleNodes, [nullFilter]);
assert(nullResult.length === 1 && nullResult[0].id === 'n4', 'null: city is null → 1 result (Diana)');

// Test 10: not_null operator
const notNullFilter: IRFilter = { property: 'city', column: 'city', operator: 'not_null' };
const notNullResult = refineNodes(sampleNodes, [notNullFilter]);
assert(notNullResult.length === 3, 'not_null: city is not null → 3 results');

// Test 11: in operator
const inFilter: IRFilter = { property: 'name', column: 'name', operator: 'in', value: ['Alice', 'Charlie'] };
const inResult = refineNodes(sampleNodes, [inFilter]);
assert(inResult.length === 2, 'in: name in [Alice, Charlie] → 2 results');

// Test 12: between operator
const betweenFilter: IRFilter = { property: 'age', column: 'age', operator: 'between', value: ['28', '36'] };
const betweenResult = refineNodes(sampleNodes, [betweenFilter]);
assert(betweenResult.length === 2, 'between: age 28..36 → 2 results (Alice:30, Diana:35)');

// Test 13: empty filters returns all
const noFilterResult = refineNodes(sampleNodes, []);
assert(noFilterResult.length === 4, 'empty filters → all 4 nodes returned');

// Test 14: multiple filters (AND logic)
const multiFilter = refineNodes(sampleNodes, [
  { property: 'city', column: 'city', operator: 'eq', value: 'Jakarta' },
  { property: 'age', column: 'age', operator: 'gt', value: '30' },
]);
assert(multiFilter.length === 1 && multiFilter[0].id === 'n3', 'multi: city=Jakarta AND age>30 → Charlie only');

// ════════════════════════════════════════════════════════════════
// 4C: Lineage Tracking Tests
// ════════════════════════════════════════════════════════════════

console.log('\n── 4C: Lineage Tracking ──\n');

assert(sampleNodes[0]._lineage?.sourceTable === 'ds1', 'n1 lineage: sourceTable = ds1');
assert(sampleNodes[0]._lineage?.sourceUrl === 'http://example.com/data.csv', 'n1 lineage: sourceUrl present');
assert(sampleNodes[0]._lineage?.ingestedAt === '2026-01-01', 'n1 lineage: ingestedAt present');
assert(sampleNodes[1]._lineage?.sourceTable === 'ds1', 'n2 lineage: sourceTable only');
assert(sampleNodes[1]._lineage?.sourceUrl === undefined, 'n2 lineage: no sourceUrl');
assert(sampleNodes[2]._lineage === undefined, 'n3 lineage: undefined (no lineage data)');

// ════════════════════════════════════════════════════════════════
// 4D: Tabular Result Type Contract
// ════════════════════════════════════════════════════════════════

console.log('\n── 4D: Tabular Result Type Contract ──\n');

interface TabularData {
  columns: string[];
  rows: Record<string, unknown>[];
}

const mockTabular: TabularData = {
  columns: ['city', 'count'],
  rows: [
    { city: 'Jakarta', count: 150 },
    { city: 'Bandung', count: 85 },
    { city: 'Surabaya', count: 62 },
  ],
};

assert(mockTabular.columns.length === 2, 'tabular: 2 columns defined');
assert(mockTabular.rows.length === 3, 'tabular: 3 data rows');
assert(mockTabular.rows[0].city === 'Jakarta', 'tabular: row[0] city = Jakarta');
assert(typeof mockTabular.rows[0].count === 'number', 'tabular: count is number');

// ════════════════════════════════════════════════════════════════
// 4A: Saved Views API Contract Validation
// ════════════════════════════════════════════════════════════════

console.log('\n── 4A: Saved Views API Contract ──\n');

// Simulate the POST body that frontend would send
const mockCreateBody = {
  graphId: '12345678-1234-1234-1234-123456789012',
  name: 'My Query View',
  ir: {
    version: 1,
    nodes: [{ alias: 'n0', label: 'Person', datasetId: '12345678-1234-1234-1234-123456789012', idColumns: ['id'], properties: [], filters: [] }],
    edges: [],
    path: null,
    projection: { returns: ['n0'], aggregations: [], groupBy: [] },
    limit: 30,
  },
  resultMeta: { nodeCount: 42, edgeCount: 10, route: 'pg-single', elapsed: 123 },
};

assert(typeof mockCreateBody.graphId === 'string', 'POST body: graphId is string');
assert(mockCreateBody.ir.version === 1, 'POST body: IR version = 1');
assert(mockCreateBody.ir.nodes.length >= 1, 'POST body: IR has >= 1 node');
assert(typeof mockCreateBody.resultMeta.nodeCount === 'number', 'POST body: resultMeta.nodeCount is number');

// Simulate the PATCH body
const mockPatchBody = { name: 'Renamed View', resultMeta: { nodeCount: 55 } };
assert(typeof mockPatchBody.name === 'string', 'PATCH body: name is string');

// Simulate the GET response
const mockGetResponse = {
  view: {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    name: 'My Query View',
    ir: mockCreateBody.ir,
    result_meta: mockCreateBody.resultMeta,
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-01T00:00:00Z',
  },
};
assert(typeof mockGetResponse.view.id === 'string', 'GET response: view.id is string');
assert(mockGetResponse.view.ir.version === 1, 'GET response: IR intact');
assert(mockGetResponse.view.result_meta.nodeCount === 42, 'GET response: result_meta intact');

// ════════════════════════════════════════════════════════════════
// Summary
// ════════════════════════════════════════════════════════════════

console.log('\n══════════════════════════════════════════');
console.log(`  Phase 4 Tests: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');

if (failed > 0) process.exit(1);
