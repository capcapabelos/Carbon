'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import type { ApiKey } from '@/lib/api-keys/types';
import { useModelAliases } from './useModelAliases';
import { useInputExample } from './useInputExample';
import AliasChip from './AliasChip';
import ActivityTimeline from './ActivityTimeline';
import ApiKeyPicker from './ApiKeyPicker';
import {
  buildSnippet,
  SNIPPET_LANGUAGES,
  type SnippetLanguage,
} from './snippetBuilders';
import s from './mlModelWizard.module.css';
import a from './apiKeys.module.css';

// Persist the user's preferred language across visits — per workspace
// would be nicer but global is fine (developer preference, not data).
const LANG_LS_KEY = 'node:ml:snippet-lang';

// localStorage key for the picker's selected key id (per-workspace
// would be nicer but we don't have a stable workspace slug here;
// global is acceptable since the id itself is workspace-scoped).
const PICKER_LS_KEY = 'node:ml:api-key-picker-selection';

// ─────────────────────────────────────────────────────────────────────
// LiveDeploymentTab — surfaces the current alias → version pointer
// state and a ready-to-curl example of the predict endpoint.
//
// The registry's Postgres LISTEN/NOTIFY plumbing means a DELETE here
// invalidates the runner's cache automatically; we just refresh local
// react-query state and the next predict call hits the new mapping.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
  /** Human-readable model name used in the curl example. */
  modelName: string;
}

interface VersionsResponse {
  versions: ModelVersion[];
}

function relativeTime(iso: string): string {
  try {
    const date = new Date(iso);
    const sec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  } catch { return ''; }
}

// Snippet generation moved to ./snippetBuilders.ts so the per-language
// templates are unit-testable in isolation. AliasCurlBlock just calls
// buildSnippet(lang, input) below. The placeholder body (feature_1 +
// feature_2 example) lives there too.

export default function LiveDeploymentTab({ modelNameOrId, modelName }: Props) {
  const { aliases, isLoading } = useModelAliases(modelNameOrId);
  const qc = useQueryClient();
  const [removingAlias, setRemovingAlias] = useState<string | null>(null);

  // ── API key state ─────────────────────────────────────────────
  // selectedKey: which key the user wants the curl to reflect.
  //   Persisted in localStorage (just the id; never plaintext).
  // sessionPlaintext: useRef Map of (keyId → plaintext) for keys
  //   created in this session. NEVER in state (no React DevTools
  //   visibility), NEVER persisted (memory only).
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(PICKER_LS_KEY);
  });
  const [selectedKey, setSelectedKey] = useState<ApiKey | null>(null);
  const sessionPlaintextRef = useRef<Map<string, string>>(new Map());
  // Bump on plaintext stash so AliasCurlBlock re-derives the curl.
  const [plaintextRevision, setPlaintextRevision] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (selectedKeyId) localStorage.setItem(PICKER_LS_KEY, selectedKeyId);
    else localStorage.removeItem(PICKER_LS_KEY);
  }, [selectedKeyId]);

  const handlePickerSelect = useCallback((id: string | null, key: ApiKey | null) => {
    setSelectedKeyId(id);
    setSelectedKey(key);
  }, []);

  const handleKeyCreated = useCallback((token: string, apiKey: ApiKey) => {
    sessionPlaintextRef.current.set(apiKey.id, token);
    setPlaintextRevision((n) => n + 1);
  }, []);

  // Clear plaintext on unmount — even though useRef doesn't serialize,
  // belt-and-braces clear so a navigation away purges memory.
  useEffect(() => {
    return () => { sessionPlaintextRef.current.clear(); };
  }, []);

  const realTokenForSelected = selectedKeyId
    ? sessionPlaintextRef.current.get(selectedKeyId) ?? null
    : null;

  // Versions side-car so we can render "v3" next to each alias from
  // the same query the rest of the page already has cached.
  const versionsQuery = useQuery({
    queryKey: keys.ml.versions.list(modelNameOrId),
    enabled: !!modelNameOrId && modelNameOrId !== 'dev-stub',
    staleTime: 5_000,
    queryFn: async (): Promise<ModelVersion[]> => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions`);
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`versions list failed (${res.status})`);
      const data: VersionsResponse = await res.json();
      return data.versions ?? [];
    },
  });

  const versionById = useMemo(() => {
    const m = new Map<string, ModelVersion>();
    for (const v of versionsQuery.data ?? []) m.set(v.id, v);
    return m;
  }, [versionsQuery.data]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-workspace.nodeworkspace.com';

  const handleRemove = useCallback(async (a: ModelAlias) => {
    const confirmed = window.confirm(
      `Remove ${a.alias}?\n\nPredict calls to /api/ml/predict/${modelName}${a.alias} will start returning 404 immediately.`,
    );
    if (!confirmed) return;
    setRemovingAlias(a.alias);
    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/aliases/${encodeURIComponent(a.alias)}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `DELETE failed (${res.status})`);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.ml.aliases.list(modelNameOrId) }),
        qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) }),
      ]);
      toast.success(`${a.alias} removed`, {
        description: 'Cache invalidation propagated to the runner.',
        duration: 3500,
      });
    } catch (err) {
      toast.error('Remove failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setRemovingAlias(null);
    }
  }, [modelNameOrId, modelName, qc]);

  if (isLoading) {
    return (
      <div className={s.sourceTab}>
        <p className={s.sourceSectionDesc}>Loading aliases…</p>
      </div>
    );
  }

  return (
    <div className={s.sourceTab}>

      {/* ── Active aliases ── */}
      <h3 className={s.sourceSectionTitle}>Active aliases</h3>
      <p className={s.sourceSectionDesc}>
        Aliases route live <code>/predict</code> traffic to a specific version. Promoting overwrites the pointer;
        deleting stops traffic to this alias immediately (cache propagated via Postgres NOTIFY).
      </p>

      <div className={s.liveDeployCard}>
        {aliases.length === 0 ? (
          <div className={s.liveDeployEmpty}>
            No aliases assigned yet.
            <br />
            <span className={s.liveDeployEmptyHint}>
              Promote a version to <code>@production</code> or <code>@staging</code> from the Overview tab.
            </span>
          </div>
        ) : (
          <div className={s.liveDeployAliasRows}>
            {aliases.map((al) => {
              const v = versionById.get(al.versionId);
              return (
                <div key={al.id} className={s.liveDeployAliasRow}>
                  <AliasChip alias={al.alias} size="md" />
                  <span className={s.liveDeployArrow} aria-hidden="true">→</span>
                  <span className={s.liveDeployVersionLabel}>
                    {v ? `v${v.version}` : '(version not found)'}
                  </span>
                  <span className={s.liveDeployUpdatedAt}>
                    updated {relativeTime(al.updatedAt)}
                  </span>
                  <button
                    type="button"
                    className={s.liveDeployRemoveBtn}
                    onClick={() => handleRemove(al)}
                    disabled={removingAlias === al.alias}
                  >
                    {removingAlias === al.alias ? 'Removing…' : 'Remove'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Predict endpoint ── */}
      <h3 className={s.sourceSectionTitle}>Predict endpoint</h3>
      <p className={s.sourceSectionDesc}>
        POST instances against any active alias. The runner streams the model from the registry on
        first request, caches it, and serves subsequent calls from memory.
      </p>

      {/* API key picker — populates the Bearer header in the curl
          examples. Just-created keys get auto-filled with the real
          plaintext; pre-existing keys show a "paste your secret"
          placeholder. The picker reads `realToken` to switch between
          its READY (green card with copyable token) and LINKED states. */}
      <ApiKeyPicker
        selectedKeyId={selectedKeyId}
        realToken={realTokenForSelected}
        onSelect={handlePickerSelect}
        onKeyCreated={handleKeyCreated}
      />

      {aliases.length === 0 ? (
        <div className={s.liveDeployCard}>
          <div className={s.liveDeployEmpty}>
            Promote a version above to expose a curl-ready endpoint here.
          </div>
        </div>
      ) : (
        <div className={s.liveDeployCurlList}>
          {aliases.map((al) => {
            const v = versionById.get(al.versionId);
            return (
              <AliasCurlBlock
                key={al.id}
                modelNameOrId={modelNameOrId}
                modelName={modelName}
                alias={al.alias}
                versionNumber={v?.version ?? null}
                origin={origin}
                externalUrl={v?.sourceType === 'external' ? v.externalConfig?.url ?? null : null}
                apiKey={selectedKey}
                realToken={realTokenForSelected}
                plaintextRevision={plaintextRevision}
              />
            );
          })}
        </div>
      )}

      {/* ── Activity timeline (Tier 2.3) ── */}
      <h3 className={s.sourceSectionTitle}>Activity</h3>
      <p className={s.sourceSectionDesc}>
        Stage transitions across this model's versions. Promotions, archives, and discards
        land here automatically — useful for compliance audits and "who archived v3?" forensics.
      </p>
      <ActivityTimeline modelNameOrId={modelNameOrId} />

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Sub-component so the per-alias `useInputExample` hook obeys rules.
// One curl block per alias, fetches the version's input_example.json
// if attached (else falls back to the placeholder body).
// ─────────────────────────────────────────────────────────────────────

interface AliasCurlBlockProps {
  modelNameOrId: string;
  modelName: string;
  alias: string;
  versionNumber: number | null;
  origin: string;
  /** Non-null when the resolved version is source_type='external'.
   *  Surfaced under the curl as "Proxies to X" so the operator can
   *  see where their predict traffic ultimately lands. */
  externalUrl: string | null;
  /** Currently-picked API key from ApiKeyPicker (null = none picked). */
  apiKey: ApiKey | null;
  /** Plaintext for the picked key if available in this session
   *  (i.e. the key was just created). Otherwise null and the curl
   *  shows the prefix/last4 placeholder. */
  realToken: string | null;
  /** Bumped by the parent whenever the session plaintext map grows.
   *  Forces this block to re-derive the curl since useRef changes
   *  don't trigger re-renders by themselves. */
  plaintextRevision: number;
}

function AliasCurlBlock({
  modelNameOrId, modelName, alias, versionNumber, origin, externalUrl,
  apiKey, realToken, plaintextRevision,
}: AliasCurlBlockProps) {
  const { inputExample, isLoading } = useInputExample(modelNameOrId, versionNumber);
  const [copied, setCopied] = useState(false);

  // Preferred language persists across visits — read at mount, write
  // on every change. Globally stored (not per-alias) since it's a
  // developer-stack preference, not data.
  const [lang, setLang] = useState<SnippetLanguage>(() => {
    if (typeof window === 'undefined') return 'curl';
    const stored = localStorage.getItem(LANG_LS_KEY) as SnippetLanguage | null;
    return stored && SNIPPET_LANGUAGES.some((l) => l.id === stored) ? stored : 'curl';
  });
  useEffect(() => {
    if (typeof window !== 'undefined') localStorage.setItem(LANG_LS_KEY, lang);
  }, [lang]);

  // Re-derive snippet when any input changes. `plaintextRevision` is
  // in the deps so a just-stashed token causes a re-render even though
  // the underlying useRef wouldn't trigger one.
  const snippet = useMemo(
    () => buildSnippet(lang, {
      origin, modelName, alias, inputExample, apiKey, realToken,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lang, origin, modelName, alias, inputExample, apiKey, realToken, plaintextRevision],
  );

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy', {
        description: 'Clipboard access denied by the browser.',
      });
    }
  }, [snippet]);

  // Contextual hint state machine — three messages, one per state
  // of (apiKey, realToken). Drives both the icon + the badge color.
  const hint = useMemo<{ tone: 'info' | 'warn' | 'ready'; node: React.ReactNode } | null>(() => {
    if (realToken) {
      return {
        tone: 'ready',
        node: (
          <>
            <strong>Ready to send.</strong> Token in browser memory until you
            reload — the dashboard won&apos;t be able to show it again.
          </>
        ),
      };
    }
    if (apiKey) {
      return {
        tone: 'warn',
        node: (
          <>
            Replace <code>&lt;your-secret&gt;</code> with the value you stored
            when you created <code>{apiKey.name}</code>. The dashboard never
            holds the full secret after creation.
          </>
        ),
      };
    }
    return {
      tone: 'info',
      node: (
        <>
          Pick an API key above to fill in the <code>Authorization</code> header.
        </>
      ),
    };
  }, [apiKey, realToken]);

  return (
    <div className={s.liveDeployCurlBlock}>
      <div className={s.liveDeployCurlHeader}>
        <AliasChip alias={alias} />
        <span className={s.liveDeployCurlPath}>
          POST /api/ml/predict/{modelName}{alias}
        </span>

        {/* Language tabs — between path and the example-source badge */}
        <div className={a.langTabs} role="tablist" aria-label="Snippet language">
          {SNIPPET_LANGUAGES.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              aria-selected={lang === l.id}
              className={`${a.langTab} ${lang === l.id ? a.langTabActive : ''}`}
              onClick={() => setLang(l.id)}
            >
              {l.label}
            </button>
          ))}
        </div>

        {isLoading && (
          <span className={s.liveDeployCurlBodySource} title="Fetching example…">
            …
          </span>
        )}
        {!isLoading && inputExample && (
          <span className={s.liveDeployCurlBodySource} title="Using attached input_example.json">
            real example
          </span>
        )}
        {!isLoading && !inputExample && (
          <span className={s.liveDeployCurlBodySource} title="No input_example attached — using placeholder">
            placeholder
          </span>
        )}
        {realToken && (
          <span className={a.pickerSessionTag} title="Real token in clipboard memory (this session only)">
            ready
          </span>
        )}
        <button type="button" className={s.liveDeployCopyBtn} onClick={handleCopy}>
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <pre className={s.liveDeployCurlBody}>
        <code>{snippet}</code>
      </pre>

      {hint && (
        <div
          className={`${a.snippetHint} ${
            hint.tone === 'warn' ? a.snippetHintWarn :
            hint.tone === 'ready' ? a.snippetHintReady : ''
          }`}
        >
          <svg className={a.snippetHintIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 5.5v3M8 10.7v.3" />
          </svg>
          <span>{hint.node}</span>
        </div>
      )}

      {externalUrl && (
        <div className={s.liveDeployProxyNote}>
          <span className={s.liveDeployProxyArrow}>→</span>
          Proxies to{' '}
          <code className={s.liveDeployProxyUrl} title={externalUrl}>
            {externalUrl.length > 80 ? `${externalUrl.slice(0, 80)}…` : externalUrl}
          </code>
        </div>
      )}
    </div>
  );
}
