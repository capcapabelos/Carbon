// ═══════════════════════════════════════════════════════════════════
// lib/transformations/context.test.ts — Fase 8.3
//
// Cubre el context builder con su nuevo eje de mapping (Fase 8.3):
//   · buildInputContext preserva el shape legacy (upstream/params/user/...)
//   · expone `step` SOLO cuando stepOutputs se pasa explícitamente
//   · freeze defensivo de step entries (shallow)
//   · buildConditionContext sigue funcionando (back-compat Fase 4.5)
//   · buildOutputContext inalterado
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  buildInputContext,
  buildOutputContext,
  buildConditionContext,
} from './context';

describe('buildInputContext — ontological shape (legacy)', () => {
  it('exposes upstream, params, user, workspace, now', () => {
    const ctx = buildInputContext({
      upstream:  { id: 'x', title: 'T' },
      params:    { a: 1 },
      user:      { id: 'u1', role: 'owner', email: 'v@x.com' },
      workspace: { id: 'ws1' },
    });

    expect(ctx.upstream).toEqual({ id: 'x', title: 'T' });
    expect(ctx.params).toEqual({ a: 1 });
    expect(ctx.user).toEqual({ id: 'u1', role: 'owner', email: 'v@x.com' });
    expect(ctx.workspace).toEqual({ id: 'ws1' });
    expect(typeof ctx.now).toBe('string');
    expect(ctx.now).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('upstream defaults to null if not provided', () => {
    const ctx = buildInputContext({});
    expect(ctx.upstream).toBeNull();
  });

  it('does NOT expose `step` when stepOutputs is not passed', () => {
    const ctx = buildInputContext({ upstream: { x: 1 } });
    expect('step' in ctx).toBe(false);
  });

  it('freezes the root object + params', () => {
    const ctx = buildInputContext({ params: { a: 1 } });
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(ctx.params)).toBe(true);
  });
});

describe('buildInputContext — stepped shape (Fase 8.3)', () => {
  it('exposes `step` when stepOutputs is passed', () => {
    const stepOutputs = {
      'node-A': { output: [{ x: 1 }], truncated: false },
      'node-B': { output: [{ x: 2 }], truncated: false },
    };
    const ctx = buildInputContext({ stepOutputs });

    expect(ctx.step).toBeDefined();
    expect(ctx.step['node-A']).toEqual({ output: [{ x: 1 }], truncated: false });
    expect(ctx.step['node-B'].output[0].x).toBe(2);
  });

  it('freezes each step entry shallow', () => {
    const stepOutputs = {
      'node-A': { output: [{ x: 1 }], truncated: false },
    };
    const ctx = buildInputContext({ stepOutputs });

    expect(Object.isFrozen(ctx.step)).toBe(true);
    expect(Object.isFrozen(ctx.step['node-A'])).toBe(true);
  });

  it('exposes step: null when stepOutputs is explicitly null', () => {
    const ctx = buildInputContext({ stepOutputs: null });
    expect('step' in ctx).toBe(true);
    expect(ctx.step).toBeNull();
  });

  it('still keeps upstream=null in stepped context (no upstream passed)', () => {
    const ctx = buildInputContext({ stepOutputs: { 'n': { output: {} } } });
    expect(ctx.upstream).toBeNull();
    expect(ctx.step).toBeDefined();
  });

  it('supports both namespaces simultaneously when passed together', () => {
    // Edge case útil en tests o debugging. En prod el caller elige uno
    // según el contract, pero el builder no lo restringe.
    const ctx = buildInputContext({
      upstream:    { from: 'ot' },
      stepOutputs: { 'n': { output: {} } },
    });
    expect(ctx.upstream).toEqual({ from: 'ot' });
    expect(ctx.step['n']).toBeDefined();
  });
});

describe('buildConditionContext — back-compat Fase 4.5', () => {
  it('delegates to buildInputContext (same shape)', () => {
    const ctx = buildConditionContext({
      user:      { id: 'u', role: 'admin', email: null },
      workspace: { id: 'ws' },
      params:    { x: 1 },
    });
    expect(ctx.user.role).toBe('admin');
    expect(ctx.workspace.id).toBe('ws');
    expect(ctx.params).toEqual({ x: 1 });
    expect(ctx.upstream).toBeNull();
    expect('step' in ctx).toBe(false);
  });
});

describe('buildOutputContext — unchanged', () => {
  it('exposes item + index + response + user/workspace/now', () => {
    const ctx = buildOutputContext({
      item:      { id: 'r1' },
      index:     3,
      response:  { meta: { total: 10 } },
      user:      { id: 'u', role: 'viewer', email: null },
      workspace: { id: 'ws1' },
    });
    expect(ctx.item).toEqual({ id: 'r1' });
    expect(ctx.index).toBe(3);
    expect(ctx.response).toEqual({ meta: { total: 10 } });
    expect(ctx.user.id).toBe('u');
  });

  it('defaults index to 0', () => {
    const ctx = buildOutputContext({ item: {} });
    expect(ctx.index).toBe(0);
  });

  it('does NOT expose step namespace (output never uses stepped source)', () => {
    const ctx = buildOutputContext({ item: {} });
    expect('step' in ctx).toBe(false);
  });
});

describe('stable ISO timestamp', () => {
  it('uses provided Date when passed', () => {
    const d = new Date('2026-04-20T12:00:00Z');
    const ctx = buildInputContext({ now: d });
    expect(ctx.now).toBe('2026-04-20T12:00:00.000Z');
  });
});
