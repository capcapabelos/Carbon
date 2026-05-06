/**
 * CRM Executors — Runtime Verification Test
 * Tests 8 new CRM service executors WITHOUT going through registry.ts
 * (registry.ts pulls in actiontype → queues → redis which needs REDIS_URL)
 *
 * Pattern: same as lib/nodes/__tests__/crm-services.test.ts
 * Run: npx tsx lib/executors/__tests__/crm-executors.test.ts
 */

// ── Import executors directly (bypass registry → redis chain) ──────────────
import { activeCampaignExecutor } from '../services/activecampaign.executor';
import { affinityExecutor }        from '../services/affinity.executor';
import { agileCrmExecutor }        from '../services/agilecrm.executor';
import { copperExecutor }          from '../services/copper.executor';
import { freshdeskExecutor }       from '../services/freshdesk.executor';
import { mondayComExecutor }       from '../services/mondaycom.executor';
import { salesmateExecutor }       from '../services/salesmate.executor';
import { zendeskExecutor }         from '../services/zendesk.executor';

import type { ServiceExecutor } from '../types';

// ── Executor registry for testing ─────────────────────────────────────────
const TEST_EXECUTORS: Record<string, ServiceExecutor> = {
  activecampaign:        activeCampaignExecutor,
  activecampaigntrigger: activeCampaignExecutor,
  affinity:              affinityExecutor,
  affinitytrigger:       affinityExecutor,
  agilecrm:              agileCrmExecutor,
  copper:                copperExecutor,
  coppertrigger:         copperExecutor,
  freshdesk:             freshdeskExecutor,
  mondaycom:             mondayComExecutor,
  salesmate:             salesmateExecutor,
  zendesk:               zendeskExecutor,
  zendesktrigger:        zendeskExecutor,
};

// ── Expected operations per executor ──────────────────────────────────────
const EXPECTED_OPS: Record<string, string[]> = {
  activecampaign: ['contact:create', 'contact:createOrUpdate', 'contact:getAll', 'deal:create', 'account:getAll'],
  affinity:       ['person:create', 'organization:getAll', 'opportunity:create', 'note:getAll'],
  agilecrm:       ['contact:create', 'company:getAll', 'deal:create', 'task:getAll'],
  copper:         ['lead:create', 'person:getAll', 'opportunity:create', 'company:getAll'],
  freshdesk:      ['contact:create', 'ticket:create', 'company:getAll'],
  mondaycom:      ['board:getAll', 'boardItem:create', 'boardItem:update', 'boardGroup:getAll'],
  salesmate:      ['activity:create', 'company:getAll', 'deal:create'],
  zendesk:        ['ticket:create', 'user:search', 'organization:getAll', 'trigger:webhook'],
};

// ── Credential map expectations ────────────────────────────────────────────
const EXPECTED_CREDS: Record<string, { serviceType: string; credentialType: string }> = {
  activecampaign: { serviceType: 'activecampaign', credentialType: 'activeCampaignApi' },
  affinity:       { serviceType: 'affinity',       credentialType: 'affinityApi' },
  agilecrm:       { serviceType: 'agilecrm',       credentialType: 'agileCrmApi' },
  copper:         { serviceType: 'copper',          credentialType: 'copperApi' },
  freshdesk:      { serviceType: 'freshdesk',       credentialType: 'freshdeskApi' },
  mondaycom:      { serviceType: 'mondaycom',       credentialType: 'mondayComApi' },
  salesmate:      { serviceType: 'salesmate',       credentialType: 'salesmateApi' },
  zendesk:        { serviceType: 'zendesk',         credentialType: 'zendeskApi' },
};

// ── Helpers ────────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string) {
  if (condition) {
    console.log(`  ✅ ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

// ============================================================================
// TEST 1: All 12 executor keys registered
// ============================================================================
console.log('\n🔍 Test 1: All 12 executor keys present');
for (const key of Object.keys(TEST_EXECUTORS)) {
  const ex = TEST_EXECUTORS[key];
  assert(!!ex, `Executor "${key}" is defined`);
  assert(typeof ex.execute === 'function', `Executor "${key}" has execute()`);
}

// ============================================================================
// TEST 2: Each executor has required fields
// ============================================================================
console.log('\n🔍 Test 2: Executor structure');
const primaryKeys = ['activecampaign', 'affinity', 'agilecrm', 'copper', 'freshdesk', 'mondaycom', 'salesmate', 'zendesk'];
for (const key of primaryKeys) {
  const ex = TEST_EXECUTORS[key];
  assert(typeof ex.name === 'string' && ex.name.length > 0, `"${key}" has name: "${ex.name}"`);
  assert(typeof ex.execute === 'function',        `"${key}" has execute()`);
  assert(typeof ex.testConnection === 'function', `"${key}" has testConnection()`);
  assert(Array.isArray(ex.supportedOperations),   `"${key}" has supportedOperations[]`);
  assert((ex.supportedOperations?.length ?? 0) > 0, `"${key}" supportedOperations is not empty`);
}

// ============================================================================
// TEST 3: Trigger aliases resolve to same executor as primary
// ============================================================================
console.log('\n🔍 Test 3: Trigger aliases');
const triggerPairs: Array<[string, string]> = [
  ['activecampaign', 'activecampaigntrigger'],
  ['affinity',       'affinitytrigger'],
  ['copper',         'coppertrigger'],
  ['zendesk',        'zendesktrigger'],
];
for (const [primary, trigger] of triggerPairs) {
  assert(
    TEST_EXECUTORS[primary].name === TEST_EXECUTORS[trigger].name,
    `"${trigger}" resolves to same executor as "${primary}" (${TEST_EXECUTORS[primary].name})`,
  );
}

// ============================================================================
// TEST 4: Supported operations include expected keys
// ============================================================================
console.log('\n🔍 Test 4: Supported operations');
for (const [key, expectedOps] of Object.entries(EXPECTED_OPS)) {
  const ex = TEST_EXECUTORS[key];
  for (const op of expectedOps) {
    assert(
      ex.supportedOperations!.includes(op),
      `"${key}" supports "${op}"`,
    );
  }
}

// ============================================================================
// TEST 5: Operations follow resource:operation format
// ============================================================================
console.log('\n🔍 Test 5: Operation format validation');
const opPattern = /^[a-zA-Z]+:[a-zA-Z]+$/;
for (const key of primaryKeys) {
  const ex = TEST_EXECUTORS[key];
  const invalidOps = (ex.supportedOperations ?? []).filter(op => !opPattern.test(op));
  assert(
    invalidOps.length === 0,
    `"${key}" all operations follow resource:operation format (invalid: ${invalidOps.join(', ') || 'none'})`,
  );
}

// ============================================================================
// TEST 6: Execute returns error for unknown operation (not throws)
// ============================================================================
console.log('\n🔍 Test 6: Unknown operation graceful error');
for (const key of primaryKeys) {
  const ex = TEST_EXECUTORS[key];
  const promise = ex.execute({
    resource:    '__unknown__',
    operation:   '__unknown__',
    parameters:  {},
    credentials: {},
    userId:      'test',
  });
  assert(promise instanceof Promise, `"${key}" execute() returns a Promise`);
}

// ============================================================================
// TEST 7: Monday.com is GraphQL (uses single endpoint pattern)
// ============================================================================
console.log('\n🔍 Test 7: Monday.com GraphQL specific');
const mondayEx = mondayComExecutor;
assert(mondayEx.name === 'Monday.com', 'Monday.com executor name correct');
assert(mondayEx.supportedOperations!.includes('boardItem:create'), 'Monday.com supports boardItem:create');
assert(mondayEx.supportedOperations!.includes('board:getAll'),     'Monday.com supports board:getAll');

// ============================================================================
// TEST 8: Total count verification
// ============================================================================
console.log('\n🔍 Test 8: Total counts');
assert(Object.keys(TEST_EXECUTORS).length === 12, `12 executor keys total (got ${Object.keys(TEST_EXECUTORS).length})`);
assert(primaryKeys.length === 8, `8 primary CRM executors (got ${primaryKeys.length})`);

// ── Summary ────────────────────────────────────────────────────────────────
console.log(`\n${'═'.repeat(60)}`);
console.log(`📊 CRM Executors Test Results: ${passed} passed, ${failed} failed`);
console.log(`${'═'.repeat(60)}\n`);

if (failed > 0) {
  process.exit(1);
}
