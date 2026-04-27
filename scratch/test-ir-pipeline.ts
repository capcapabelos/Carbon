// scratch/test-ir-pipeline.ts
// ═══════════════════════════════════════════════════════════════════
// Unit test for the Phase 1 IR pipeline:
//   chips → IR → SQL roundtrip
//   chips → IR → Cypher roundtrip
//   IR Planner routing decisions
//   IR Validator against mock catalog
// ═══════════════════════════════════════════════════════════════════

import { compileChipsToIR } from '../lib/graphs/ir-compiler-chips';
import { lowerIRToCypher } from '../lib/graphs/ir-lowering-cypher';
import { lowerNodeToSQL } from '../lib/graphs/ir-lowering-sql';
import { planIR } from '../lib/graphs/ir-planner';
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
  id: 'cat-1',
  graphId: 'graph-1',
  version: 1,
  status: 'valid',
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
      cardinality: 'N:1',
      properties: [],
    },
  ],
  diagnostics: [],
};

// ── Tests ───────────────────────────────────────────────────────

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

// ── Test 1: Single node, string filter → IR → SQL ───────────────

console.log('\n━━━ Test 1: Single node (string filter) → IR → SQL');
{
  const chips: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'name', propName: 'name', value: 'John' },
  }];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 20);
  assert(ir.version === 1, 'IR version is 1');
  assert(ir.nodes.length === 1, 'IR has 1 node');
  assert(ir.nodes[0].label === 'Person', 'Node label is Person');
  assert(ir.nodes[0].filters.length === 1, 'Node has 1 filter');
  assert(ir.nodes[0].filters[0].operator === 'contains', 'String filter defaults to contains');
  assert(ir.limit === 20, 'Limit is 20');

  const { sql, params } = lowerNodeToSQL(ir.nodes[0], ir.limit);
  assert(sql.includes("ILIKE"), 'SQL uses ILIKE for string contains');
  assert(params.length === 3, 'SQL has 3 params (datasetId, value, limit)');
  console.log(`  📋 SQL: ${sql}`);
}

// ── Test 2: Single node, numeric filter → IR → SQL ──────────────

console.log('\n━━━ Test 2: Single node (numeric filter) → IR → SQL');
{
  const chips: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'age', propName: 'age', value: '30' },
  }];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  assert(ir.nodes[0].filters[0].operator === 'eq', 'Numeric filter defaults to eq');

  const { sql } = lowerNodeToSQL(ir.nodes[0], ir.limit);
  assert(!sql.includes("ILIKE"), 'SQL does NOT use ILIKE for numeric');
  assert(sql.includes("= $2"), 'SQL uses exact match for numeric');
  console.log(`  📋 SQL: ${sql}`);
}

// ── Test 3: Single node, ID filter → IR → SQL ──────────────────

console.log('\n━━━ Test 3: Single node (ID filter) → IR → SQL');
{
  const chips: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'id', propName: 'id', value: 'user-123' },
  }];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 10);
  assert(ir.nodes[0].filters[0].operator === 'eq', 'ID filter defaults to eq');
  console.log(`  📋 SQL: ${lowerNodeToSQL(ir.nodes[0], ir.limit).sql}`);
}

// ── Test 4: Chain pattern → IR → Cypher ─────────────────────────

console.log('\n━━━ Test 4: Chain pattern → IR → Cypher');
{
  const chips: QueryChip[] = [
    { kind: 'node', label: 'Person', datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties,
      filter: { column: 'age', propName: 'age', value: '30' } },
    { kind: 'rel', label: 'WORKS_AT' },
    { kind: 'node', label: 'Company', datasetId: '33333333-3333-3333-3333-333333333333',
      idColumns: ['id'], properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true },
      ] },
  ];

  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  assert(ir.nodes.length === 2, 'IR has 2 nodes');
  assert(ir.edges.length === 1, 'IR has 1 edge');
  assert(ir.edges[0].label === 'WORKS_AT', 'Edge label is WORKS_AT');
  assert(ir.edges[0].fromColumn === 'company_id', 'Edge fromColumn resolved');

  const cypher = lowerIRToCypher(ir);
  assert(cypher.includes('MATCH'), 'Cypher has MATCH');
  assert(cypher.includes('WORKS_AT'), 'Cypher has WORKS_AT');
  assert(cypher.includes("= '30'"), 'Cypher uses exact match for numeric');
  console.log(`  📋 Cypher: ${cypher}`);
}

// ── Test 5: Variable-length path → IR → Cypher ─────────────────

console.log('\n━━━ Test 5: Variable-length path → IR → Cypher');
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
  assert(ir.path !== null, 'IR has path');
  assert(ir.path!.minDepth === 1, 'Path minDepth is 1');
  assert(ir.path!.maxDepth === 3, 'Path maxDepth is 3');

  const cypher = lowerIRToCypher(ir);
  assert(cypher.includes('*1..3'), 'Cypher has variable-length path');
  assert(cypher.includes('nodes(path)'), 'Cypher returns path nodes');
  console.log(`  📋 Cypher: ${cypher}`);
}

// ── Test 6: Planner routing decisions ───────────────────────────

console.log('\n━━━ Test 6: Planner routing decisions');
{
  // Single node → pg-single
  const chips1: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
  }];
  const ir1 = compileChipsToIR(chips1, mockEdgeLabels, 30);
  const plan1 = planIR(ir1);
  assert(plan1.route === 'pg-single', 'Single node → pg-single');

  // Chain with resolved edges → pg-chain
  const chips2: QueryChip[] = [
    { kind: 'node', label: 'Person', datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties },
    { kind: 'rel', label: 'WORKS_AT' },
    { kind: 'node', label: 'Company', datasetId: '33333333-3333-3333-3333-333333333333',
      idColumns: ['id'], properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true },
      ] },
  ];
  const ir2 = compileChipsToIR(chips2, mockEdgeLabels, 30);
  const plan2 = planIR(ir2);
  assert(plan2.route === 'pg-chain', 'Resolved chain → pg-chain');

  // Path → kuzu-guided
  const chips3: QueryChip[] = [
    { kind: 'node', label: 'Person', datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties },
    { kind: 'path', minDepth: 1, maxDepth: 3 },
    { kind: 'node', label: 'Company', datasetId: '33333333-3333-3333-3333-333333333333',
      idColumns: ['id'], properties: [
        { name: 'name', column: 'name', dataType: 'string', isId: false },
        { name: 'id', column: 'id', dataType: 'string', isId: true },
      ] },
  ];
  const ir3 = compileChipsToIR(chips3, mockEdgeLabels, 30);
  const plan3 = planIR(ir3);
  assert(plan3.route === 'kuzu-guided', 'Path → kuzu-guided');
}

// ── Test 7: IR Validator ────────────────────────────────────────

console.log('\n━━━ Test 7: IR Validator');
{
  // Valid IR
  const chips: QueryChip[] = [{
    kind: 'node', label: 'Person',
    datasetId: '11111111-1111-1111-1111-111111111111',
    idColumns: ['id'], properties: mockProperties,
    filter: { column: 'name', propName: 'name', value: 'John' },
  }];
  const ir = compileChipsToIR(chips, mockEdgeLabels, 30);
  const result = validateIR(ir, mockCatalog);
  assert(result.valid, 'Valid IR passes validation');
  assert(result.errors.length === 0, 'No errors');
}

// ── Test 8: All filter operators → SQL lowering ─────────────────

console.log('\n━━━ Test 8: Filter operator → SQL lowering');
{
  const operators = ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'contains', 'regex', 'null', 'not_null'] as const;
  
  for (const op of operators) {
    const chips: QueryChip[] = [{
      kind: 'node', label: 'Person',
      datasetId: '11111111-1111-1111-1111-111111111111',
      idColumns: ['id'], properties: mockProperties,
      filter: { column: 'name', propName: 'name', value: 'test', operator: op } as any,
    }];

    const ir = compileChipsToIR(chips, mockEdgeLabels, 10);
    const { sql, params } = lowerNodeToSQL(ir.nodes[0], ir.limit);
    assert(sql.length > 0, `${op} → produces valid SQL`);
  }
}

// ── Summary ─────────────────────────────────────────────────────

console.log(`\n${'═'.repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`${'═'.repeat(50)}`);

process.exit(failed > 0 ? 1 : 0);
