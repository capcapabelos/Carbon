// components/workspace/tabs/jupyter/side-panel/environment/useBaselineLibraries.ts
//
// Phase 5 rebuild — hook that loads the JupyterHub baseline image's
// installed Python packages, used as the fallback list in
// LibrariesPanel when a notebook has no per-notebook lock yet.
//
// Cache strategy:
//   · The /api/notebooks/baseline-libraries endpoint sets a 1h
//     Cache-Control, but we ALSO cache module-level so multiple
//     panel mounts in the same browser session share a single
//     fetch. The list is identical across all notebooks of a
//     workspace — there's no reason to re-fetch when the user
//     navigates between notebooks.
//   · Cache is process-lifetime: a hard refresh (or a Vercel
//     redeploy that flushes the build) wipes it. Good enough.
//   · Inflight de-dupe: if two panels mount simultaneously the
//     second waits on the first's promise instead of launching a
//     second fetch.

'use client';

import { useEffect, useState } from 'react';
import type { Library } from '@/lib/notebooks/environments/parseLock';

let _cache: Library[] | null = null;
let _inflight: Promise<Library[]> | null = null;

interface BaselineLibrariesState {
  libraries: Library[];
  loading: boolean;
}

function getHubBaseFromBundle(): string | null {
  const host = process.env.NEXT_PUBLIC_JUPYTER_HOST?.trim();
  if (!host) return null;
  return /^https?:\/\//i.test(host)
    ? host.replace(/\/+$/, '')
    : `https://${host}`;
}

async function loadBaselineLibraries(): Promise<Library[]> {
  if (_cache) return _cache;
  if (_inflight) return _inflight;

  // Fetch directly from the Hub at /hub/baseline-libraries — the
  // handler is registered via c.JupyterHub.extra_handlers so it's
  // served by the Hub's main Tornado app, NOT via CHP's
  // /services/<name>/* proxy. This bypasses the Hub auth middleware
  // (which would 302 to /hub/login when the request lacks a session
  // cookie) AND keeps the CORS headers we set (the services proxy
  // sometimes strips them).
  const hubBase = getHubBaseFromBundle();
  if (!hubBase) {
    // eslint-disable-next-line no-console
    console.warn(
      '[useBaselineLibraries] NEXT_PUBLIC_JUPYTER_HOST is not set — cannot fetch baseline manifest',
    );
    return [];
  }
  const url = `${hubBase}/hub/baseline-libraries`;

  _inflight = (async () => {
    try {
      const res = await fetch(url, {
        cache: 'force-cache',
        // No credentials — endpoint is public; sending cookies would
        // force the Hub auth path which we don't need here.
        credentials: 'omit',
      });
      if (!res.ok) {
        // eslint-disable-next-line no-console
        console.error(
          `[useBaselineLibraries] HTTP ${res.status} from ${url}`,
        );
        return [];
      }
      const raw = (await res.json()) as Array<{ name?: unknown; version?: unknown }>;
      if (!Array.isArray(raw)) {
        // eslint-disable-next-line no-console
        console.error(
          '[useBaselineLibraries] response was not an array',
        );
        return [];
      }
      // Everything in the baseline image was pip-installed at Docker
      // build time, so we label every entry as 'pypi'. Once a Build
      // runs, `parseLock()` returns mixed conda + pip entries with
      // accurate sources from the lockfile.
      const out: Library[] = [];
      for (const row of raw) {
        if (!row || typeof row !== 'object') continue;
        if (typeof row.name !== 'string' || typeof row.version !== 'string') continue;
        out.push({
          name: row.name,
          version: row.version,
          source: 'pypi' as const,
        });
      }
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
      // Already loaded by a previous mount — sync state and skip
      // the fetch.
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
