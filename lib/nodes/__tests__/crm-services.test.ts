/**
 * CRM Services — Runtime Verification Test
 * Validates that all 8 CRM integrations are correctly registered
 * and their node definitions conform to expected structure.
 */

import { appNodes, allNodes } from '../index';

// ── Expected CRM node names ──
const EXPECTED_CRM_NODES = [
  'n8n-nodes-base.activeCampaign',
  'n8n-nodes-base.activeCampaignTrigger',
  'n8n-nodes-base.affinity',
  'n8n-nodes-base.affinityTrigger',
  'n8n-nodes-base.agileCrm',
  'n8n-nodes-base.copper',
  'n8n-nodes-base.copperTrigger',
  'n8n-nodes-base.freshdesk',
  'n8n-nodes-base.mondayCom',
  'n8n-nodes-base.salesmate',
  'n8n-nodes-base.zendesk',
  'n8n-nodes-base.zendeskTrigger',
] as const;

// ── Expected credential references per node ──
const EXPECTED_CREDENTIALS: Record<string, string[]> = {
  'n8n-nodes-base.activeCampaign': ['activeCampaignApi'],
  'n8n-nodes-base.activeCampaignTrigger': ['activeCampaignApi'],
  'n8n-nodes-base.affinity': ['affinityApi'],
  'n8n-nodes-base.affinityTrigger': ['affinityApi'],
  'n8n-nodes-base.agileCrm': ['agileCrmApi'],
  'n8n-nodes-base.copper': ['copperApi'],
  'n8n-nodes-base.copperTrigger': ['copperApi'],
  'n8n-nodes-base.freshdesk': ['freshdeskApi'],
  'n8n-nodes-base.mondayCom': ['mondayComApi', 'mondayComOAuth2Api'],
  'n8n-nodes-base.salesmate': ['salesmateApi'],
  'n8n-nodes-base.zendesk': ['zendeskApi', 'zendeskOAuth2Api'],
  'n8n-nodes-base.zendeskTrigger': ['zendeskApi', 'zendeskOAuth2Api'],
};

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

// ── Test 1: All CRM nodes exist in appNodes ──
console.log('\n🔍 Test 1: Registry Presence');
const appNodeNames = appNodes.map(n => n.name);
for (const name of EXPECTED_CRM_NODES) {
  assert(appNodeNames.includes(name), `${name} exists in appNodes`);
}

// ── Test 2: Node structure validation ──
console.log('\n🔍 Test 2: Node Structure');
for (const name of EXPECTED_CRM_NODES) {
  const node = appNodes.find(n => n.name === name);
  if (!node) continue;
  assert(!!node.displayName, `${name} has displayName: "${node.displayName}"`);
  assert(Array.isArray(node.inputs) || node.inputs === undefined, `${name} has inputs array`);
  assert(Array.isArray(node.outputs), `${name} has outputs array`);
  assert(Array.isArray(node.properties) && node.properties.length > 0, `${name} has properties`);
  assert(!!node.codex, `${name} has codex metadata`);
}

// ── Test 3: Trigger nodes have correct group ──
console.log('\n🔍 Test 3: Trigger Nodes');
const triggerNames = EXPECTED_CRM_NODES.filter(n => n.includes('Trigger'));
for (const name of triggerNames) {
  const node = appNodes.find(n => n.name === name);
  if (!node) continue;
  assert(node.group.includes('trigger'), `${name} group is "trigger"`);
  assert(Array.isArray(node.inputs) && node.inputs.length === 0, `${name} has no inputs (trigger starts flow)`);
  assert(Array.isArray(node.webhooks) && node.webhooks.length > 0, `${name} has webhook definitions`);
}

// ── Test 4: Credential references ──
console.log('\n🔍 Test 4: Credential References');
for (const [nodeName, expectedCreds] of Object.entries(EXPECTED_CREDENTIALS)) {
  const node = appNodes.find(n => n.name === nodeName);
  if (!node) continue;
  const credNames = (node.credentials || []).map(c => c.name);
  for (const cred of expectedCreds) {
    assert(credNames.includes(cred), `${nodeName} references credential "${cred}"`);
  }
}

// ── Test 5: No duplicate node names ──
console.log('\n🔍 Test 5: No Duplicates');
const seen = new Set<string>();
let hasDuplicates = false;
for (const node of appNodes) {
  if (seen.has(node.name)) {
    console.error(`  ❌ DUPLICATE: ${node.name}`);
    hasDuplicates = true;
    failed++;
  }
  seen.add(node.name);
}
if (!hasDuplicates) {
  assert(true, 'No duplicate node names in appNodes');
}

// ── Test 6: Total count ──
console.log('\n🔍 Test 6: Total Count');
assert(appNodes.length >= 92, `appNodes has ${appNodes.length} entries (expected ≥92)`);
assert(allNodes.length >= 100, `allNodes has ${allNodes.length} entries (expected ≥100)`);

// ── Summary ──
console.log(`\n${'═'.repeat(50)}`);
console.log(`📊 Results: ${passed} passed, ${failed} failed`);
console.log(`${'═'.repeat(50)}\n`);

if (failed > 0) {
  process.exit(1);
}
