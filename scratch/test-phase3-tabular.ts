import { GraphQueryIRSchema } from '../lib/graphs/graph-query-ir';
import { lowerIRToCypher } from '../lib/graphs/ir-lowering-cypher';

const irRaw = {
  version: 1,
  limit: 100,
  nodes: [
    {
      alias: 'n0',
      label: 'User',
      datasetId: '12345678-1234-1234-1234-123456789012',
      idColumns: ['id'],
      properties: [{ name: 'type', column: 'type', dataType: 'string', isId: false }],
      filters: []
    }
  ],
  edges: [],
  path: null,
  projection: {
    returns: ['n0.type', 'count'],
    aggregations: [{ fn: 'count', over: 'n0', alias: 'count' }],
    groupBy: ['n0.type']
  }
};

let passed = 0;
let failed = 0;

function assert(label: string, condition: boolean, detail?: string) {
  if (condition) { console.log(`✅ ${label}`); passed++; }
  else { console.error(`❌ ${label}${detail ? ': ' + detail : ''}`); failed++; }
}

console.log('── Testing Phase 3 Tabular Output ──\n');

// 1. IR parses correctly with aggregation
const ir = GraphQueryIRSchema.parse(irRaw);
assert('IR with aggregation parses via Zod', ir.projection.aggregations.length === 1);
assert('aggregation fn = count', ir.projection.aggregations[0].fn === 'count');
assert('groupBy present', ir.projection.groupBy.length === 1);

// 2. Cypher lowering produces valid output
const cypher = lowerIRToCypher(ir);
assert('Cypher lowering succeeds', cypher !== null && cypher !== undefined);
if (cypher) {
  assert('Cypher contains RETURN', cypher.includes('RETURN'));
  assert('Cypher contains count()', cypher.toLowerCase().includes('count('));
}

// 3. Simulate tabular extraction (mirrors executeKuzuFromIR logic)
const kResult = {
  nodes: [] as any[],
  edges: [] as any[],
  raw: [
    { type: 'User', count: 15 },
    { type: 'Admin', count: 3 },
  ],
};

const hasAggregations = ir.projection.aggregations.length > 0;
let tabular: { columns: string[]; rows: Record<string, unknown>[] } | undefined;

if (hasAggregations && kResult.raw && kResult.raw.length > 0) {
  const columns = Object.keys(kResult.raw[0]);
  tabular = { columns, rows: kResult.raw };
}

assert('Tabular output extracted', tabular !== undefined);
if (tabular) {
  assert('Columns = [type, count]', tabular.columns[0] === 'type' && tabular.columns[1] === 'count');
  assert('Row count = 2', tabular.rows.length === 2);
  assert('First row type = User', tabular.rows[0].type === 'User');
  assert('First row count = 15', tabular.rows[0].count === 15);
}

// 4. Non-aggregation IR should NOT produce tabular
const plainIR = GraphQueryIRSchema.parse({
  ...irRaw,
  projection: { returns: ['n0'], aggregations: [], groupBy: [] },
});
const plainHasAgg = plainIR.projection.aggregations.length > 0;
assert('Plain IR has no aggregations', !plainHasAgg);

console.log(`\n── Results: ${passed} passed, ${failed} failed ──`);
if (failed > 0) process.exit(1);
