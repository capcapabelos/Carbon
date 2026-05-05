import { compileCypher } from '../lib/graphs/cypher-compiler';
import { buildNodeId } from '../lib/graphs/query-types';

async function runTests() {
  console.log('--- TESTING CYPHER COMPILER ---');
  
  const cypherString = compileCypher([{
    kind: 'node',
    label: 'User',
    filter: { propName: 'age', value: '30', dataType: 'number' }
  }], 10);
  console.log('Numeric filter (should use =):', cypherString);

  const cypherStringStr = compileCypher([{
    kind: 'node',
    label: 'User',
    filter: { propName: 'name', value: 'John', dataType: 'string' }
  }], 10);
  console.log('String filter (should use CONTAINS):', cypherStringStr);

  console.log('\n--- TESTING NODE ID ENCODING ---');
  
  const id1 = buildNodeId('User:Label', ['id', 'email'], { id: '123:456', email: 'test@example.com' }, 0);
  console.log('Composite ID with colons:', id1);

  const id2 = buildNodeId('Bad:Label', [], {}, 99);
  console.log('Row Index ID with colons:', id2);
  
  console.log('\nAll tests executed successfully.');
}

runTests().catch(console.error);
