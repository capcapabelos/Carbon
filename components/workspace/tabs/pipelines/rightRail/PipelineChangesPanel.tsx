// components/workspace/tabs/pipelines/rightRail/PipelineChangesPanel.tsx
// "View changes" rail panel — the pipeline's audit feed. A
// chronological registry of everything that happens to the pipeline:
// nodes created / removed / renamed / reconfigured, links connected /
// disconnected — each stamped with the actor + when.
//
// Data flow: the canvas derives events from its spec diff at autosave
// and (a) POSTs them to /api/pipelines/<id>/events for durability and
// (b) broadcasts them on AUDIT_EVENT_CHANNEL for live in-session
// prepend. This panel cold-loads the persisted feed on mount and
// listens on that channel so new activity lands without a refetch.

import { useEffect, useRef, useState } from 'react';
import { Plus, Minus, Pencil, Settings2, Link2, Unlink } from 'lucide-react';
import { usePipelineId } from '../pipelineCanvasContext';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import {
  AUDIT_EVENT_CHANNEL,
  type AuditEventType,
  type PipelineAuditEvent,
} from '@/lib/pipelines/auditEvents';
import type { RailPanelProps } from './panels';
import styles from './pipelineChangesPanel.module.css';

interface EventGlyph {
  Icon: typeof Plus;
  color: string;
  tint: string;
}

const EVENT_GLYPH: Record<AuditEventType, EventGlyph> = {
  created:      { Icon: Plus,      color: '#15803d', tint: 'rgba(34, 197, 94, 0.12)' },
  removed:      { Icon: Minus,     color: '#dc2626', tint: 'rgba(239, 68, 68, 0.12)' },
  renamed:      { Icon: Pencil,    color: '#b45309', tint: 'rgba(245, 158, 11, 0.14)' },
  updated:      { Icon: Settings2, color: '#2563eb', tint: 'rgba(37, 99, 235, 0.12)' },
  connected:    { Icon: Link2,     color: '#0d9488', tint: 'rgba(13, 148, 136, 0.12)' },
  disconnected: { Icon: Unlink,    color: '#64748b', tint: 'rgba(100, 116, 139, 0.12)' },
};

export function PipelineChangesPanel(_props: RailPanelProps) {
  const pipelineId = usePipelineId();
  const [events, setEvents] = useState<PipelineAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  // De-dupe guard so an optimistic local event isn't double-counted if
  // a refetch ever overlaps a live broadcast.
  const seenRef = useRef<Set<string>>(new Set());

  // Cold-load the persisted feed.
  useEffect(() => {
    if (!pipelineId) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const r = await fetch(`/api/pipelines/${pipelineId}/events`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { events: PipelineAuditEvent[] };
        if (!alive) return;
        seenRef.current = new Set(j.events.map((e) => e.id));
        setEvents(j.events);
      } catch {
        if (alive) setEvents([]);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [pipelineId]);

  // Live in-session prepend — the canvas broadcasts freshly-derived
  // events on every autosave diff.
  useEffect(() => {
    if (!pipelineId) return;
    const onAppended = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as { pipelineId: string; events: PipelineAuditEvent[] };
      if (!detail || detail.pipelineId !== pipelineId) return;
      const fresh = detail.events.filter((e) => !seenRef.current.has(e.id));
      if (fresh.length === 0) return;
      fresh.forEach((e) => seenRef.current.add(e.id));
      setEvents((prev) => [...fresh.slice().reverse(), ...prev]);
    };
    window.addEventListener(AUDIT_EVENT_CHANNEL, onAppended);
    return () => window.removeEventListener(AUDIT_EVENT_CHANNEL, onAppended);
  }, [pipelineId]);

  return (
    <aside className={styles.panel} aria-label="View changes">
      <header className={styles.header}>
        <h2 className={styles.title}>View changes</h2>
      </header>

      <div className={styles.draftBar}>
        <span className={styles.draftTitle}>Activity</span>
        <button
          type="button"
          className={styles.discardBtn}
          aria-label="Discard draft changes"
          title="Discard changes — available once a deployed baseline exists"
          disabled
        >
          {renderIconByName('trash', 16, '#b91c1c')}
        </button>
      </div>

      {loading ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyHint}>Loading activity…</p>
        </div>
      ) : events.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>No activity yet</p>
          <p className={styles.emptyHint}>
            Changes to the pipeline — adding, editing, removing or
            connecting artifacts — will appear here as they happen.
          </p>
        </div>
      ) : (
        <div className={styles.feed}>
          {events.map((e) => (
            <EventRow key={e.id} event={e} />
          ))}
        </div>
      )}
    </aside>
  );
}

function EventRow({ event }: { event: PipelineAuditEvent }) {
  const glyph = EVENT_GLYPH[event.event_type] ?? EVENT_GLYPH.updated;
  const { Icon } = glyph;
  const actor = event.actor_name?.trim() || 'Someone';
  return (
    <article className={styles.event}>
      <span className={styles.eventIcon} style={{ background: glyph.tint, color: glyph.color }}>
        <Icon size={13} />
      </span>
      <div className={styles.eventBody}>
        <span className={styles.eventSummary}>{event.summary}</span>
        <span className={styles.eventMeta}>
          {actor} · {formatRelative(event.created_at)}
        </span>
      </div>
    </article>
  );
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Date.now() - then;
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
