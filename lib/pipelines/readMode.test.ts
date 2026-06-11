// lib/pipelines/readMode.test.ts
// ═══════════════════════════════════════════════════════════════════
// Locks the read-mode business logic:
//   1. resolveReadMode — legacy/forward/unknown values → snapshot.
//   2. resolveEffectiveReadMode — the load-bearing rule: incremental
//      only survives with an APPEND/UPDATE transaction; snapshot-only
//      inputs downgrade with a reason ("has no effect").
//   3. Catalog completeness for the Example modal.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import {
  resolveReadMode,
  resolveEffectiveReadMode,
  propagateReadModes,
  readModeLabel,
  DEFAULT_READ_MODE,
  READ_MODE_CATALOG,
  readModeCatalogEntry,
} from './readMode';

describe('resolveReadMode', () => {
  it('keeps incremental, coerces everything else to snapshot', () => {
    expect(resolveReadMode('incremental')).toBe('incremental');
    expect(resolveReadMode('snapshot')).toBe('snapshot');
    expect(resolveReadMode(undefined)).toBe('snapshot');
    expect(resolveReadMode(null)).toBe('snapshot');
    expect(resolveReadMode('SNAPSHOT')).toBe('snapshot'); // case-sensitive guard
    expect(resolveReadMode('garbage')).toBe('snapshot');
    expect(DEFAULT_READ_MODE).toBe('snapshot');
  });
});

describe('resolveEffectiveReadMode', () => {
  it('snapshot request is always snapshot, never downgraded', () => {
    expect(resolveEffectiveReadMode('snapshot', [])).toEqual({
      requested: 'snapshot', effective: 'snapshot', downgraded: false, reason: null,
    });
    expect(resolveEffectiveReadMode('snapshot', ['APPEND']).effective).toBe('snapshot');
  });

  it('incremental on a SNAPSHOT-only input downgrades with a reason (the no-op case)', () => {
    const r = resolveEffectiveReadMode('incremental', ['SNAPSHOT', 'SNAPSHOT']);
    expect(r.effective).toBe('snapshot');
    expect(r.downgraded).toBe(true);
    expect(r.reason).toMatch(/no effect/i);
  });

  it('incremental on an input with no transaction history downgrades', () => {
    expect(resolveEffectiveReadMode('incremental', []).downgraded).toBe(true);
  });

  it('incremental survives once an APPEND transaction is present', () => {
    const r = resolveEffectiveReadMode('incremental', ['SNAPSHOT', 'APPEND']);
    expect(r.effective).toBe('incremental');
    expect(r.downgraded).toBe(false);
    expect(r.reason).toBeNull();
  });

  it('additive UPDATE also enables incremental', () => {
    expect(resolveEffectiveReadMode('incremental', ['UPDATE']).effective).toBe('incremental');
  });

  it('reflects today\'s substrate: SNAPSHOT-only history is always a no-op for incremental', () => {
    // Mirrors the live state — every dataset is SNAPSHOT-written today.
    const r = resolveEffectiveReadMode('incremental', ['SNAPSHOT']);
    expect(r.effective).toBe('snapshot');
  });
});

describe('propagateReadModes', () => {
  const ds = (id: string, mode?: 'incremental' | 'snapshot') => ({ id, type: 'dataset', data: mode ? { defaultReadMode: mode } : {} });
  const op = (id: string, type: string) => ({ id, type, data: {} });
  const edge = (source: string, target: string) => ({ source, target });

  it('a dataset carries its own requested mode (default snapshot)', () => {
    const m = propagateReadModes([ds('a', 'incremental'), ds('b')], []);
    expect(m.get('a')).toBe('incremental');
    expect(m.get('b')).toBe('snapshot');
  });

  it('a transform inherits its single source — incremental flows down a chain', () => {
    // ds(incr) → t1 → t2
    const m = propagateReadModes(
      [ds('ds', 'incremental'), op('t1', 'transform_path'), op('t2', 'transform_path')],
      [edge('ds', 't1'), edge('t1', 't2')],
    );
    expect(m.get('t1')).toBe('incremental');
    expect(m.get('t2')).toBe('incremental');
  });

  it('a snapshot source keeps the downstream snapshot', () => {
    const m = propagateReadModes(
      [ds('ds', 'snapshot'), op('t1', 'transform_path')],
      [edge('ds', 't1')],
    );
    expect(m.get('t1')).toBe('snapshot');
  });

  it('a join is incremental only when BOTH inputs are incremental', () => {
    const base = [op('j', 'pipeline_join')];
    const bothIncr = propagateReadModes(
      [ds('l', 'incremental'), ds('r', 'incremental'), ...base],
      [edge('l', 'j'), edge('r', 'j')],
    );
    expect(bothIncr.get('j')).toBe('incremental');

    const mixed = propagateReadModes(
      [ds('l', 'incremental'), ds('r', 'snapshot'), ...base],
      [edge('l', 'j'), edge('r', 'j')],
    );
    expect(mixed.get('j')).toBe('snapshot');
  });

  it('a split (1 input → 2 branches) inherits its input mode; downstream of each branch follows', () => {
    // ds(incr) → split → (matched)→ out
    const m = propagateReadModes(
      [ds('ds', 'incremental'), op('sp', 'pipeline_split'), op('out', 'pipeline_output')],
      [edge('ds', 'sp'), edge('sp', 'out')],
    );
    expect(m.get('sp')).toBe('incremental');
    expect(m.get('out')).toBe('incremental');
  });

  it('a disconnected operator and source connectors default to snapshot', () => {
    const m = propagateReadModes([op('t', 'transform_path'), { id: 's', type: 'source', data: {} }], []);
    expect(m.get('t')).toBe('snapshot');
    expect(m.get('s')).toBe('snapshot');
  });

  it('survives a malformed cyclic spec without looping', () => {
    const m = propagateReadModes(
      [op('a', 'transform_path'), op('b', 'transform_path')],
      [edge('a', 'b'), edge('b', 'a')],
    );
    expect(m.get('a')).toBe('snapshot');
    expect(m.get('b')).toBe('snapshot');
  });
});

// Exhaustive coverage of "what the Example promises" across every DAG
// shape the builder supports: dataset → transform→transform, split→…,
// join (all input-mode combos), model, and both output kinds — plus the
// incrementality-breaking transforms that must force snapshot.
describe('propagateReadModes — exhaustive combinations', () => {
  const ds = (id: string, mode?: 'incremental' | 'snapshot') => ({ id, type: 'dataset', data: mode ? { defaultReadMode: mode } : {} });
  const tp = (id: string, widgets?: { type: string }[]) => ({ id, type: 'transform_path', data: { widgetSnapshot: widgets ?? [{ type: 'Filter rows' }] } });
  const split = (id: string) => ({ id, type: 'pipeline_split', data: {} });
  const join = (id: string) => ({ id, type: 'pipeline_join', data: {} });
  const model = (id: string) => ({ id, type: 'model', data: {} });
  const out = (id: string) => ({ id, type: 'pipeline_output', data: {} });
  const e = (source: string, target: string) => ({ source, target });
  const AGG = [{ type: 'Aggregate' }];
  const SAFE = [{ type: 'Filter rows' }, { type: 'Round' }];

  it('dataset(incr) → transform → transform → output: incremental end to end', () => {
    const m = propagateReadModes(
      [ds('d', 'incremental'), tp('t1', SAFE), tp('t2', SAFE), out('o')],
      [e('d', 't1'), e('t1', 't2'), e('t2', 'o')],
    );
    expect([m.get('t1'), m.get('t2'), m.get('o')]).toEqual(['incremental', 'incremental', 'incremental']);
  });

  it('an Aggregate mid-chain forces itself AND everything downstream to snapshot', () => {
    // d(incr) → t1(safe) → t2(Aggregate) → t3(safe) → output
    const m = propagateReadModes(
      [ds('d', 'incremental'), tp('t1', SAFE), tp('t2', AGG), tp('t3', SAFE), out('o')],
      [e('d', 't1'), e('t1', 't2'), e('t2', 't3'), e('t3', 'o')],
    );
    expect(m.get('t1')).toBe('incremental');   // before the aggregation
    expect(m.get('t2')).toBe('snapshot');       // the aggregation itself
    expect(m.get('t3')).toBe('snapshot');       // downstream inherits the recompute
    expect(m.get('o')).toBe('snapshot');
  });

  it('every breaking transform forces snapshot; every row-wise one preserves incremental', () => {
    for (const t of ['Aggregate', 'Pivot', 'Rollup', 'Window', 'Top rows', 'Order by', 'Drop duplicates', 'Limit', 'Sample']) {
      const m = propagateReadModes([ds('d', 'incremental'), tp('t', [{ type: t }])], [e('d', 't')]);
      expect(m.get('t'), `${t} must break`).toBe('snapshot');
    }
    for (const t of ['Filter rows', 'Round', 'Unpivot', 'Coalesce', 'Map values', 'Fill nulls', 'Rename column', 'Parse JSON string']) {
      const m = propagateReadModes([ds('d', 'incremental'), tp('t', [{ type: t }])], [e('d', 't')]);
      expect(m.get('t'), `${t} must preserve`).toBe('incremental');
    }
  });

  it('split → transform (each branch): inherits the input mode', () => {
    const incr = propagateReadModes([ds('d', 'incremental'), split('s'), tp('t', SAFE)], [e('d', 's'), e('s', 't')]);
    expect([incr.get('s'), incr.get('t')]).toEqual(['incremental', 'incremental']);
    const snap = propagateReadModes([ds('d', 'snapshot'), split('s'), tp('t', SAFE)], [e('d', 's'), e('s', 't')]);
    expect([snap.get('s'), snap.get('t')]).toEqual(['snapshot', 'snapshot']);
  });

  it('join: incremental only when BOTH sides incremental (every combo)', () => {
    const combos: [('incremental' | 'snapshot'), ('incremental' | 'snapshot'), string][] = [
      ['incremental', 'incremental', 'incremental'],
      ['incremental', 'snapshot', 'snapshot'],
      ['snapshot', 'incremental', 'snapshot'],
      ['snapshot', 'snapshot', 'snapshot'],
    ];
    for (const [l, r, want] of combos) {
      const m = propagateReadModes(
        [ds('l', l), ds('r', r), join('j'), out('o')],
        [e('l', 'j'), e('r', 'j'), e('j', 'o')],
      );
      expect(m.get('j'), `${l}+${r}`).toBe(want);
      expect(m.get('o')).toBe(want);
    }
  });

  it('join where one side passed through an Aggregate transform → snapshot', () => {
    // l(incr) → tAgg → join ; r(incr) → join  ⇒ tAgg snapshot ⇒ join snapshot
    const m = propagateReadModes(
      [ds('l', 'incremental'), tp('tAgg', AGG), ds('r', 'incremental'), join('j')],
      [e('l', 'tAgg'), e('tAgg', 'j'), e('r', 'j')],
    );
    expect(m.get('tAgg')).toBe('snapshot');
    expect(m.get('j')).toBe('snapshot');
  });

  it('model → output: row-wise prediction inherits the input mode', () => {
    const m = propagateReadModes(
      [ds('d', 'incremental'), tp('t', SAFE), model('mdl'), out('o')],
      [e('d', 't'), e('t', 'mdl'), e('mdl', 'o')],
    );
    expect([m.get('mdl'), m.get('o')]).toEqual(['incremental', 'incremental']);
  });

  it('both output kinds inherit their source mode', () => {
    const m = propagateReadModes(
      [ds('d', 'incremental'), out('dsOut'), out('otOut')],
      [e('d', 'dsOut'), e('d', 'otOut')],
    );
    expect([m.get('dsOut'), m.get('otOut')]).toEqual(['incremental', 'incremental']);
  });

  it('diamond: dataset fans out to two transforms that rejoin — consistent', () => {
    // d(incr) → t1, d → t2 ; (t1,t2) → join → out
    const m = propagateReadModes(
      [ds('d', 'incremental'), tp('t1', SAFE), tp('t2', SAFE), join('j'), out('o')],
      [e('d', 't1'), e('d', 't2'), e('t1', 'j'), e('t2', 'j'), e('j', 'o')],
    );
    expect([m.get('t1'), m.get('t2'), m.get('j'), m.get('o')]).toEqual(['incremental', 'incremental', 'incremental', 'incremental']);
  });

  it('diamond where one branch aggregates → the join (and output) snapshot', () => {
    const m = propagateReadModes(
      [ds('d', 'incremental'), tp('t1', SAFE), tp('t2', AGG), join('j'), out('o')],
      [e('d', 't1'), e('d', 't2'), e('t1', 'j'), e('t2', 'j'), e('j', 'o')],
    );
    expect(m.get('t1')).toBe('incremental');
    expect(m.get('t2')).toBe('snapshot');
    expect(m.get('j')).toBe('snapshot');
    expect(m.get('o')).toBe('snapshot');
  });
});

describe('catalog', () => {
  it('labels', () => {
    expect(readModeLabel('snapshot')).toBe('Snapshot');
    expect(readModeLabel('incremental')).toBe('Incremental');
  });

  it('has both modes with description + bullets for the Example modal', () => {
    expect(READ_MODE_CATALOG.map((e) => e.value)).toEqual(['snapshot', 'incremental']);
    for (const e of READ_MODE_CATALOG) {
      expect(e.description.length).toBeGreaterThan(0);
      expect(e.bestUsedWhen.length).toBeGreaterThan(0);
      expect(e.bestUsedWhen.every((b) => b.title && b.detail)).toBe(true);
    }
    expect(readModeCatalogEntry('incremental').value).toBe('incremental');
  });
});
