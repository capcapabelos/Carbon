// ═══════════════════════════════════════════════════════════════════
// lib/chains/chain-context.test.ts — Fase 7.1
//
// Pure-function tests del propagador de chain context. Garantiza que
// la invariante depth(child) = depth(parent)+1 se mantiene y que los
// internal params (`__upstreamExecutionId` etc.) se inyectan/extraen
// sin pérdida.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  buildChildChainContext,
  extractChainContext,
  mergeChainContextIntoParams,
  CHAIN_PARAM_UPSTREAM,
  CHAIN_PARAM_ROOT,
  CHAIN_PARAM_ROOT_TRACE,
  CHAIN_PARAM_DEPTH,
} from './chain-context';
import type { ChainSeed } from './types';

const seed: ChainSeed = {
  id:              'parent-exec-id',
  actionTypeId:    'at-1',
  workspaceId:     'ws-1',
  rootExecutionId: 'root-1',
  rootTraceId:     'trace-1',
  depth:           2,
};

describe('buildChildChainContext', () => {
  it('preserves root + trace, increments depth', () => {
    const ctx = buildChildChainContext(seed);
    expect(ctx.upstreamExecutionId).toBe('parent-exec-id');
    expect(ctx.rootExecutionId).toBe('root-1');
    expect(ctx.rootTraceId).toBe('trace-1');
    expect(ctx.depth).toBe(3);
  });

  it('coerces missing rootTraceId to empty string', () => {
    const ctx = buildChildChainContext({ ...seed, rootTraceId: null as any });
    expect(ctx.rootTraceId).toBe('');
  });
});

describe('mergeChainContextIntoParams ↔ extractChainContext', () => {
  it('round-trip preserves all fields', () => {
    const ctx = buildChildChainContext(seed);
    const params = mergeChainContextIntoParams({ foo: 'bar' }, ctx);
    expect(params.foo).toBe('bar');
    expect(params[CHAIN_PARAM_UPSTREAM]).toBe(ctx.upstreamExecutionId);
    expect(params[CHAIN_PARAM_ROOT]).toBe(ctx.rootExecutionId);
    expect(params[CHAIN_PARAM_ROOT_TRACE]).toBe(ctx.rootTraceId);
    expect(params[CHAIN_PARAM_DEPTH]).toBe(ctx.depth);

    const extracted = extractChainContext(params);
    expect(extracted).toEqual(ctx);
  });

  it('returns null when no upstream param present', () => {
    expect(extractChainContext({})).toBeNull();
    expect(extractChainContext({ foo: 'bar' })).toBeNull();
    expect(extractChainContext(undefined)).toBeNull();
  });

  it('returns null when upstream is empty string', () => {
    expect(extractChainContext({ [CHAIN_PARAM_UPSTREAM]: '' })).toBeNull();
  });

  it('falls back sensibly when root/depth missing', () => {
    const extracted = extractChainContext({
      [CHAIN_PARAM_UPSTREAM]: 'u-1',
    });
    expect(extracted).not.toBeNull();
    expect(extracted!.rootExecutionId).toBe('u-1');   // defaults to upstream
    expect(extracted!.rootTraceId).toBe('');
    expect(extracted!.depth).toBe(1);
  });
});
