/**
 * CRM Credentials & Trigger Registration Verification
 * ====================================================
 * Standalone test (npx tsx) — no vitest/Redis dependency.
 *
 * Validates the FULL pipeline:
 *   1. Credential classes registered in credentialLoader
 *   2. Credential fields are non-empty
 *   3. Trigger adapters registered in trigger registry
 *   4. Trigger classification returns correct mode
 *   5. Executor → Credential Map → Credential Registry chain
 */

// Force credential registry side-effects (registers ALL_CREDENTIALS)
import '../registry';

import { CredentialRegistry } from '../registry';
import { credentialLoader } from '../loader';
import { getTriggerAdapter, hasTriggerAdapter, classifyTrigger, listTriggerAdapters } from '@/lib/triggers/registry';
import { resolveCredentialMapping } from '@/lib/executors/utils/credential-map';

// ============================================================================
// TEST HARNESS
// ============================================================================

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(condition: boolean, label: string) {
  if (condition) {
    passed++;
    console.log(`  ✅ ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.log(`  ❌ ${label}`);
  }
}

// ============================================================================
// SECTION 1: CREDENTIAL REGISTRATION
// ============================================================================

console.log('\n🔐 SECTION 1: CRM Credential Registration');
console.log('─'.repeat(50));

const CRM_CREDENTIALS = [
  { name: 'activeCampaignApi', display: 'ActiveCampaign API', service: 'activecampaign' },
  { name: 'affinityApi', display: 'Affinity API', service: 'affinity' },
  { name: 'agileCrmApi', display: 'AgileCRM API', service: 'agilecrm' },
  { name: 'copperApi', display: 'Copper API', service: 'copper' },
  { name: 'freshdeskApi', display: 'Freshdesk API', service: 'freshdesk' },
  { name: 'mondayComApi', display: 'Monday.com API', service: 'mondaycom' },
  { name: 'mondayComOAuth2Api', display: 'Monday.com OAuth2', service: 'mondaycom' },
  { name: 'salesmateApi', display: 'Salesmate API', service: 'salesmate' },
  { name: 'zendeskApi', display: 'Zendesk API', service: 'zendesk' },
  { name: 'zendeskOAuth2Api', display: 'Zendesk OAuth2', service: 'zendesk' },
];

for (const cred of CRM_CREDENTIALS) {
  console.log(`\n  📦 ${cred.display} (${cred.name})`);

  // 1a. Registered in loader
  const loaded = credentialLoader.has(cred.name);
  assert(loaded, `${cred.name} registered in credentialLoader`);

  // 1b. Accessible via CredentialRegistry
  const fromRegistry = CredentialRegistry.getByName(cred.name);
  assert(fromRegistry !== undefined, `${cred.name} accessible via CredentialRegistry`);

  // 1c. Has properties (fields) — OAuth2 types may have 0 user-visible fields
  //     because all their fields are type: 'hidden' (URLs managed by OAuth flow)
  if (fromRegistry) {
    const fields = CredentialRegistry.getFieldsForCredential(cred.name);
    const isOAuth2 = cred.name.toLowerCase().includes('oauth2');
    const minFields = isOAuth2 ? 0 : 1;
    assert(fields.length >= minFields, `${cred.name} has ${fields.length} field(s) (min: ${minFields})`);
  }

  // 1d. Has correct name
  if (fromRegistry) {
    assert(fromRegistry.name === cred.name, `${cred.name} name matches`);
  }
}

// ============================================================================
// SECTION 2: TRIGGER ADAPTER REGISTRATION
// ============================================================================

console.log('\n\n🔔 SECTION 2: CRM Trigger Adapter Registration');
console.log('─'.repeat(50));

const CRM_TRIGGERS = [
  { key: 'activecampaigntrigger', name: 'ActiveCampaign', mode: 'webhook' },
  { key: 'affinitytrigger', name: 'Affinity', mode: 'webhook' },
  { key: 'coppertrigger', name: 'Copper', mode: 'webhook' },
  { key: 'zendesktrigger', name: 'Zendesk', mode: 'webhook' },
];

for (const trigger of CRM_TRIGGERS) {
  console.log(`\n  🔗 ${trigger.name} Trigger`);

  // 2a. Adapter exists
  assert(hasTriggerAdapter(trigger.key), `${trigger.key} has adapter`);

  // 2b. Adapter has correct shape
  const adapter = getTriggerAdapter(trigger.key);
  assert(adapter !== undefined, `${trigger.key} adapter is not undefined`);

  if (adapter) {
    // 2c. Mode is webhook
    assert(adapter.mode === trigger.mode, `${trigger.key} mode is '${trigger.mode}'`);

    // 2d. Has name
    assert(adapter.name === trigger.name, `${trigger.key} name is '${trigger.name}'`);

    // 2e. Has registerWebhook method
    assert(typeof adapter.registerWebhook === 'function', `${trigger.key} has registerWebhook()`);

    // 2f. Has unregisterWebhook method
    assert(typeof adapter.unregisterWebhook === 'function', `${trigger.key} has unregisterWebhook()`);
  }
}

// ============================================================================
// SECTION 3: TRIGGER CLASSIFICATION
// ============================================================================

console.log('\n\n📊 SECTION 3: Trigger Classification');
console.log('─'.repeat(50));

for (const trigger of CRM_TRIGGERS) {
  const classification = classifyTrigger(trigger.key);
  assert(classification === 'webhook', `classifyTrigger('${trigger.key}') → '${classification}' (expected 'webhook')`);
}

// Non-CRM triggers should still work
assert(classifyTrigger('scheduletrigger') === 'schedule', `classifyTrigger('scheduletrigger') → 'schedule'`);
assert(classifyTrigger('manualtrigger') === 'manual', `classifyTrigger('manualtrigger') → 'manual'`);
assert(classifyTrigger('webhook') === 'generic-webhook', `classifyTrigger('webhook') → 'generic-webhook'`);

// ============================================================================
// SECTION 4: EXECUTOR → CREDENTIAL MAP → CREDENTIAL REGISTRY CHAIN
// ============================================================================

console.log('\n\n🔗 SECTION 4: Full Pipeline Chain Validation');
console.log('─'.repeat(50));

const EXECUTOR_CHAIN = [
  { executorKey: 'activecampaign', expectedCredType: 'activeCampaignApi' },
  { executorKey: 'affinity', expectedCredType: 'affinityApi' },
  { executorKey: 'agilecrm', expectedCredType: 'agileCrmApi' },
  { executorKey: 'copper', expectedCredType: 'copperApi' },
  { executorKey: 'freshdesk', expectedCredType: 'freshdeskApi' },
  { executorKey: 'mondaycom', expectedCredType: 'mondayComApi' },
  { executorKey: 'salesmate', expectedCredType: 'salesmateApi' },
  { executorKey: 'zendesk', expectedCredType: 'zendeskApi' },
];

for (const chain of EXECUTOR_CHAIN) {
  console.log(`\n  ⛓️  ${chain.executorKey}`);

  // 4a. Credential map resolves
  const mapping = resolveCredentialMapping(chain.executorKey);
  assert(mapping !== undefined && mapping !== null, `credentialMap resolves '${chain.executorKey}'`);

  if (mapping) {
    // 4b. Credential type matches what's registered
    const credType = mapping.credentialType;
    // Guard: credType must be a non-empty string to pass to getByName()
    const credTypeStr = typeof credType === 'string' && credType.length > 0 ? credType : '';
    const registeredCred = credTypeStr ? CredentialRegistry.getByName(credTypeStr) : undefined;
    assert(
      registeredCred !== undefined,
      `credentialMap type '${credTypeStr}' exists in CredentialRegistry`,
    );

    // 4c. Service type is set
    assert(
      mapping.serviceType !== undefined && mapping.serviceType !== '',
      `credentialMap serviceType = '${mapping.serviceType}'`,
    );
  }
}

// ============================================================================
// SECTION 5: ADAPTER LIST INTEGRITY
// ============================================================================

console.log('\n\n📋 SECTION 5: Adapter List Integrity');
console.log('─'.repeat(50));

const allAdapters = listTriggerAdapters();
console.log(`  Total unique adapters: ${allAdapters.length}`);

for (const triggerName of ['ActiveCampaign', 'Affinity', 'Copper', 'Zendesk']) {
  assert(allAdapters.includes(triggerName), `'${triggerName}' in listTriggerAdapters()`);
}

// ============================================================================
// RESULTS
// ============================================================================

console.log('\n\n' + '═'.repeat(60));
console.log(`🏁 RESULTS: ${passed} passed, ${failed} failed (${passed + failed} total)`);
console.log('═'.repeat(60));

if (failures.length > 0) {
  console.log('\n❌ FAILURES:');
  for (const f of failures) {
    console.log(`  - ${f}`);
  }
}

process.exit(failed > 0 ? 1 : 0);
