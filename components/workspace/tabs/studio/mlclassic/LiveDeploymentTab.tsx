'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import { useModelAliases } from './useModelAliases';
import { useInputExample } from './useInputExample';
import AliasChip from './AliasChip';
import ActivityTimeline from './ActivityTimeline';
import s from './mlModelWizard.module.css';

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

const PLACEHOLDER_BODY = {
  instances: [{ feature_1: 1.0, feature_2: 'a' }],
};

function buildCurl(
  origin: string,
  modelName: string,
  alias: string,
  inputExample: unknown | null,
): string {
  const aliasNoAt = alias.replace(/^@/, '');
  const slug = encodeURIComponent(`${modelName}@${aliasNoAt}`);
  // Real example if attached at upload time, placeholder otherwise.
  // We pretty-print so the curl body is human-scannable.
  const body = inputExample ?? PLACEHOLDER_BODY;
  const pretty = JSON.stringify(body, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join('\n');
  return `curl -X POST '${origin}/api/ml/predict/${slug}' \\
  -H 'Authorization: Bearer <YOUR_CLERK_TOKEN>' \\
  -H 'Content-Type: application/json' \\
  -d '${pretty}'`;
}

export default function LiveDeploymentTab({ modelNameOrId, modelName }: Props) {
  const { aliases, isLoading } = useModelAliases(modelNameOrId);
  const qc = useQueryClient();
  const [removingAlias, setRemovingAlias] = useState<string | null>(null);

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
            {aliases.map((a) => {
              const v = versionById.get(a.versionId);
              return (
                <div key={a.id} className={s.liveDeployAliasRow}>
                  <AliasChip alias={a.alias} size="md" />
                  <span className={s.liveDeployArrow} aria-hidden="true">→</span>
                  <span className={s.liveDeployVersionLabel}>
                    {v ? `v${v.version}` : '(version not found)'}
                  </span>
                  <span className={s.liveDeployUpdatedAt}>
                    updated {relativeTime(a.updatedAt)}
                  </span>
                  <button
                    type="button"
                    className={s.liveDeployRemoveBtn}
                    onClick={() => handleRemove(a)}
                    disabled={removingAlias === a.alias}
                  >
                    {removingAlias === a.alias ? 'Removing…' : 'Remove'}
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

      {aliases.length === 0 ? (
        <div className={s.liveDeployCard}>
          <div className={s.liveDeployEmpty}>
            Promote a version above to expose a curl-ready endpoint here.
          </div>
        </div>
      ) : (
        <div className={s.liveDeployCurlList}>
          {aliases.map((a) => {
            const v = versionById.get(a.versionId);
            return (
              <AliasCurlBlock
                key={a.id}
                modelNameOrId={modelNameOrId}
                modelName={modelName}
                alias={a.alias}
                versionNumber={v?.version ?? null}
                origin={origin}
                externalUrl={v?.sourceType === 'external' ? v.externalConfig?.url ?? null : null}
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
}

function AliasCurlBlock({
  modelNameOrId, modelName, alias, versionNumber, origin, externalUrl,
}: AliasCurlBlockProps) {
  const { inputExample, isLoading } = useInputExample(modelNameOrId, versionNumber);
  const [copied, setCopied] = useState(false);

  const curl = buildCurl(origin, modelName, alias, inputExample);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not copy', {
        description: 'Clipboard access denied by the browser.',
      });
    }
  }, [curl]);

  return (
    <div className={s.liveDeployCurlBlock}>
      <div className={s.liveDeployCurlHeader}>
        <AliasChip alias={alias} />
        <span className={s.liveDeployCurlPath}>
          POST /api/ml/predict/{modelName}{alias}
        </span>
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
        <button type="button" className={s.liveDeployCopyBtn} onClick={handleCopy}>
          {copied ? 'Copied!' : 'Copy curl'}
        </button>
      </div>
      <pre className={s.liveDeployCurlBody}>
        <code>{curl}</code>
      </pre>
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
