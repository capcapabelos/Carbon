// lib/workers/pipelines/object-type-write-strategies/_test-helpers.ts
// ═══════════════════════════════════════════════════════════════════
// Shared `makeCtx` builder for the object_type strategy tests.
// Underscore-prefixed so vitest's auto-discovery skips it; only the
// `.test.ts` files import from here directly.
//
// Mocking note: unlike the dataset strategy tests (which mock the
// `PoolClient.query` interface), object_type strategies talk to
// `syncDatasetToObjects` via a module import — each test file does
// its own `vi.mock('@/app/api/model/objects/sync', …)` at the top
// to intercept. Sharing a mock from this helper would be awkward
// because vi.mock is statically hoisted per file.
// ═══════════════════════════════════════════════════════════════════

import type { ObjectTypeWriteContext } from './types';

export function makeCtx(overrides: Partial<ObjectTypeWriteContext> = {}): ObjectTypeWriteContext {
  return {
    objectTypeId: overrides.objectTypeId ?? 'ot-1',
    workspaceId:  overrides.workspaceId  ?? 'ws-1',
    userId:       overrides.userId       ?? 'user-1',
    datasetId:    overrides.datasetId    ?? 'ds-1',
    keyColumn:    overrides.keyColumn    ?? 'id',
    outputName:   overrides.outputName   ?? 'test output',
  };
}
