// ═══════════════════════════════════════════════════════════════════
// lib/services/discovery-client.ts
//
// Client-side orchestrator for service-adapter discovery capabilities.
// Given a ServiceAdapter with `requiresCredentials`, `locators` and/or
// `schemaDiscovery`, exposes a React hook that:
//
//   1. Fetches the user's credentials for the service (lets them pick
//      one if multiple) → credentialId
//   2. Resolves locator dropdowns (e.g. base → tables → views) in the
//      correct dependency order, caching results per dep-key combo
//   3. Fetches dynamic schema fields when the schema-discovery deps
//      are all resolved
//
// The hook is service-agnostic; Airtable is the first consumer but
// Stripe, SharePoint, Notion, etc. all ride the same machinery by
// declaring their capabilities in the adapter.
// ═══════════════════════════════════════════════════════════════════

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ServiceAdapter, LocatorDefinition } from './types';
import type { TemplateField } from '@/components/workspace/tabs/modelmanager/actiontypes/templates/types';

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface CredentialSummary {
  id:              string;
  service_type:    string;
  credential_type: string;
  created_at?:     string;
  updated_at?:     string;
}

export interface LocatorOption {
  value: string;
  label: string;
}

export interface DiscoveryState {
  /** Credentials the user has connected for this service. */
  credentials:     CredentialSummary[];
  /** The currently selected credentialId (first one auto-picked if only one). */
  credentialId:    string | null;
  setCredentialId: (id: string | null) => void;
  credentialsLoading: boolean;
  credentialsError:   string | null;

  /** Per-field locator options, keyed by the template field key. */
  locatorOptions: Record<string, LocatorOption[]>;
  /** Whether a given locator is currently fetching. */
  locatorLoading: Record<string, boolean>;
  locatorError:   Record<string, string | null>;

  /** Dynamic fields discovered from schemaDiscovery. */
  schemaFields:   TemplateField[] | null;
  schemaLoading:  boolean;
  schemaError:    string | null;
}

// ────────────────────────────────────────────────────────────────────
// URL template substitution
// ────────────────────────────────────────────────────────────────────

function substituteUrl(
  url:     string,
  context: Record<string, string | null | undefined>,
): string | null {
  const missing: string[] = [];
  const resolved = url.replace(/\{([^}]+)\}/g, (_, key) => {
    const v = context[key];
    if (v == null || v === '') {
      missing.push(key);
      return '';
    }
    return encodeURIComponent(v);
  });
  if (missing.length > 0) return null;
  return resolved;
}

function dependencyKey(
  locator: LocatorDefinition,
  values:  Record<string, string | undefined>,
): string {
  if (!locator.dependsOn || locator.dependsOn.length === 0) return '_';
  return locator.dependsOn.map((k) => `${k}=${values[k] ?? ''}`).join('&');
}

// ────────────────────────────────────────────────────────────────────
// The hook
// ────────────────────────────────────────────────────────────────────

export function useServiceDiscovery(
  adapter:     ServiceAdapter | null,
  fieldValues: Record<string, string | undefined>, // current values of locator-candidate fields
): DiscoveryState {
  // ── Credentials ──────────────────────────────────────────────────
  const [credentials, setCredentials] = useState<CredentialSummary[]>([]);
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [credentialsLoading, setCredLoading] = useState(false);
  const [credentialsError, setCredError] = useState<string | null>(null);

  useEffect(() => {
    if (!adapter?.requiresCredentials) return;
    let cancelled = false;
    setCredLoading(true);
    setCredError(null);
    fetch(`/api/credentials?serviceType=${encodeURIComponent(adapter.key)}`)
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        if (!body?.success) {
          setCredError(body?.error ?? 'Failed to load credentials');
          setCredentials([]);
          return;
        }
        const list: CredentialSummary[] = body.data ?? [];
        setCredentials(list);
        // Auto-pick if exactly one
        if (list.length === 1) setCredentialId(list[0].id);
      })
      .catch((e) => {
        if (!cancelled) setCredError(e?.message ?? 'Network error');
      })
      .finally(() => { if (!cancelled) setCredLoading(false); });
    return () => { cancelled = true; };
  }, [adapter?.key, adapter?.requiresCredentials]);

  // ── Locators ─────────────────────────────────────────────────────
  const [locatorOptions, setLocatorOptions] = useState<Record<string, LocatorOption[]>>({});
  const [locatorLoading, setLocatorLoading] = useState<Record<string, boolean>>({});
  const [locatorError,   setLocatorError]   = useState<Record<string, string | null>>({});
  // Track which dep-key was last fetched for each locator (dedup).
  const [locatorFetchedKey, setLocatorFetchedKey] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!adapter?.locators) return;
    if (adapter.requiresCredentials && !credentialId) return;

    for (const [fieldKey, locator] of Object.entries(adapter.locators)) {
      const depKey = dependencyKey(locator, fieldValues);
      // Skip if nothing relevant changed
      if (locatorFetchedKey[fieldKey] === depKey) continue;

      const url = substituteUrl(locator.listUrl, {
        credentialId,
        ...fieldValues,
      });
      if (!url) {
        // Dependencies not yet resolved — clear stale options
        setLocatorOptions((prev) => ({ ...prev, [fieldKey]: [] }));
        setLocatorFetchedKey((prev) => ({ ...prev, [fieldKey]: depKey }));
        continue;
      }

      setLocatorLoading((prev) => ({ ...prev, [fieldKey]: true }));
      setLocatorError((prev) => ({ ...prev, [fieldKey]: null }));

      const ctrl = new AbortController();
      fetch(url, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((body) => {
          if (!body?.success) {
            setLocatorError((prev) => ({ ...prev, [fieldKey]: body?.error ?? 'Failed' }));
            return;
          }
          const items: any[] = body[locator.resultsKey] ?? [];
          const opts: LocatorOption[] = items.map((it) => ({
            value: String(it[locator.valueKey] ?? ''),
            label: String(it[locator.labelKey] ?? it[locator.valueKey] ?? ''),
          }));
          setLocatorOptions((prev) => ({ ...prev, [fieldKey]: opts }));
        })
        .catch((e) => {
          if (e?.name !== 'AbortError') {
            setLocatorError((prev) => ({ ...prev, [fieldKey]: e?.message ?? 'Network error' }));
          }
        })
        .finally(() => {
          setLocatorLoading((prev) => ({ ...prev, [fieldKey]: false }));
          setLocatorFetchedKey((prev) => ({ ...prev, [fieldKey]: depKey }));
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    adapter?.key,
    credentialId,
    // Stringify field values dictionary so dependency changes trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(fieldValues),
  ]);

  // ── Schema discovery ─────────────────────────────────────────────
  const [schemaFields, setSchemaFields] = useState<TemplateField[] | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  const schemaDepSig = useMemo(() => {
    if (!adapter?.schemaDiscovery) return null;
    if (adapter.requiresCredentials && !credentialId) return null;
    const deps = adapter.schemaDiscovery.dependsOn;
    for (const k of deps) {
      if (!fieldValues[k]) return null; // not yet resolvable
    }
    return `${credentialId ?? ''}|${deps.map((k) => fieldValues[k]).join('|')}`;
  }, [adapter?.schemaDiscovery, adapter?.requiresCredentials, credentialId, fieldValues]);

  useEffect(() => {
    if (!adapter?.schemaDiscovery) { setSchemaFields(null); return; }
    if (!schemaDepSig) {
      setSchemaFields(null);
      setSchemaError(null);
      return;
    }

    const url = substituteUrl(adapter.schemaDiscovery.schemaUrl, {
      credentialId,
      ...fieldValues,
    });
    if (!url) return;

    let cancelled = false;
    setSchemaLoading(true);
    setSchemaError(null);

    fetch(url)
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        if (!body?.success) {
          setSchemaError(body?.error ?? 'Failed to fetch schema');
          setSchemaFields([]);
          return;
        }
        setSchemaFields(body.fields ?? []);
      })
      .catch((e) => {
        if (!cancelled) setSchemaError(e?.message ?? 'Network error');
      })
      .finally(() => { if (!cancelled) setSchemaLoading(false); });

    return () => { cancelled = true; };
  }, [schemaDepSig, adapter?.schemaDiscovery?.schemaUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Expose ───────────────────────────────────────────────────────
  const setCredentialIdWrapper = useCallback((id: string | null) => {
    setCredentialId(id);
  }, []);

  return {
    credentials,
    credentialId,
    setCredentialId: setCredentialIdWrapper,
    credentialsLoading,
    credentialsError,

    locatorOptions,
    locatorLoading,
    locatorError,

    schemaFields,
    schemaLoading,
    schemaError,
  };
}
