// lib/workers/polling/partition-plan.test.ts
import { describe, it, expect } from 'vitest';
import {
  PARTITION_ROW_INDEX_STRIDE,
  planNumericPartitions,
} from './partition-plan';

describe('planNumericPartitions', () => {
  it('splits a dense PK range into disjoint, contiguous, covering ranges', () => {
    const parts = planNumericPartitions('id', 1, 100, 4)!;
    expect(parts).not.toBeNull();
    expect(parts.length).toBe(4);
    // step = ceil(100/4)=25 → starts 1,26,51,76.
    expect(parts.map((p) => [p.lo, p.hi])).toEqual([
      [null, 26],
      [26, 51],
      [51, 76],
      [76, null],
    ]);
    // First is unbounded-low, last unbounded-high → covers rows outside [min,max] too.
    expect(parts[0].lo).toBeNull();
    expect(parts[parts.length - 1].hi).toBeNull();
  });

  it('reserves a disjoint __row_index base per partition (index * stride)', () => {
    const parts = planNumericPartitions('id', 0, 1000, 3)!;
    expect(parts.map((p) => p.rowIndexBase)).toEqual([
      0,
      PARTITION_ROW_INDEX_STRIDE,
      2 * PARTITION_ROW_INDEX_STRIDE,
    ]);
    // Bases are far enough apart that no realistic partition's rows overlap the next.
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i].rowIndexBase - parts[i - 1].rowIndexBase).toBe(PARTITION_ROW_INDEX_STRIDE);
    }
  });

  it('produces adjacent, non-overlapping half-open [lo, hi) bounds', () => {
    const parts = planNumericPartitions('id', 1, 1000, 7)!;
    for (let i = 1; i < parts.length; i++) {
      // each partition starts exactly where the previous ended (contiguous, no gap/overlap)
      expect(parts[i].lo).toBe(parts[i - 1].hi);
    }
  });

  it('clamps N to the value span (never more partitions than values)', () => {
    const parts = planNumericPartitions('id', 1, 3, 10)!;
    expect(parts.length).toBeLessThanOrEqual(3);
  });

  it('returns null when partitioning is pointless or impossible', () => {
    expect(planNumericPartitions('id', 1, 100, 1)).toBeNull(); // target 1
    expect(planNumericPartitions('id', 5, 5, 4)).toBeNull(); // single value
    expect(planNumericPartitions('id', 100, 1, 4)).toBeNull(); // hi < lo
    expect(planNumericPartitions('id', NaN, 100, 4)).toBeNull(); // non-finite bound
  });
});
