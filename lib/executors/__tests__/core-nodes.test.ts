/**
 * Core Nodes — Registration & Logic Verification
 * ===============================================
 * Import executors DIRECTLY (bypass registry.ts → redis chain).
 * Pattern same as crm-executors.test.ts
 * Run: npx tsx lib/executors/__tests__/core-nodes.test.ts
 */

// ── Import executors directly ─────────────────────────────────────────────
import { ifExecutor }               from '../services/if.executor';
import { stopAndErrorExecutor }     from '../services/stopAndError.executor';
import { splitInBatchesExecutor }   from '../services/splitInBatches.executor';
import { intervalExecutor }         from '../services/interval.executor';
import { sortExecutor }             from '../services/sort.executor';
import { limitExecutor }            from '../services/limit.executor';
import { aggregateExecutor }        from '../services/aggregate.executor';
import { summarizeExecutor }        from '../services/summarize.executor';
import { compareDatasetsExecutor }  from '../services/compareDatasets.executor';
import { xmlExecutor }              from '../services/xml.executor';
import { markdownExecutor }         from '../services/markdown.executor';
import { htmlExecutor }             from '../services/html.executor';
import { readPdfExecutor }          from '../services/readPdf.executor';
import { simulateExecutor }         from '../services/simulate.executor';
import { graphqlExecutor }          from '../services/graphql.executor';
import { readWriteFileExecutor }    from '../services/readWriteFile.executor';

import type { ServiceExecutor } from '../types';

// ── Local registry for testing (avoids redis/supabase pull) ──────────────
const TEST_EXECUTORS: Record<string, ServiceExecutor> = {
  // Flow-Control
  'if':               ifExecutor,
  'stopanderror':     stopAndErrorExecutor,
  'stop':             stopAndErrorExecutor,
  'splitinbatches':   splitInBatchesExecutor,
  'interval':         intervalExecutor,
  'intervaltrigger':  intervalExecutor,
  // Transform
  'sort':             sortExecutor,
  'limit':            limitExecutor,
  'aggregate':        aggregateExecutor,
  'summarize':        summarizeExecutor,
  'comparedatasets':  compareDatasetsExecutor,
  // Format
  'xml':              xmlExecutor,
  'markdown':         markdownExecutor,
  'html':             htmlExecutor,
  'htmlextract':      htmlExecutor,
  'readpdf':          readPdfExecutor,
  // Utility
  'simulate':         simulateExecutor,
  'graphql':          graphqlExecutor,
  'readwritefile':    readWriteFileExecutor,
  'files':            readWriteFileExecutor,
};

// ── Harness ───────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) { console.log(`  ✅ ${msg}`); passed++; }
  else           { console.error(`  ❌ FAIL: ${msg}`); failed++; }
}

async function test(label: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err: any) {
    console.log(`  💥 ${label} — THREW: ${err.message}`);
    failed++;
  }
}

async function main() {

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 1: Structure — every executor has required fields
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n📋 SECTION 1: Executor Structure (16 nodes)');
  console.log('─'.repeat(55));

  const PRIMARY_KEYS = [
    'if', 'stopanderror', 'splitinbatches', 'interval',
    'sort', 'limit', 'aggregate', 'summarize', 'comparedatasets',
    'xml', 'markdown', 'html', 'readpdf',
    'simulate', 'graphql', 'readwritefile',
  ];

  for (const key of PRIMARY_KEYS) {
    const ex = TEST_EXECUTORS[key];
    assert(!!ex,                              `"${key}" is defined`);
    assert(typeof ex.name === 'string' && ex.name.length > 0,
                                              `"${key}" has name: "${ex.name}"`);
    assert(typeof ex.execute === 'function',  `"${key}" has execute()`);
    assert(Array.isArray(ex.supportedOperations) && ex.supportedOperations!.length > 0,
                                              `"${key}" has supportedOperations[]`);
  }

  // Aliases
  console.log('\n  Aliases:');
  assert(TEST_EXECUTORS['stop']           === stopAndErrorExecutor,   `'stop' alias → stopAndError`);
  assert(TEST_EXECUTORS['intervaltrigger']=== intervalExecutor,       `'intervaltrigger' alias → interval`);
  assert(TEST_EXECUTORS['htmlextract']    === htmlExecutor,           `'htmlextract' alias → html`);
  assert(TEST_EXECUTORS['files']          === readWriteFileExecutor,  `'files' alias → readWriteFile`);

  // Operation format: resource:operation
  const opPattern = /^[a-zA-Z]+:[a-zA-Z]+$/;
  for (const key of PRIMARY_KEYS) {
    const ex = TEST_EXECUTORS[key];
    const invalid = (ex.supportedOperations ?? []).filter(op => !opPattern.test(op));
    assert(invalid.length === 0, `"${key}" ops follow resource:operation format`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 2: If Logic
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n\n🔀 SECTION 2: If Executor Logic');
  console.log('─'.repeat(55));

  await test('equals match', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'AND',
        conditions: [{ value1: 'hello', operator: 'equals', value2: 'hello' }] } },
    });
    assert(r.success && r.data?.match === true, 'equals → match: true');
    assert(r.data?.outputIndex === 0,           'outputIndex = 0 (true branch)');
  });

  await test('gt (5 > 3)', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'AND',
        conditions: [{ value1: 5, operator: 'gt', value2: 3 }] } },
    });
    assert(r.success && r.data?.match === true, 'gt: 5 > 3 → true');
  });

  await test('notEquals mismatch → false branch', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'AND',
        conditions: [{ value1: 'abc', operator: 'notEquals', value2: 'abc' }] } },
    });
    assert(r.success && r.data?.match === false, 'notEquals abc≠abc → false');
    assert(r.data?.outputIndex === 1,            'outputIndex = 1 (false branch)');
  });

  await test('OR (false OR true)', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'OR',
        conditions: [
          { value1: 'a', operator: 'equals', value2: 'b' },
          { value1: 1,   operator: 'equals', value2: 1   },
        ] } },
    });
    assert(r.success && r.data?.match === true, 'OR: false OR true → true');
  });

  await test('contains operator', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'AND',
        conditions: [{ value1: 'hello world', operator: 'contains', value2: 'world' }] } },
    });
    assert(r.success && r.data?.match === true, 'contains: "hello world" contains "world"');
  });

  await test('isEmpty operator', async () => {
    const r = await ifExecutor.execute({
      resource: 'if', operation: 'evaluate', userId: 'test', credentials: {},
      parameters: { conditions: { combineOperation: 'AND',
        conditions: [{ value1: '', operator: 'isEmpty', value2: null }] } },
    });
    assert(r.success && r.data?.match === true, 'isEmpty: "" → true');
  });

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 3: StopAndError
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n\n🛑 SECTION 3: StopAndError Logic');
  console.log('─'.repeat(55));

  await test('errorMessage mode', async () => {
    const r = await stopAndErrorExecutor.execute({
      resource: 'stopAndError', operation: 'execute', userId: 'test', credentials: {},
      parameters: { errorType: 'errorMessage', errorMessage: 'Validation failed' },
    });
    assert(!r.success, 'returns success: false');
    assert(r.error === 'Validation failed', 'error message matches');
  });

  await test('errorObject mode', async () => {
    const r = await stopAndErrorExecutor.execute({
      resource: 'stopAndError', operation: 'execute', userId: 'test', credentials: {},
      parameters: { errorType: 'errorObject', errorObject: { code: 400, reason: 'bad input' } },
    });
    assert(!r.success, 'returns success: false');
    assert(r.data?.errorType === 'errorObject', 'errorType = errorObject');
  });

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 4: Transform Nodes
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n\n🔄 SECTION 4: Transform Nodes');
  console.log('─'.repeat(55));

  await test('Sort — ascending by name', async () => {
    const r = await sortExecutor.execute({
      resource: 'sort', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        inputData: [{ name: 'Charlie' }, { name: 'Alice' }, { name: 'Bob' }],
        type: 'simple',
        sortFieldsUi: { sortField: [{ fieldName: 'name', order: 'asc' }] },
      },
    });
    assert(r.success, 'sort succeeds');
    assert(Array.isArray(r.data) && r.data[0]?.name === 'Alice', 'first = Alice (asc)');
    assert(r.data[2]?.name === 'Charlie', 'last = Charlie (asc)');
  });

  await test('Sort — descending by name', async () => {
    const r = await sortExecutor.execute({
      resource: 'sort', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        inputData: [{ name: 'Charlie' }, { name: 'Alice' }],
        type: 'simple',
        sortFieldsUi: { sortField: [{ fieldName: 'name', order: 'desc' }] },
      },
    });
    assert(r.success && r.data[0]?.name === 'Charlie', 'desc: first = Charlie');
  });

  await test('Limit — first 2 of 5', async () => {
    const r = await limitExecutor.execute({
      resource: 'limit', operation: 'execute', userId: 'test', credentials: {},
      parameters: { inputData: [1, 2, 3, 4, 5], maxItems: 2, keep: 'firstItems' },
    });
    assert(r.success && r.data.length === 2, 'keeps 2 items');
    assert(r.data[0] === 1 && r.data[1] === 2, 'items = [1, 2]');
  });

  await test('Limit — last 2 of 5', async () => {
    const r = await limitExecutor.execute({
      resource: 'limit', operation: 'execute', userId: 'test', credentials: {},
      parameters: { inputData: [1, 2, 3, 4, 5], maxItems: 2, keep: 'lastItems' },
    });
    assert(r.success && r.data[0] === 4 && r.data[1] === 5, 'lastItems = [4, 5]');
  });

  await test('Aggregate — allItemData (last value wins)', async () => {
    const r = await aggregateExecutor.execute({
      resource: 'aggregate', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        inputData: [{ a: 1, b: 2 }, { a: 10, b: 20 }],
        aggregate: 'aggregateAllItemData', include: 'allFields',
      },
    });
    assert(r.success, 'aggregate succeeds');
    assert(r.data?.a === 10, 'last value wins (a=10)');
    assert(r.data?.b === 20, 'last value wins (b=20)');
  });

  await test('Aggregate — individualFields into arrays', async () => {
    const r = await aggregateExecutor.execute({
      resource: 'aggregate', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        inputData: [{ score: 10 }, { score: 20 }],
        aggregate: 'aggregateIndividualFields',
        fieldsToAggregate: { fieldToAggregate: [{ fieldToAggregate: 'score' }] },
      },
    });
    assert(r.success, 'aggregate individualFields succeeds');
    assert(Array.isArray(r.data?.score) && r.data.score.length === 2, 'score = [10, 20]');
  });

  await test('Summarize — sum / avg / count', async () => {
    const r = await summarizeExecutor.execute({
      resource: 'summarize', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        inputData: [{ score: 10 }, { score: 20 }, { score: 30 }],
        fieldsToSummarize: { fieldToSummarize: [
          { field: 'score', aggregation: 'sum' },
          { field: 'score', aggregation: 'average' },
          { field: 'score', aggregation: 'count' },
          { field: 'score', aggregation: 'max' },
          { field: 'score', aggregation: 'min' },
        ] },
      },
    });
    assert(r.success, 'summarize succeeds');
    assert(r.data?.[0]?.sum_of_score === 60,  'sum = 60');
    assert(r.data?.[0]?.average_of_score === 20, 'avg = 20');
    assert(r.data?.[0]?.count_of_score === 3, 'count = 3');
    assert(r.data?.[0]?.max_of_score === 30,  'max = 30');
    assert(r.data?.[0]?.min_of_score === 10,  'min = 10');
  });

  await test('CompareDatasets — append mode', async () => {
    const r = await compareDatasetsExecutor.execute({
      resource: 'compareDatasets', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        input1: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
        input2: [{ id: 2, name: 'B' }, { id: 3, name: 'C' }],
        mergeMode: 'append',
        fieldsToMatch: { fieldToMatch: [{ fieldToMatch: 'id' }] },
      },
    });
    assert(r.success, 'compareDatasets succeeds');
    assert(r.meta?.inBothCount === 1,       'inBoth = 1 (id:2)');
    assert(r.meta?.onlyInInput1Count === 1, 'onlyIn1 = 1 (id:1)');
    assert(r.meta?.onlyInInput2Count === 1, 'onlyIn2 = 1 (id:3)');
  });

  await test('CompareDatasets — keepMatches', async () => {
    const r = await compareDatasetsExecutor.execute({
      resource: 'compareDatasets', operation: 'execute', userId: 'test', credentials: {},
      parameters: {
        input1: [{ id: 1 }, { id: 2 }],
        input2: [{ id: 2 }, { id: 3 }],
        mergeMode: 'keepMatches',
        fieldsToMatch: { fieldToMatch: [{ fieldToMatch: 'id' }] },
      },
    });
    assert(r.success && Array.isArray(r.data) && r.data.length === 1, 'keepMatches → 1 item (id:2)');
  });

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 5: Format Nodes
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n\n🔤 SECTION 5: Format Nodes');
  console.log('─'.repeat(55));

  await test('XML — JSON to XML (no declaration)', async () => {
    const r = await xmlExecutor.execute({
      resource: 'xml', operation: 'jsonToXml', userId: 'test', credentials: {},
      parameters: {
        mode: 'jsonToXml',
        inputData: { name: 'Alice', age: 30 },
        rootTag: 'user',
        options: { xmlDeclaration: false },
      },
    });
    assert(r.success, 'XML jsonToXml succeeds');
    assert(typeof r.data?.xml === 'string', 'output is string');
    assert(r.data.xml.includes('<user>'),   'has <user>');
    assert(r.data.xml.includes('<name>'),   'has <name>');
  });

  await test('XML — XML to JSON', async () => {
    const r = await xmlExecutor.execute({
      resource: 'xml', operation: 'xmlToJson', userId: 'test', credentials: {},
      parameters: { mode: 'xmlToJson', inputData: '<person><name>Alice</name></person>' },
    });
    assert(r.success, 'XML xmlToJson succeeds');
    assert(r.data?.person !== undefined, 'root element "person" exists');
  });

  await test('Markdown — md to HTML', async () => {
    const r = await markdownExecutor.execute({
      resource: 'markdown', operation: 'markdownToHtml', userId: 'test', credentials: {},
      parameters: { mode: 'markdownToHtml', inputData: '# Hello\n\nWorld **bold**' },
    });
    assert(r.success, 'Markdown succeeds');
    assert(r.data?.html?.includes('<h1>'),      'output has <h1>');
    assert(r.data?.html?.includes('<strong>'),  'output has <strong>');
  });

  await test('Markdown — HTML to md', async () => {
    const r = await markdownExecutor.execute({
      resource: 'markdown', operation: 'htmlToMarkdown', userId: 'test', credentials: {},
      parameters: { mode: 'htmlToMarkdown', inputData: '<h1>Hello</h1><p>World <strong>bold</strong></p>' },
    });
    assert(r.success, 'htmlToMarkdown succeeds');
    assert(r.data?.markdown?.includes('# Hello'), 'output has # Hello');
  });

  // ──────────────────────────────────────────────────────────────────────────
  // SECTION 6: Utility Nodes
  // ──────────────────────────────────────────────────────────────────────────
  console.log('\n\n🛠️  SECTION 6: Utility Nodes');
  console.log('─'.repeat(55));

  await test('Simulate — random data (count=3)', async () => {
    const r = await simulateExecutor.execute({
      resource: 'simulate', operation: 'randomData', userId: 'test', credentials: {},
      parameters: { mode: 'randomData', count: 3 },
    });
    assert(r.success, 'simulate succeeds');
    assert(Array.isArray(r.data) && r.data.length === 3, 'returns 3 items');
    assert(r.data[0]?.id?.startsWith('sim_'), 'items have sim_ id');
    assert(typeof r.data[0]?.name === 'string', 'items have name field');
  });

  await test('Simulate — custom data', async () => {
    const r = await simulateExecutor.execute({
      resource: 'simulate', operation: 'returnCustomData', userId: 'test', credentials: {},
      parameters: { mode: 'returnCustomData', customData: { foo: 'bar', value: 42 } },
    });
    assert(r.success && r.data?.foo === 'bar', 'returns custom data {foo}');
    assert(r.data?.value === 42,               'returns custom data {value}');
  });

  await test('Simulate — delay mode (100ms)', async () => {
    const start = Date.now();
    const r = await simulateExecutor.execute({
      resource: 'simulate', operation: 'delay', userId: 'test', credentials: {},
      parameters: { mode: 'delay', delayMs: 100 },
    });
    const elapsed = Date.now() - start;
    assert(r.success && r.data?.delayed === true, 'delay: success');
    assert(elapsed >= 90, `delay: waited ≥ 90ms (actual: ${elapsed}ms)`);
  });

  await test('SplitInBatches — 5 items / size 2 = 3 batches', async () => {
    const r = await splitInBatchesExecutor.execute({
      resource: 'splitInBatches', operation: 'execute', userId: 'test', credentials: {},
      parameters: { inputData: [1, 2, 3, 4, 5], batchSize: 2, currentBatchIndex: 0 },
    });
    assert(r.success,                         'splitInBatches succeeds');
    assert(r.data?.batchCount === 3,          'batchCount = 3');
    assert(r.data?.currentBatch?.length === 2,'first batch has 2 items');
    assert(r.data?.isDone === false,          'isDone = false (more remain)');
  });

  await test('SplitInBatches — last batch', async () => {
    const r = await splitInBatchesExecutor.execute({
      resource: 'splitInBatches', operation: 'execute', userId: 'test', credentials: {},
      parameters: { inputData: [1, 2, 3, 4, 5], batchSize: 2, currentBatchIndex: 2 },
    });
    assert(r.success && r.data?.isDone === true, 'last batch: isDone = true');
    assert(r.data?.currentBatch?.[0] === 5,      'last batch item = 5');
  });

  await test('Interval — 1m preset', async () => {
    const r = await intervalExecutor.execute({
      resource: 'interval', operation: 'trigger', userId: 'test', credentials: {},
      parameters: { interval: '1m' },
    });
    assert(r.success,                              'interval succeeds');
    assert(typeof r.data?.timestamp === 'string',  'has ISO timestamp');
    assert(r.data?.intervalMs === 60_000,          'intervalMs = 60000');
    assert(typeof r.data?.year === 'number',       'has year field');
  });

  await test('GraphQL — missing endpoint returns error', async () => {
    const r = await graphqlExecutor.execute({
      resource: 'graphql', operation: 'execute', userId: 'test', credentials: {},
      parameters: { endpoint: '', query: '{ test }' },
    });
    assert(!r.success, 'missing endpoint → success: false');
    assert(r.error?.includes('endpoint') ?? false, 'error mentions "endpoint"');
  });

  await test('GraphQL — missing query returns error', async () => {
    const r = await graphqlExecutor.execute({
      resource: 'graphql', operation: 'execute', userId: 'test', credentials: {},
      parameters: { endpoint: 'https://example.com/graphql', query: '' },
    });
    assert(!r.success, 'empty query → success: false');
    assert(r.error?.includes('query') ?? false, 'error mentions "query"');
  });

  await test('ReadWriteFile — path traversal blocked', async () => {
    const r = await readWriteFileExecutor.execute({
      resource: 'readWriteFile', operation: 'write', userId: 'test', credentials: {},
      parameters: { operation: 'write', fileName: '/etc/passwd', inputData: 'test' },
    });
    assert(!r.success, 'path traversal → success: false');
    assert(r.error?.includes('outside allowed') ?? false, 'error mentions allowed directories');
  });

  // ── RESULTS ──────────────────────────────────────────────────────────────
  console.log('\n\n' + '═'.repeat(60));
  console.log(`🏁 RESULTS: ${passed} passed, ${failed} failed (${passed + failed} total)`);
  console.log('═'.repeat(60));

  if (failed > 0) {
    console.log('\n❌ Failed tests:');
    process.exit(1);
  }
}

main();
