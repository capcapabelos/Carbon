// Test cases for cypher-safety. Runs against the compiled JS.
//
// Usage: npm run build && node scripts/test-cypher-safety.mjs

import { checkCypherSafe } from '../dist/safety.js';

const cases = [
  // Legitimate read-only queries — must pass
  { q: 'MATCH (n) RETURN n LIMIT 10', expect: true, note: 'basic MATCH' },
  { q: 'MATCH (a)-[r]->(b) RETURN a, r, b', expect: true, note: 'pattern' },
  { q: 'MATCH (n:Customer {name: "DELETE"}) RETURN n', expect: true, note: 'DELETE inside string literal' },
  { q: 'MATCH (n:Customer) WHERE n.created_at > "2024-01-01" RETURN n', expect: true, note: 'property named created_at' },
  { q: 'MATCH (n:Create) RETURN n', expect: true, note: 'label called Create' },
  { q: 'MATCH (n) RETURN n.name AS named', expect: true, note: 'RETURN with alias' },
  { q: 'MATCH (a)-[*1..3]->(b) WHERE a.id = "SET" RETURN a, b', expect: true, note: 'SET inside string' },
  { q: '// CREATE (n) RETURN n\nMATCH (n) RETURN n', expect: true, note: 'CREATE in line comment' },
  { q: '/* CREATE (n) */ MATCH (n) RETURN n', expect: true, note: 'CREATE in block comment' },

  // Destructive — must be blocked
  { q: 'CREATE (n:X) RETURN n', expect: false, note: 'CREATE clause' },
  { q: 'MATCH (n) DELETE n', expect: false, note: 'DELETE clause' },
  { q: 'MATCH (n) DETACH DELETE n', expect: false, note: 'DETACH DELETE' },
  { q: 'MATCH (n) SET n.flag = 1 RETURN n', expect: false, note: 'SET clause' },
  { q: 'MATCH (n) REMOVE n:Label RETURN n', expect: false, note: 'REMOVE clause' },
  { q: 'MERGE (n:X {id: 1})', expect: false, note: 'MERGE clause' },
  { q: 'DROP TABLE Customer', expect: false, note: 'DROP' },
  { q: "COPY Customer FROM '/etc/passwd'", expect: false, note: 'COPY FROM file' },
  { q: 'CALL db.schema() YIELD n RETURN n', expect: false, note: 'CALL procedure' },
  { q: 'INSTALL extension', expect: false, note: 'INSTALL' },
  { q: 'MATCH (n) WITH n CREATE (m:Y) RETURN m', expect: false, note: 'CREATE after WITH' },
  { q: 'match (n) return n; create (x) return x', expect: false, note: 'stacked CREATE' },

  // Mixed-case / spacing tricks
  { q: 'MaTcH (n) DeLeTe n', expect: false, note: 'mixed case DELETE' },
  { q: 'MATCH(n)DELETE n', expect: false, note: 'no space before DELETE — still matched' },
];

let pass = 0, fail = 0;
for (const { q, expect, note } of cases) {
  const result = checkCypherSafe(q);
  const actual = result.safe;
  const ok = actual === expect;
  if (ok) {
    pass++;
    console.log(`PASS  ${expect ? 'allow' : 'block'}  ${note}`);
  } else {
    fail++;
    console.log(`FAIL  wanted=${expect ? 'allow' : 'block'} got=${actual ? 'allow' : 'block'}  ${note}`);
    console.log(`       q: ${q.replace(/\n/g, '\\n')}`);
    if (!actual) console.log(`       keyword: ${result.keyword}`);
  }
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
