/**
 * Missing Core Executors — switch / merge / wait / aiTransform
 * ============================================================
 * Run: npx tsx lib/executors/__tests__/missing-core.test.ts
 */

import { switchExecutor }      from '../services/switch.executor';
import { mergeExecutor }       from '../services/merge.executor';
import { waitExecutor }        from '../services/wait.executor';
import { aiTransformExecutor } from '../services/aiTransform.executor';

import type { ServiceExecutor, ExecuteRequest } from '../types';

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) { console.log(`  PASS — ${msg}`); passed++; }
  else      { console.error(`  FAIL — ${msg}`); failed++; }
}

function makeRequest(parameters: Record<string, any>): ExecuteRequest {
  return {
    resource: '',
    operation: '',
    parameters,
    credentials: {},
    userId: 'test',
  };
}

async function run(label: string, fn: () => Promise<void>) {
  console.log(`\n${label}`);
  try { await fn(); }
  catch (err: any) { console.error(`  THREW — ${err.message}`); failed++; }
}

async function main() {
  // ── Structure ─────────────────────────────────────────────────────────
  console.log('\n[1] Structure');
  const all: Record<string, ServiceExecutor> = {
    switch: switchExecutor,
    merge: mergeExecutor,
    wait: waitExecutor,
    aiTransform: aiTransformExecutor,
  };
  for (const [name, ex] of Object.entries(all)) {
    assert(typeof ex.name === 'string' && ex.name.length > 0, `${name}: has name`);
    assert(typeof ex.execute === 'function', `${name}: has execute()`);
    assert(Array.isArray(ex.supportedOperations) && ex.supportedOperations.length > 0,
      `${name}: declares supportedOperations`);
    assert(ex.supportedContracts?.includes('stepped') ?? false,
      `${name}: declares 'stepped' contract`);
  }

  // ── Switch: rules mode, single match ───────────────────────────────────
  await run('[2] Switch — rules mode, single match', async () => {
    const res = await switchExecutor.execute(makeRequest({
      mode: 'rules',
      inputData: { status: 'paid' },
      rules: { values: [
        { conditions: { combinator: 'and', conditions: [
          { leftValue: '=status', rightValue: 'paid', operator: { operation: 'equals' } },
        ]}},
        { conditions: { combinator: 'and', conditions: [
          { leftValue: '=status', rightValue: 'pending', operator: { operation: 'equals' } },
        ]}},
      ]},
    }));
    assert(res.success === true, 'success=true');
    assert(res.data?.outputIndex === 0, `outputIndex=0 (got ${res.data?.outputIndex})`);
    assert(res.data?.matched === true, 'matched=true');
  });

  // ── Switch: rules mode, no match → drop ───────────────────────────────
  await run('[3] Switch — rules mode, no match, fallback=none → dropped', async () => {
    const res = await switchExecutor.execute(makeRequest({
      mode: 'rules',
      inputData: { status: 'unknown' },
      rules: { values: [
        { conditions: { combinator: 'and', conditions: [
          { leftValue: '=status', rightValue: 'paid', operator: { operation: 'equals' } },
        ]}},
      ]},
      options: { fallbackOutput: 'none' },
    }));
    assert(res.success === true, 'success=true');
    assert(res.data?.outputIndex === -1, 'outputIndex=-1 (dropped)');
    assert(res.meta?.dropped === true, 'meta.dropped=true');
  });

  // ── Switch: rules mode, fallback=extra → routed to N ──────────────────
  await run('[4] Switch — fallback=extra routes to extra output', async () => {
    const res = await switchExecutor.execute(makeRequest({
      mode: 'rules',
      inputData: { status: 'unknown' },
      rules: { values: [
        { conditions: { combinator: 'and', conditions: [
          { leftValue: '=status', rightValue: 'paid', operator: { operation: 'equals' } },
        ]}},
      ]},
      options: { fallbackOutput: 'extra' },
    }));
    assert(res.success === true, 'success=true');
    assert(res.data?.outputIndex === 1, 'outputIndex=1 (rules.length=1 → extra=1)');
    assert(res.data?.fallback === true, 'fallback=true');
  });

  // ── Switch: expression mode ───────────────────────────────────────────
  await run('[5] Switch — expression mode', async () => {
    const res = await switchExecutor.execute(makeRequest({
      mode: 'expression',
      output: 2,
      numberOutputs: 4,
    }));
    assert(res.success === true, 'success=true');
    assert(res.data?.outputIndex === 2, 'outputIndex=2');
  });

  // ── Switch: expression out-of-range ───────────────────────────────────
  await run('[6] Switch — expression out-of-range fails', async () => {
    const res = await switchExecutor.execute(makeRequest({
      mode: 'expression',
      output: 5,
      numberOutputs: 4,
    }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('exceeds') ?? false, 'error mentions exceeds');
  });

  // ── Merge: append ─────────────────────────────────────────────────────
  await run('[7] Merge — append concatenates', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'append',
      input1: [{ a: 1 }, { a: 2 }],
      input2: [{ b: 3 }],
    }));
    assert(res.success === true, 'success=true');
    assert(Array.isArray(res.data) && res.data.length === 3, 'output has 3 items');
    assert(res.data[2]?.b === 3, 'order: input1 then input2');
  });

  // ── Merge: combineByPosition ──────────────────────────────────────────
  await run('[8] Merge — combineByPosition pairs by index', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'combine',
      combineBy: 'combineByPosition',
      input1: [{ a: 1 }, { a: 2 }],
      input2: [{ b: 10 }, { b: 20 }],
    }));
    assert(res.success === true, 'success=true');
    assert(res.data[0]?.a === 1 && res.data[0]?.b === 10, 'pair[0] merged');
    assert(res.data[1]?.a === 2 && res.data[1]?.b === 20, 'pair[1] merged');
  });

  // ── Merge: combineByFields, keepMatches (inner join) ──────────────────
  await run('[9] Merge — combineByFields keepMatches (inner join)', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'combine',
      combineBy: 'combineByFields',
      joinMode: 'keepMatches',
      input1: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }],
      input2: [{ id: 1, age: 30 }, { id: 3, age: 50 }],
      mergeByFields: { values: [{ field1: 'id', field2: 'id' }] },
    }));
    assert(res.success === true, 'success=true');
    assert(res.data.length === 1, `output has 1 item (got ${res.data.length})`);
    assert(res.data[0]?.name === 'a' && res.data[0]?.age === 30, 'matched & combined');
  });

  // ── Merge: combineByFields, keepEverything (outer join) ───────────────
  await run('[10] Merge — combineByFields keepEverything (outer join)', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'combine',
      combineBy: 'combineByFields',
      joinMode: 'keepEverything',
      input1: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }],
      input2: [{ id: 1, age: 30 }, { id: 3, age: 50 }],
      mergeByFields: { values: [{ field1: 'id', field2: 'id' }] },
    }));
    assert(res.success === true, 'success=true');
    assert(res.data.length === 3, `output has 3 items (got ${res.data.length})`);
  });

  // ── Merge: combineAll (cartesian) ─────────────────────────────────────
  await run('[11] Merge — combineAll cartesian product', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'combine',
      combineBy: 'combineAll',
      input1: [{ a: 1 }, { a: 2 }],
      input2: [{ b: 10 }, { b: 20 }, { b: 30 }],
    }));
    assert(res.success === true, 'success=true');
    assert(res.data.length === 6, `2x3 = 6 items (got ${res.data.length})`);
  });

  // ── Merge: chooseBranch ────────────────────────────────────────────────
  await run('[12] Merge — chooseBranch picks input2', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'chooseBranch',
      chooseBranchMode: 'input2',
      input1: [{ a: 1 }],
      input2: [{ b: 2 }, { b: 3 }],
    }));
    assert(res.success === true, 'success=true');
    assert(res.data.length === 2 && res.data[0]?.b === 2, 'returned input2 unchanged');
  });

  // ── Merge: combineBySql → not implemented ─────────────────────────────
  await run('[13] Merge — combineBySql returns explanatory error', async () => {
    const res = await mergeExecutor.execute(makeRequest({
      mode: 'combineBySql',
      input1: [], input2: [],
    }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('not implemented') ?? false, 'error explains not implemented');
  });

  // ── Wait: short interval ──────────────────────────────────────────────
  await run('[14] Wait — short interval (50ms) succeeds', async () => {
    const start = Date.now();
    const res = await waitExecutor.execute(makeRequest({
      resume: 'timeInterval',
      amount: 0.05,
      unit: 'seconds',
      inputData: { foo: 'bar' },
    }));
    const elapsed = Date.now() - start;
    assert(res.success === true, 'success=true');
    assert(elapsed >= 40, `actually waited ~50ms (got ${elapsed}ms)`);
    assert(res.data?.inputData?.foo === 'bar', 'inputData passed through');
  });

  // ── Wait: long interval rejected ──────────────────────────────────────
  await run('[15] Wait — interval > 60s rejected with explanation', async () => {
    const res = await waitExecutor.execute(makeRequest({
      resume: 'timeInterval',
      amount: 5,
      unit: 'minutes',
    }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('Schedule trigger') ?? false, 'error suggests Schedule trigger');
  });

  // ── Wait: webhook mode rejected ───────────────────────────────────────
  await run('[16] Wait — webhook mode rejected', async () => {
    const res = await waitExecutor.execute(makeRequest({ resume: 'webhook' }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('pause/resume engine') ?? false, 'error explains missing engine');
  });

  // ── AI Transform: missing jsCode ──────────────────────────────────────
  await run('[17] AI Transform — missing jsCode prompts user to generate', async () => {
    const res = await aiTransformExecutor.execute(makeRequest({
      instructions: 'transform stuff',
    }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('Generate code') ?? false, "error tells user to click 'Generate code'");
  });

  // ── AI Transform: runs jsCode that returns transformed items ──────────
  await run('[18] AI Transform — runs generated jsCode', async () => {
    const res = await aiTransformExecutor.execute(makeRequest({
      jsCode: 'result = items.map(i => ({ ...i, doubled: i.n * 2 }));',
      inputData: [{ n: 1 }, { n: 2 }, { n: 3 }],
    }));
    assert(res.success === true, 'success=true');
    assert(Array.isArray(res.data) && res.data.length === 3, 'returned array of 3');
    assert(res.data[0]?.doubled === 2 && res.data[2]?.doubled === 6, 'transform applied');
  });

  // ── AI Transform: runtime error in user code ──────────────────────────
  await run('[19] AI Transform — surfaces runtime errors', async () => {
    const res = await aiTransformExecutor.execute(makeRequest({
      jsCode: 'throw new Error("user code blew up")',
      inputData: [{}],
    }));
    assert(res.success === false, 'success=false');
    assert(res.error?.includes('blew up') ?? false, 'error surfaces user message');
  });

  // ── Summary ────────────────────────────────────────────────────────────
  console.log(`\n──────────────────────────────────────────`);
  console.log(`Passed: ${passed} | Failed: ${failed}`);
  console.log(`──────────────────────────────────────────`);
  if (failed > 0) process.exit(1);
}

main();
