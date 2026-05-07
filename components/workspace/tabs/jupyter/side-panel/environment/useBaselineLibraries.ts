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
  if (_cache) return _cache;
  if (_inflight) return _inflight;

  _inflight = (async () => {
    try {
      const res = await fetch('/api/notebooks/baseline-libraries', {
        cache: 'force-cache',
      });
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
      const out: Library[] = raw.map((p) => ({
        name: String(p.name),
        version: String(p.version),
        source: 'pypi' as const,
      }));
      _cache = out;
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
