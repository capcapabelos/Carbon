// lib/workers/pipelines/dataset-write-strategies/_test-helpers.ts
// ═══════════════════════════════════════════════════════════════════
// Shared fixtures for the strategy unit tests. Underscore-prefixed so
// vitest's auto-discovery + glob patterns (anything that matches
// `*.test.ts`) skip it; only the test files import from here.
//
// D·5 · aquí vivía también un `makeMockClient`: mientras las estrategias
// EJECUTABAN su sentencia contra el plano de datos de Postgres, la única
// forma de probarlas era capturar lo que le habrían mandado a un
// `PoolClient`. Ya no ejecutan nada — componen SQL y lo devuelven — así
// que las pruebas miran el valor de retorno directamente y el mock sobra.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { WriteContext } from './types';
import type { DatasetOutputNodeSpec } from '../dataset-output-materialiser';

/** Single-source minimal `WriteContext` for strategy tests. Override
 *  any field per test — defaults are deliberately small so the SQL
 *  output stays short and easy to eyeball. */
export function makeCtx(overrides: Partial<WriteContext> = {}): WriteContext {
  const upstreamSchema: SchemaColumn[] = overrides.upstreamSchema ?? [
    { name: 'id',   type: 'Integer', nullable: false },
    { name: 'name', type: 'String',  nullable: true  },
  ];
  const outputSchema: SchemaColumn[] = overrides.outputSchema ?? upstreamSchema;
  const output: DatasetOutputNodeSpec = overrides.output ?? {
    outputId: 'out_1',
    name: 'test output',
    sourceDatasetId: 'src-ds',
  };
  return {
    sourceDatasetId:   overrides.sourceDatasetId   ?? 'src-ds',
    // The materialiser always hands the strategy a source hydrated into a TEMP
    // for this transaction (`resolvePipelineSource`) — never a base table.
    sourceTable:       overrides.sourceTable       ?? '__src_hydrated_1',
    primaryKeys:       overrides.primaryKeys       ?? [],
    upstreamSchema,
    outputSchema,
    output,
    sourceDelta:       overrides.sourceDelta,
  };
}
