// lib/datasets/reconcilers/types.ts
//
// Common shape for every consumer-kind reconciler. The orchestrator
// (lib/datasets/reconcileSchemaImpact.ts) calls into one of these
// per dependency, gets back the health verdict + whether a Tier 1
// auto-fix was applied + a structured break-reason, and persists
// the result on schema_dependencies.

import type { DependencyRow } from '../schemaDependencies';
import type { SchemaImpact } from '../computeSchemaImpact';

export type HealthStatus = 'healthy' | 'degraded' | 'broken';

export interface ReconcilerInput {
  dependency: DependencyRow;
  impact: SchemaImpact;
  newVersionId: string;
}

export interface ReconcilerResult {
  /** New health_status to persist on the dependency row. */
  healthStatus: HealthStatus;
  /** True when a Tier 1 mutation was applied to the consumer
   *  itself (e.g. property deprecated, widget marked broken). */
  autoFixed: boolean;
  /** Structured payload persisted as `last_break_reason` jsonb when
   *  the dependency is unhealthy. NULL for healthy results. */
  breakReason: Record<string, unknown> | null;
  /** Optional log line for the orchestrator to emit. */
  notes?: string;
}

export type Reconciler = (input: ReconcilerInput) => Promise<ReconcilerResult>;
