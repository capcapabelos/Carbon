// lib/notebooks/cellSnapshots.test.ts
//
// Coverage for the cell-diff algorithm (`diffCells`). The capture +
// persist path needs a live JupyterHub + Supabase so it's exercised
// in integration tests; the pure diff function is unit-testable.

import { describe, expect, it } from 'vitest';
import { diffCells, type NotebookCell } from './cellSnapshots';

function code(id: string | undefined, source: string): NotebookCell {
  return { id, cell_type: 'code', source };
}

function md(id: string | undefined, source: string): NotebookCell {
  return { id, cell_type: 'markdown', source };
}

describe('diffCells — id-based matching (nbformat 4.5+)', () => {
  it('reports unchanged when every cell on both sides has the same id + source', () => {
    const a: NotebookCell[] = [code('c1', 'print(1)'), code('c2', 'print(2)')];
    const b: NotebookCell[] = [code('c1', 'print(1)'), code('c2', 'print(2)')];
    const diff = diffCells(a, b);
    expect(diff).toHaveLength(2);
    expect(diff.every((d) => d.kind === 'unchanged')).toBe(true);
  });

  it('reports added when head has a cell base does not', () => {
    const head: NotebookCell[] = [code('c1', 'print(1)'), code('c2', 'print(2)')];
    const base: NotebookCell[] = [code('c1', 'print(1)')];
    const diff = diffCells(head, base);
    const added = diff.filter((d) => d.kind === 'added');
    expect(added).toHaveLength(1);
    expect(added[0].cellId).toBe('c2');
    expect(added[0].headSource).toBe('print(2)');
    expect(added[0].baseSource).toBeNull();
  });

  it('reports removed when base has a cell head does not', () => {
    const head: NotebookCell[] = [code('c1', 'print(1)')];
    const base: NotebookCell[] = [code('c1', 'print(1)'), code('c2', 'print(2)')];
    const diff = diffCells(head, base);
    const removed = diff.filter((d) => d.kind === 'removed');
    expect(removed).toHaveLength(1);
    expect(removed[0].cellId).toBe('c2');
    expect(removed[0].baseSource).toBe('print(2)');
    expect(removed[0].headSource).toBeNull();
  });

  it('reports modified when same id has different source', () => {
    const head: NotebookCell[] = [code('c1', 'print(1)')];
    const base: NotebookCell[] = [code('c1', 'print(2)')];
    const diff = diffCells(head, base);
    expect(diff).toHaveLength(1);
    expect(diff[0].kind).toBe('modified');
    expect(diff[0].headSource).toBe('print(1)');
    expect(diff[0].baseSource).toBe('print(2)');
  });

  it('is order-independent (cells reordered → all unchanged)', () => {
    const head: NotebookCell[] = [code('c1', 'a'), code('c2', 'b')];
    const base: NotebookCell[] = [code('c2', 'b'), code('c1', 'a')];
    const diff = diffCells(head, base);
    expect(diff.every((d) => d.kind === 'unchanged')).toBe(true);
    // Order in diff output follows head, not base.
    expect(diff[0].cellId).toBe('c1');
    expect(diff[1].cellId).toBe('c2');
  });

  it('handles a mix of all four kinds in one diff', () => {
    const head: NotebookCell[] = [
      code('c1', 'a'),          // unchanged
      code('c2', 'b-new'),      // modified
      code('c4', 'd'),          // added
    ];
    const base: NotebookCell[] = [
      code('c1', 'a'),          // unchanged
      code('c2', 'b-old'),      // modified (source diff)
      code('c3', 'c'),          // removed (not in head)
    ];
    const diff = diffCells(head, base);
    const byKind = diff.reduce<Record<string, number>>((m, d) => {
      m[d.kind] = (m[d.kind] ?? 0) + 1;
      return m;
    }, {});
    expect(byKind).toEqual({ unchanged: 1, modified: 1, added: 1, removed: 1 });
  });
});

describe('diffCells — position fallback (no ids)', () => {
  it('falls back to position matching when any cell lacks an id', () => {
    const head: NotebookCell[] = [code(undefined, 'print(1)'), code(undefined, 'print(2)')];
    const base: NotebookCell[] = [code(undefined, 'print(1)'), code(undefined, 'print(2)')];
    const diff = diffCells(head, base);
    expect(diff.every((d) => d.kind === 'unchanged')).toBe(true);
    expect(diff[0].cellId).toBe('pos:0');
    expect(diff[1].cellId).toBe('pos:1');
  });

  it('detects added cells at the tail in position mode', () => {
    const head: NotebookCell[] = [
      code(undefined, 'x'),
      code(undefined, 'y'),
    ];
    const base: NotebookCell[] = [
      code(undefined, 'x'),
    ];
    const diff = diffCells(head, base);
    expect(diff).toHaveLength(2);
    expect(diff[0].kind).toBe('unchanged');
    expect(diff[1].kind).toBe('added');
    expect(diff[1].headSource).toBe('y');
  });

  it('detects modified cells at the same position', () => {
    const head: NotebookCell[] = [code(undefined, 'A')];
    const base: NotebookCell[] = [code(undefined, 'B')];
    const diff = diffCells(head, base);
    expect(diff[0].kind).toBe('modified');
  });

  it('reordering counts as modifications in position mode (known limitation)', () => {
    // Position matching can't detect a swap as "unchanged with
    // reorder" — both positions look modified. This is the trade-off
    // for not having stable ids; the diff is noisier but still works.
    const head: NotebookCell[] = [code(undefined, 'a'), code(undefined, 'b')];
    const base: NotebookCell[] = [code(undefined, 'b'), code(undefined, 'a')];
    const diff = diffCells(head, base);
    expect(diff.every((d) => d.kind === 'modified')).toBe(true);
  });
});

describe('diffCells — mixed id presence', () => {
  it('uses position fallback when only one side has ids', () => {
    // Head has ids, base doesn't — we can't reliably match, so we
    // fall back to position matching for the whole diff.
    const head: NotebookCell[] = [code('c1', 'a')];
    const base: NotebookCell[] = [code(undefined, 'a')];
    const diff = diffCells(head, base);
    expect(diff).toHaveLength(1);
    expect(diff[0].kind).toBe('unchanged');
  });
});

describe('diffCells — preserves cell_type and source on both sides', () => {
  it('markdown cells carry cell_type through the diff', () => {
    const head: NotebookCell[] = [md('m1', '# Hello')];
    const base: NotebookCell[] = [md('m1', '# Hi')];
    const diff = diffCells(head, base);
    expect(diff[0].cellType).toBe('markdown');
    expect(diff[0].kind).toBe('modified');
  });

  it('a code → markdown change at the same position is "modified"', () => {
    const head: NotebookCell[] = [code(undefined, 'x')];
    const base: NotebookCell[] = [md(undefined, 'x')];
    const diff = diffCells(head, base);
    expect(diff[0].kind).toBe('modified');
  });
});

describe('diffCells — empty inputs', () => {
  it('both empty → empty diff', () => {
    expect(diffCells([], [])).toEqual([]);
  });

  it('head only → all added', () => {
    const head: NotebookCell[] = [code('c1', 'x'), code('c2', 'y')];
    const diff = diffCells(head, []);
    expect(diff).toHaveLength(2);
    expect(diff.every((d) => d.kind === 'added')).toBe(true);
  });

  it('base only → all removed', () => {
    const base: NotebookCell[] = [code('c1', 'x')];
    const diff = diffCells([], base);
    expect(diff).toHaveLength(1);
    expect(diff[0].kind).toBe('removed');
  });
});
