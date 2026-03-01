// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/index.ts — Executor Registration
//
// Import this module to register all implemented action executors.
// The WorkspaceRegistry holds action DEFINITIONS (metadata).
// This file connects them to their EXECUTORS (runtime functions).
//
// Pattern:
//   1. Import the executor function
//   2. Register it with WorkspaceRegistry.registerExecutor(id, fn)
//   3. Done — executor.ts can now dispatch to it
//
// When adding a new executor:
//   1. Create the file in this directory
//   2. Add the import + registration below
//   3. The action definition already exists in registry.ts
// ═══════════════════════════════════════════════════════════════════

import { WorkspaceRegistry } from '../registry';

// ── Phase 2: Core Transformers ──
import { fieldDistribution } from './field-distribution';
import { completenessAudit } from './completeness-audit';
import { deduplicate } from './deduplicate';
import { normalizeField } from './normalize-field';
import { deriveField } from './derive-field';

// ── Phase 3: Core Reasoners ──
import { explainPattern } from './explain-pattern';
import { anomalyExplain } from './anomaly-explain';
import { suggestSchema } from './suggest-schema';
import { findHiddenSegments } from './find-hidden-segments';

// ── Phase 4: Generators ──
import { generateReport } from './generate-report';
import { writeSummary } from './write-summary';
import { createMonitorRule } from './create-monitor-rule';
import { draftCommunication } from './draft-communication';

// ── Phase 5: Meta-Reasoning ──
import { evaluateDataQuality } from './evaluate-data-quality';
import { proposeNextAction } from './propose-next-action';
import { gapAnalysis } from './gap-analysis';
import { updateIntent } from './update-intent';

// ════════════════════════════════════════════════════════════════
// REGISTER EXECUTORS
// ════════════════════════════════════════════════════════════════

// Transformers → Analysis
WorkspaceRegistry.registerExecutor('workspace.transformer.field_distribution', fieldDistribution);
WorkspaceRegistry.registerExecutor('workspace.transformer.completeness_audit', completenessAudit);

// Transformers → Mutation
WorkspaceRegistry.registerExecutor('workspace.transformer.deduplicate', deduplicate);
WorkspaceRegistry.registerExecutor('workspace.transformer.normalize_field', normalizeField);

// Transformers → Enrichment
WorkspaceRegistry.registerExecutor('workspace.transformer.derive_field', deriveField);

// Reasoners → Insight
WorkspaceRegistry.registerExecutor('workspace.reasoner.explain_pattern', explainPattern);
WorkspaceRegistry.registerExecutor('workspace.reasoner.anomaly_explain', anomalyExplain);

// Reasoners → Suggestion
WorkspaceRegistry.registerExecutor('workspace.reasoner.suggest_schema', suggestSchema);

// Reasoners → Discovery
WorkspaceRegistry.registerExecutor('workspace.reasoner.find_hidden_segments', findHiddenSegments);

// Generators → Documents
WorkspaceRegistry.registerExecutor('workspace.generator.generate_report', generateReport);
WorkspaceRegistry.registerExecutor('workspace.generator.write_summary', writeSummary);

// Generators → Rules
WorkspaceRegistry.registerExecutor('workspace.generator.create_monitor_rule', createMonitorRule);

// Generators → Communication
WorkspaceRegistry.registerExecutor('workspace.generator.draft_communication', draftCommunication);

// Meta → Evaluation
WorkspaceRegistry.registerExecutor('workspace.meta.evaluate_data_quality', evaluateDataQuality);

// Meta → Planning
WorkspaceRegistry.registerExecutor('workspace.meta.propose_next_action', proposeNextAction);
WorkspaceRegistry.registerExecutor('workspace.meta.gap_analysis', gapAnalysis);

// Meta → Intent
WorkspaceRegistry.registerExecutor('workspace.meta.update_intent', updateIntent);

// ════════════════════════════════════════════════════════════════
// STATUS
// ════════════════════════════════════════════════════════════════

const implemented = [
  // Phase 2 — Transformers
  'workspace.transformer.field_distribution',
  'workspace.transformer.completeness_audit',
  'workspace.transformer.deduplicate',
  'workspace.transformer.normalize_field',
  'workspace.transformer.derive_field',
  // Phase 3 — Reasoners
  'workspace.reasoner.explain_pattern',
  'workspace.reasoner.anomaly_explain',
  'workspace.reasoner.suggest_schema',
  'workspace.reasoner.find_hidden_segments',
  // Phase 4 — Generators
  'workspace.generator.generate_report',
  'workspace.generator.write_summary',
  'workspace.generator.create_monitor_rule',
  'workspace.generator.draft_communication',
  // Phase 5 — Meta-Reasoning
  'workspace.meta.evaluate_data_quality',
  'workspace.meta.propose_next_action',
  'workspace.meta.gap_analysis',
  'workspace.meta.update_intent',
];

console.log(
  `[Workspace] ✓ ${implemented.length} action executors registered`,
  `(${WorkspaceRegistry.count()} total actions defined)`,
);

export { implemented };