import { compileChipsToIR } from '../lib/graphs/ir-compiler-chips';
import { lowerNodeToSQL } from '../lib/graphs/ir-lowering-sql';
import { lowerIRToCypher } from '../lib/graphs/ir-lowering-cypher';

console.log('── Testing Phase 3 Operators ──');

const baseChip = {
  kind: 'node' as const,
  label: 'User',
  datasetId: '12345678-1234-1234-1234-123456789012',
  idColumns: ['id'],
  properties: [
    { name: 'name', column: 'name', dataType: 'string', isId: false },
    { name: 'age', column: 'age', dataType: 'number', isId: false },
    { name: 'score', column: 'score', dataType: 'float', isId: false },
    { name: 'active', column: 'active', dataType: 'boolean', isId: false },
  ],
};

const operators = [
  { op: 'eq', prop: 'age', val: '25' },
  { op: 'neq', prop: 'name', val: 'Admin' },
  { op: 'gt', prop: 'age', val: '18' },
  { op: 'lt', prop: 'age', val: '65' },
  { op: 'gte', prop: 'score', val: '80.5' },
  { op: 'lte', prop: 'score', val: '99.9' },
  { op: 'contains', prop: 'name', val: 'John' },
  { op: 'regex', prop: 'name', val: '^J.*' },
  { op: 'null', prop: 'name', val: '' },
  { op: 'not_null', prop: 'age', val: '' },
  { op: 'between', prop: 'age', val: '20,30' },
  { op: 'in', prop: 'name', val: 'Alice, Bob, Charlie' },
];

let failed = 0;

for (const tc of operators) {
  const chip = { ...baseChip, filter: { column: tc.prop, propName: tc.prop, value: tc.val, operator: tc.op } };
  
  try {
    const ir = compileChipsToIR([chip], [], 10);
    const filter = ir.nodes[0].filters[0];
    
    // Verify parsed value
    let valOk = true;
    if (tc.op === 'between') valOk = Array.isArray(filter.value) && filter.value.length === 2;
    else if (tc.op === 'in') valOk = Array.isArray(filter.value) && filter.value.length === 3;
    else if (tc.op === 'null' || tc.op === 'not_null') valOk = filter.value === undefined;
    else valOk = filter.value === tc.val;
    
    if (!valOk) throw new Error(`Value parsing failed for ${tc.op}: got ${JSON.stringify(filter.value)}`);

    // Verify SQL Lowering
    const { sql } = lowerNodeToSQL(ir.nodes[0], 10);
    let expectedOp = tc.op;
    if (tc.op === 'contains') expectedOp = 'ILIKE';
    else if (tc.op === 'null') expectedOp = 'IS NULL';
    else if (tc.op === 'not_null') expectedOp = 'IS NOT NULL';
    else if (tc.op === 'between') expectedOp = '>=';
    else if (tc.op === 'in') expectedOp = '= ANY';
    else if (tc.op === 'regex') expectedOp = '~';
    else if (tc.op === 'neq') expectedOp = '!=';
    else if (tc.op === 'eq') expectedOp = '=';
    else if (tc.op === 'gt') expectedOp = '>';
    else if (tc.op === 'lt') expectedOp = '<';
    else if (tc.op === 'gte') expectedOp = '>=';
    else if (tc.op === 'lte') expectedOp = '<=';

    if (!sql.includes(expectedOp)) {
      throw new Error(`SQL lowering missing expected syntax for ${tc.op}. Expected to include: ${expectedOp}. SQL: ${sql}`);
    }

    // Verify Cypher Lowering
    const cypher = lowerIRToCypher(ir);
    if (!cypher) throw new Error(`Cypher lowering failed for ${tc.op}`);
    
    console.log(`✅ ${tc.op.padEnd(10)} | SQL & Cypher OK`);
  } catch (err: any) {
    console.error(`❌ ${tc.op.padEnd(10)} | ${err.message}`);
    failed++;
  }
}

if (failed > 0) process.exit(1);
console.log('✅ All operator tests passed!');
