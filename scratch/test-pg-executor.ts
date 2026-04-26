import { config } from 'dotenv';
config();

import { executePgSingle, executePgChain } from '../lib/graphs/pg-executor';

async function runTest() {
  console.log('--- TESTING PG EXECUTOR FILTER SYNTAX ---');
  
  // 1. Test Number Filter
  try {
    const result1 = await executePgSingle({
      kind: 'node',
      label: 'Person',
      datasetId: '123e4567-e89b-12d3-a456-426614174000', // random valid uuid
      idColumns: ['id'],
      properties: [{ name: 'age', column: 'age', dataType: 'number', isId: false }],
      filter: { propName: 'age', column: 'age', value: '50' }
    }, 10);
    console.log('Numeric filter executed without syntax errors:', result1);
  } catch (err: any) {
    console.error('Numeric filter failed:', err.message);
  }

  // 2. Test String Filter
  try {
    const result2 = await executePgSingle({
      kind: 'node',
      label: 'Person',
      datasetId: '123e4567-e89b-12d3-a456-426614174000', // random valid uuid
      idColumns: ['id'],
      properties: [{ name: 'name', column: 'name', dataType: 'string', isId: false }],
      filter: { propName: 'name', column: 'name', value: 'John' }
    }, 10);
    console.log('String filter executed without syntax errors:', result2);
  } catch (err: any) {
    console.error('String filter failed:', err.message);
  }

  console.log('\n--- TESTING RESOLVE HOP ---');
  try {
    // Testing executePgChain which implicitly calls resolveHop
    const result3 = await executePgChain([
      {
        kind: 'node',
        label: 'Person',
        datasetId: '123e4567-e89b-12d3-a456-426614174000',
        idColumns: ['id'],
        properties: [{ name: 'age', column: 'age', dataType: 'number', isId: false }],
        filter: { propName: 'age', column: 'age', value: '50' }
      },
      { kind: 'rel', label: 'KNOWS' },
      {
        kind: 'node',
        label: 'Person',
        datasetId: '123e4567-e89b-12d3-a456-426614174000',
        idColumns: ['id'],
        properties: [{ name: 'name', column: 'name', dataType: 'string', isId: false }]
      }
    ], [
      {
        label: 'KNOWS',
        sourceLabel: 'Person',
        targetLabel: 'Person',
        datasetId: '123e4567-e89b-12d3-a456-426614174001',
        fromColumn: 'src',
        toColumn: 'tgt'
      }
    ], 10);
    console.log('Chain execution completed successfully:', result3);
  } catch (err: any) {
    console.error('Chain execution failed:', err.message);
  }
  
  process.exit(0);
}

runTest().catch((err) => {
  console.error(err);
  process.exit(1);
});
