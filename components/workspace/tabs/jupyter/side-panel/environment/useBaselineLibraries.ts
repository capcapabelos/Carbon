// components/workspace/tabs/jupyter/side-panel/environment/useBaselineLibraries.ts
//
// Reads the Hub's published baseline libraries list from a Vercel
// API endpoint that hits Supabase. Same-origin fetch, no CORS,
// no Hub-side auth detour.
//
// Module-level cache + inflight de-dupe: one fetch per browser
// session shared across all panel mounts. The data is identical
// for every notebook in every workspace (it's the Hub image
// manifest), so reusing the result is safe.

'use client';

import { useEffect, useState } from 'react';
import type { Library } from '@/lib/notebooks/environments/parseLock';

let _cache: Library[] | null = null;
let _inflight: Promise<Library[]> | null = null;

interface BaselineLibrariesState {
  libraries: Library[];
  loading: boolean;
}

async function loadBaselineLibraries(): Promise<Library[]> {
  // Only return the cache when it has content. Empty arrays are
  // treated as "transient miss" (Hub published-window race, network
  // blip, pre-publish state) — a fresh mount will retry instead of
  // returning the stale empty.
  if (_cache && _cache.length > 0) return _cache;
  if (_inflight) return _inflight;

  _inflight = (async () => {
    try {
      // No force-cache: let the HTTP Cache-Control headers govern.
      // The API route returns max-age=60 + s-maxage=300, so repeat
      // fetches still get sub-50ms hot responses while letting empty
      // results from a brief pre-publish window self-correct.
      const res = await fetch('/api/notebooks/baseline-libraries');
      if (!res.ok) {
        // eslint-disable-next-line no-console
        console.error(
          `[useBaselineLibraries] HTTP ${res.status} from /api/notebooks/baseline-libraries`,
        );
        return [];
      }
      const body = (await res.json()) as {
        libraries?: Array<{ name: string; version: string }>;
      };
      const raw = Array.isArray(body.libraries) ? body.libraries : [];
      // Everything in the baseline image was installed via pip into
      // /srv/venv at Docker build time, so we tag every entry as
      // 'pypi'. Once a Build runs, parseLock() returns mixed
      // conda + pip entries with accurate sources from the lockfile.
      //
      // Dedup by lowercase name. importlib.metadata (the Hub-side
      // enumerator) yields one entry per .dist-info directory — when
      // a package was installed twice (pip + editable, mixed wheel
      // sources, namespace overlap) we get back duplicate names.
      // The panel keys rows by source:name so duplicates throw a
      // React "two children with the same key" error and the renderer
      // drops one. Deduping here keeps the data shape clean for any
      // downstream consumer.
      const out: Library[] = [];
      const seen = new Set<string>();
      for (const p of raw) {
        const name = String(p.name);
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          name,
          version: String(p.version),
          source: 'pypi' as const,
        });
      }
      // Only cache non-empty results — empty caches mask later
      // successful fetches (the bug we just lived through).
      if (out.length > 0) {
        _cache = out;
      }
      return out;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[useBaselineLibraries] fetch failed:', err);
      return [];
    } finally {
      _inflight = null;
    }
  })();

  return _inflight;
}

export function useBaselineLibraries(): BaselineLibrariesState {
  const [state, setState] = useState<BaselineLibrariesState>(() => ({
    libraries: _cache ?? [],
    loading: _cache === null,
  }));

  useEffect(() => {
    if (_cache) {
      setState({ libraries: _cache, loading: false });
      return;
    }
    let cancelled = false;
    loadBaselineLibraries().then((libs) => {
      if (cancelled) return;
      setState({ libraries: libs, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
