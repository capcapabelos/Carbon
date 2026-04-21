// ═══════════════════════════════════════════════════════════════════
// lib/chains/loop-guard.test.ts — Fase 7.1
//
// Cubre el soft cap de depth. `detectCycle` hitea Supabase y se testea
// en integration (no acá). Aquí solo validamos la aritmética del cap,
// que es pura.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { checkDepth, MAX_CHAIN_DEPTH } from './loop-guard';

describe('checkDepth', () => {
  it('allows depth within cap', () => {
    const r = checkDepth(1);
    expect(r.allowed).toBe(true);
    expect(r.maxDepth).toBe(MAX_CHAIN_DEPTH);
  });

  it('allows depth 0 (root)', () => {
    const r = checkDepth(0);
    expect(r.allowed).toBe(true);
  });

  it('allows depth exactly at MAX_CHAIN_DEPTH', () => {
    const r = checkDepth(MAX_CHAIN_DEPTH);
    expect(r.allowed).toBe(true);
  });

  it('blocks depth above MAX_CHAIN_DEPTH', () => {
    const r = checkDepth(MAX_CHAIN_DEPTH + 1);
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe('max_depth');
    expect(r.depth).toBe(MAX_CHAIN_DEPTH + 1);
  });

  it('rejects negative depths as internal_error', () => {
    const r = checkDepth(-1);
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe('internal_error');
  });

  it('rejects NaN/Infinity as internal_error', () => {
    expect(checkDepth(NaN).allowed).toBe(false);
    expect(checkDepth(Infinity).allowed).toBe(false);
  });
});
