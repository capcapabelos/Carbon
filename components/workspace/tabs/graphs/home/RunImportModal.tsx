// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/home/RunImportModal.tsx
// ═══════════════════════════════════════════════════════════════════
// "Run import" confirmation modal. Displayed after the schema has been
// validated successfully. Shows the resolved data source and lets the
// user confirm before enqueuing the import job via the worker pipeline.
//
// On "Run", the modal POSTs to /api/graphs/import which enqueues a
// BullMQ job. The worker then pushes the compiled catalog to the
// graph_explorer_entries table.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { toast } from 'sonner';
import { IntegrationRegistry } from '@/app/dashboard/integraciones/lib/registry';
import { loadGraph, isAbortError } from '@/lib/graphs/persistence';
import m from './runImportModal.module.css';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

interface ResolvedSource {
  name: string;
  logo: string;
}

interface Props {
  userId: string;
  graphId: string;
  graphName: string;
  catalogId?: string;
  onClose: () => void;
  onRun?: () => void;
}

// ─────────────────────────────────────────────────────────────────
// Source resolution
// ─────────────────────────────────────────────────────────────────

function resolveSource(service: string | null): ResolvedSource | null {
  if (!service) return null;
  const def = IntegrationRegistry.getById(service);
  if (def) return { name: def.name, logo: def.logo };
  return {
    name: service.charAt(0).toUpperCase() + service.slice(1),
    logo: `/logos/${service}.svg`,
  };
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function RunImportModal({
  userId,
  graphId,
  graphName,
  catalogId,
  onClose,
  onRun,
}: Props) {
  const [source, setSource] = useState<ResolvedSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Load graph row → resolve the bound data source.
  useEffect(() => {
    const ctrl = new AbortController();

    loadGraph(userId, graphId, { signal: ctrl.signal })
      .then((row) => {
        if (ctrl.signal.aborted) return;
        setSource(resolveSource(row?.service ?? null));
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.warn('[RunImportModal] failed to load graph row', err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [userId, graphId]);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const handleRun = async () => {
    if (!catalogId) {
      onRun?.();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/graphs/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, graphId, graphName, catalogId }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      // Poll until the job finishes
      const jobId: string = data.jobId;
      let pollCount = 0;
      const MAX_POLLS = 40; // 40 × 1.5s = 60s max

      pollRef.current = setInterval(async () => {
        pollCount++;
        if (pollCount > MAX_POLLS) {
          // Timeout — navigate anyway so the user isn't stuck
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          onRun?.();
          return;
        }
        try {
          const pollRes = await fetch(
            `/api/graphs/import?userId=${encodeURIComponent(userId)}&jobId=${encodeURIComponent(jobId)}`,
          );
          const pollData = await pollRes.json();
          const run = pollData.runs?.[0];
          if (!run) return;

          // Accept any terminal status
          if (run.status !== 'pending' && run.status !== 'running') {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            onRun?.();
          }
        } catch {
          // Silently retry on next interval
        }
      }, 1500);
    } catch (err: any) {
      toast.error('Failed to start import', {
        description: err?.message || 'Unknown error',
      });
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={m.overlay}
      onClick={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}
    >
      <div className={m.modal}>
        {/* ── Header ── */}
        <div className={m.header}>
          <h3 className={m.title}>Run import</h3>
          <button className={m.closeBtn} onClick={onClose} disabled={submitting} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M2 2l10 10M12 2L2 12" />
            </svg>
          </button>
        </div>

        {/* ── Body ── */}
        <div className={m.body}>
          <section className={m.section}>
            <h4 className={m.sectionTitle}>From data source</h4>
            <div className={m.field}>
              <span className={m.fieldLabel}>Data source name</span>
              {loading ? (
                <div className={m.sourceSkeleton}>
                  <span className={m.sourceSkeletonIcon} />
                  <span className={m.sourceSkeletonText} />
                </div>
              ) : source ? (
                <div className={m.sourceRow}>
                  <span className={m.sourceLogo}>
                    <Image
                      src={source.logo}
                      alt=""
                      fill
                      style={{ objectFit: 'contain' }}
                    />
                  </span>
                  <span className={m.sourceName}>{source.name}</span>
                </div>
              ) : (
                <span className={m.sourceNone}>No source bound</span>
              )}
            </div>
          </section>
        </div>

        {/* ── Footer ── */}
        <div className={m.footer}>
          <button className={m.cancelBtn} onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            className={m.runBtn}
            disabled={loading || !source || submitting}
            onClick={handleRun}
          >
            {submitting ? 'Importing…' : 'Run'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
