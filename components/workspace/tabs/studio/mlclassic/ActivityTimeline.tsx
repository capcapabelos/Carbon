'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ModelStage } from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// ActivityTimeline — chronological feed of stage transitions across
// every version of a model. Embedded at the bottom of Live deployment.
//
// Today we only surface stage transitions (archive/discard events)
// because that's the only audit log we persist. Alias changes don't
// yet have their own audit table — Tier 3 would add an
// ml_model_alias_changes ledger so the feed can show "@production
// pointed to v3" events too.
// ─────────────────────────────────────────────────────────────────────

interface ModelTransitionEntry {
  id: string;
  versionId: string;
  versionNumber: number;
  fromStage: ModelStage;
  toStage: ModelStage;
  comment: string | null;
  performedBy: string | null;
  performedAt: string;
}

interface ListResponse {
  transitions: ModelTransitionEntry[];
}

const STUB_ID = 'dev-stub';

function relativeTime(iso: string): string {
  try {
    const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  } catch { return ''; }
}

/** Short verb describing the transition for the timeline copy.
 *  Mirrors the surfaces the user sees in VersionsList (Archive vs
 *  Discard) so the audit reads consistently with the actions taken. */
function transitionVerb(t: ModelTransitionEntry): string {
  if (t.toStage === 'archived') {
    // Discard vs Archive: discard is when source was 'none' (the row
    // never made it to a stage), archive is when it was actively
    // promoted at some point. UI-only distinction; same SQL action.
    return t.fromStage === 'none' ? 'discarded' : 'archived';
  }
  if (t.toStage === 'staging' && t.fromStage !== 'staging') return 'staged';
  if (t.toStage === 'production' && t.fromStage !== 'production') return 'promoted to production';
  return `transitioned from ${t.fromStage} → ${t.toStage}`;
}

interface Props {
  modelNameOrId: string;
}

export default function ActivityTimeline({ modelNameOrId }: Props) {
  const query = useQuery({
    queryKey: keys.ml.transitions.forModel(modelNameOrId),
    enabled: !!modelNameOrId && modelNameOrId !== STUB_ID,
    staleTime: 30_000,
    queryFn: async (): Promise<ModelTransitionEntry[]> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/transitions?limit=100`,
      );
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `transitions list failed (${res.status})`);
      }
      const data: ListResponse = await res.json();
      return data.transitions ?? [];
    },
  });

  const transitions = query.data ?? [];

  if (query.isLoading) {
    return (
      <div className={s.activityCard}>
        <div className={s.activityEmpty}>Loading activity…</div>
      </div>
    );
  }

  if (transitions.length === 0) {
    return (
      <div className={s.activityCard}>
        <div className={s.activityEmpty}>
          No activity yet. Stage transitions (archive, discard) will appear here.
        </div>
      </div>
    );
  }

  return (
    <div className={s.activityCard}>
      <ol className={s.activityList}>
        {transitions.map((t) => {
          const verb = transitionVerb(t);
          const dotClass = t.toStage === 'archived'
            ? s.activityDotArchive
            : s.activityDotPromote;
          return (
            <li key={t.id} className={s.activityItem}>
              <span className={`${s.activityDot} ${dotClass}`} />
              <div className={s.activityContent}>
                <div className={s.activityLine}>
                  <strong>v{t.versionNumber}</strong> {verb}
                  {t.performedBy && (
                    <span className={s.activityActor}> by {t.performedBy}</span>
                  )}
                  <span className={s.activityTime}> · {relativeTime(t.performedAt)}</span>
                </div>
                {t.comment && (
                  <div className={s.activityComment}>"{t.comment}"</div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
