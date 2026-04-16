// app/(app)/[slug]/WorkspaceFetchProvider.tsx
/**
 * Monkey-patches `window.fetch` to inject the `x-workspace-slug` header on
 * every same-origin `/api/*` call. The API-side counterpart is
 * `requireWorkspace` (lib/workspace/guard.ts), which rejects requests whose
 * header slug doesn't match the Clerk session's active orgId.
 *
 * Why a global patch, not a per-call wrapper?
 *   - Zero call-site changes during the migration — existing `fetch('/api/...')`
 *     usage keeps working.
 *   - Industry pattern: Vercel, Stripe, Linear inject tenant headers at the
 *     transport layer for the same reason.
 *
 * Why read the slug from `window.location.pathname` on every call, not from
 * React state?
 *   - Child components that fire a `fetch` inside `useEffect` on first
 *     render would race any provider-held state (child effects flush before
 *     parent effects on mount). Reading the URL each call is O(1) and always
 *     fresh — including when the user navigates between workspaces.
 *
 * The patch is installed exactly once (idempotent under Strict Mode
 * double-mounts and cross-route navigation). It's a no-op outside the
 * browser and for any request that isn't same-origin `/api/*`.
 */

'use client';

import { isReservedSlug } from '@/lib/workspace/slug';

const WORKSPACE_SLUG_HEADER = 'x-workspace-slug';
let installed = false;

function getSlugFromPathname(): string | null {
  if (typeof window === 'undefined') return null;
  const segments = window.location.pathname.split('/').filter(Boolean);
  const first = segments[0];
  if (!first || isReservedSlug(first)) return null;
  return first;
}

function installFetchInterceptor(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const slug = getSlugFromPathname();
    if (!slug) return originalFetch(input, init);

    // Resolve a pathname string without allocating a Request when avoidable.
    let pathname: string;
    let isAbsolute = false;
    if (typeof input === 'string') {
      pathname = input;
      isAbsolute = /^https?:\/\//i.test(input);
    } else if (input instanceof URL) {
      pathname = input.pathname;
      isAbsolute = true;
    } else {
      // Request
      pathname = new URL(input.url).pathname;
      isAbsolute = true;
    }

    // Only inject for same-origin /api/* requests.
    const apiMatch = isAbsolute
      ? (() => {
          try {
            const u = typeof input === 'string'
              ? new URL(input)
              : input instanceof URL ? input : new URL(input.url);
            return u.origin === window.location.origin && u.pathname.startsWith('/api/');
          } catch {
            return false;
          }
        })()
      : pathname.startsWith('/api/');

    if (!apiMatch) return originalFetch(input, init);

    // Build the enriched init. If `input` is a Request, we merge its headers
    // with whatever init.headers supplied, honouring explicit user overrides.
    const baseHeaders =
      input instanceof Request ? input.headers : undefined;
    const headers = new Headers(init?.headers ?? baseHeaders ?? undefined);
    if (!headers.has(WORKSPACE_SLUG_HEADER)) {
      headers.set(WORKSPACE_SLUG_HEADER, slug);
    }

    return originalFetch(input, { ...init, headers });
  };
}

// Install at module evaluation time. Because this file is marked 'use client'
// it only runs in the browser, so the typeof-check inside `installFetchInterceptor`
// is just a belt-and-suspenders guard. Doing it here (instead of inside a
// useEffect) ensures the interceptor is in place BEFORE any child component's
// effect fires its first fetch — React flushes effects child-first on mount.
installFetchInterceptor();

export default function WorkspaceFetchProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
