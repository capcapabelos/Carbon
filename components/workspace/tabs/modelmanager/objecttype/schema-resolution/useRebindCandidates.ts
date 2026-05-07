// components/workspace/tabs/modelmanager/objecttype/schema-resolution/useRebindCandidates.ts
//
// Loads the column pool for the rebind picker — every column from
// every dataset already linked as a backing source for the
// object_type. Cross-dataset rebind capability ships in B; the
// hook does not load schemas of UN-linked datasets, since adding a
// new dataset is the job of the existing /api/model 'datasets'
// resource flow.
//
// Reuses /api/model/schema?datasetId=X (the same endpoint the PK
// picker hits) so the column shape + sample values match the
// existing source-of-truth.

'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CandidateColumn } from '@/lib/datasets/computeRebindSuggestions';

export interface RebindDatasetMeta {
  datasetId: string;
  datasetName?: string | null;
}

export interface UseRebindCandidatesState {
  candidates: CandidateColumn[];
  loadingDatasets: Set<string>;
  errors: Map<string, string>;
  /** True only on first load; switches to false after every dataset
   *  resolved (success or error). */
  initialLoading: boolean;
}

export function useRebindCandidates(
  datasets: RebindDatasetMeta[] | null | undefined,
): UseRebindCandidatesState {
  const [columnsByDs, setColumnsByDs] = useState<
    Map<string, { columns: CandidateColumn[]; error?: string }>
  >(() => new Map());
  const [loadingDatasets, setLoadingDatasets] = useState<Set<string>>(
    () => new Set(),
  );

  // Stabilize the datasets list so we don't rerun fetches on every
  // parent re-render — the array reference will change but the
  // contents typically don't.
  const datasetsKey = useMemo(
    () =>
      (datasets ?? [])
        .map((d) => d.datasetId)
        .filter(Boolean)
        .sort()
        .join('|'),
    [datasets],
  );

  useEffect(() => {
    if (!datasets || datasets.length === 0) return;
    let cancelled = false;
    const toFetch = datasets.filter(
      (d) => d.datasetId && !columnsByDs.has(d.datasetId),
    );
    if (toFetch.length === 0) return;

    setLoadingDatasets((prev) => {
      const next = new Set(prev);
      toFetch.forEach((d) => next.add(d.datasetId));
      return next;
    });

    type FetchResult = {
      ds: RebindDatasetMeta;
      cols: CandidateColumn[];
      error?: string;
    };

    Promise.all(
      toFetch.map(async (ds): Promise<FetchResult> => {
        try {
          const res = await fetch(
            `/api/model/schema?datasetId=${encodeURIComponent(ds.datasetId)}`,
          );
          if (!res.ok) {
            return { ds, cols: [], error: `HTTP ${res.status}` };
          }
          const json = await res.json();
          const cols: CandidateColumn[] = (json.columns ?? []).map((c: any) => ({
            name: String(c.name),
            type: String(c.type ?? 'String'),
            datasetId: ds.datasetId,
            datasetName: ds.datasetName ?? json.dataset?.name ?? null,
            sampleValues: Array.isArray(c.sampleValues) ? c.sampleValues : [],
          }));
          return { ds, cols };
        } catch (err) {
          return {
            ds,
            cols: [],
            error: err instanceof Error ? err.message : 'fetch failed',
          };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      setColumnsByDs((prev) => {
        const next = new Map(prev);
        for (const r of results) {
          next.set(r.ds.datasetId, {
            columns: r.cols,
            error: r.error,
          });
        }
        return next;
      });
      setLoadingDatasets((prev) => {
        const next = new Set(prev);
        for (const r of results) next.delete(r.ds.datasetId);
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
    // datasetsKey absorbs identity changes; columnsByDs in the closure
    // is intentionally stale-tolerant — `toFetch` filters by current
    // map state at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetsKey]);

  const candidates = useMemo(() => {
    const out: CandidateColumn[] = [];
    for (const entry of columnsByDs.values()) {
      out.push(...entry.columns);
    }
    return out;
  }, [columnsByDs]);

  const errors = useMemo(() => {
    const out = new Map<string, string>();
    for (const [dsId, entry] of columnsByDs.entries()) {
      if (entry.error) out.set(dsId, entry.error);
    }
    return out;
  }, [columnsByDs]);

  const initialLoading =
    !!datasets &&
    datasets.length > 0 &&
    columnsByDs.size === 0 &&
    loadingDatasets.size > 0;

  return { candidates, loadingDatasets, errors, initialLoading };
}
