// components/workspace/tabs/jupyter/side-panel/environment/HistoryPopover.tsx
//
// Phase 6 — small dropdown anchored under the Libraries panel
// header. Lists the last N successful builds of this notebook's
// env (newest first), with rollback per row + an Import button at
// the footer. Export lives outside the popover (it's a one-click
// download from the panel header).
//
// Foundry-clean: zero modal chrome. Click-out closes, ESC closes.
// Loading state is in-place; errors surface inline above the list.

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { History, RefreshCw, Upload } from 'lucide-react';
import sp from '../sidePanel.module.css';

interface VersionRow {
  id: string;
  manifestHash: string;
  lockHash: string;
  lockedBy: string | null;
  lockedAt: string;
}

interface Props {
  notebookId: string;
  /** Closes the popover. The parent owns the open/close state so
   *  the trigger button can sit in its header row. */
  onClose: () => void;
  /** Refetch the panel's environment after a rollback / import so
   *  the library list updates immediately (the env-builder will
   *  push the new lock to DB; the panel's polling kicks in too,
   *  but the explicit reload makes the response feel instant). */
  onAction: () => void;
}

export default function HistoryPopover({ notebookId, onClose, onAction }: Props) {
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyVersionId, setBusyVersionId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // ── Click-outside + ESC dismiss ──
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!rootRef.current) return;
      if (rootRef.current.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    // Defer the click listener by one tick so the click that
    // OPENED the popover doesn't immediately close it.
    const t = setTimeout(() => {
      document.addEventListener('mousedown', onClick);
    }, 0);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  // ── Initial fetch ──
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(
      `/api/notebooks/${encodeURIComponent(notebookId)}/environment/versions?limit=50`,
      { cache: 'no-store' },
    )
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
        return body;
      })
      .then((json) => {
        if (cancelled) return;
        setVersions(Array.isArray(json.versions) ? json.versions : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load history');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notebookId]);

  const handleRollback = useCallback(
    async (versionId: string) => {
      setBusyVersionId(versionId);
      setError(null);
      try {
        const res = await fetch(
          `/api/notebooks/${encodeURIComponent(notebookId)}/environment/rollback`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ versionId }),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
        }
        onAction();
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Rollback failed');
      } finally {
        setBusyVersionId(null);
      }
    },
    [notebookId, onAction, onClose],
  );

  const handleImportClick = useCallback(() => {
    importInputRef.current?.click();
  }, []);

  const handleImportFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ''; // reset so picking the same file twice still fires
      if (!file) return;
      setImporting(true);
      setError(null);
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Bundle file is not a JSON object');
        }
        const res = await fetch(
          `/api/notebooks/${encodeURIComponent(notebookId)}/environment/import`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parsed),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
        }
        onAction();
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Import failed');
      } finally {
        setImporting(false);
      }
    },
    [notebookId, onAction, onClose],
  );

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Environment history"
      style={{
        position: 'absolute',
        top: 'calc(100% + 4px)',
        right: 12,
        zIndex: 30,
        width: 320,
        maxHeight: 360,
        background: 'var(--card-bg-light, #fff)',
        border: '1px solid var(--border-color-light)',
        borderRadius: 6,
        boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-color-light)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--text-color-primary)',
          flexShrink: 0,
        }}
      >
        <History size={13} />
        <span>Environment history</span>
        <span style={{ marginLeft: 'auto', color: 'var(--text-color-secondary)', fontWeight: 500 }}>
          {loading ? '…' : `${versions.length}`}
        </span>
      </div>

      {error && (
        <div
          style={{
            margin: 8,
            padding: '6px 8px',
            fontSize: 11,
            color: '#cf222e',
            background: 'rgba(207,34,46,0.06)',
            border: '1px solid rgba(207,34,46,0.16)',
            borderRadius: 4,
          }}
        >
          {error}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {loading ? (
          <div style={{ padding: '20px 12px', fontSize: 12, color: 'var(--text-color-tertiary)', textAlign: 'center' }}>
            Loading…
          </div>
        ) : versions.length === 0 ? (
          <div style={{ padding: '20px 12px', fontSize: 12, color: 'var(--text-color-tertiary)', textAlign: 'center' }}>
            No builds recorded yet.
          </div>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
            {versions.map((v) => (
              <VersionItem
                key={v.id}
                version={v}
                busy={busyVersionId === v.id}
                disabled={busyVersionId !== null}
                onRollback={() => handleRollback(v.id)}
              />
            ))}
          </ul>
        )}
      </div>

      <div
        style={{
          padding: 8,
          borderTop: '1px solid var(--border-color-light)',
          display: 'flex',
          gap: 6,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={handleImportClick}
          disabled={importing}
          style={{
            flex: 1,
            padding: '6px 10px',
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: 'inherit',
            border: '1px solid var(--border-color-light)',
            background: 'var(--card-bg-light, #fff)',
            color: 'var(--text-color-primary)',
            borderRadius: 4,
            cursor: importing ? 'not-allowed' : 'pointer',
            opacity: importing ? 0.6 : 1,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
          }}
          title="Import a node-env-bundle JSON file. The bundled lock is installed byte-for-byte."
        >
          <Upload size={11} />
          {importing ? 'Importing…' : 'Import bundle'}
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleImportFile}
          style={{ display: 'none' }}
        />
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────

function VersionItem({
  version,
  busy,
  disabled,
  onRollback,
}: {
  version: VersionRow;
  busy: boolean;
  disabled: boolean;
  onRollback: () => void;
}) {
  const when = useMemo(() => formatRelative(version.lockedAt), [version.lockedAt]);
  return (
    <li
      style={{
        padding: '8px 12px',
        borderBottom: '1px solid var(--border-color-light)',
        display: 'flex',
        gap: 8,
        alignItems: 'center',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 11.5,
            fontFamily: "'Source Code Pro','SF Mono',Menlo,monospace",
            color: 'var(--text-color-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={`lock_hash: ${version.lockHash}`}
        >
          {version.lockHash.slice(0, 12)}
        </div>
        <div
          style={{
            fontSize: 10.5,
            color: 'var(--text-color-secondary)',
            marginTop: 1,
          }}
        >
          {when}
          {version.lockedBy ? ` · ${version.lockedBy}` : ''}
        </div>
      </div>
      <button
        type="button"
        onClick={onRollback}
        disabled={disabled}
        style={{
          padding: '4px 8px',
          fontSize: 11,
          fontWeight: 600,
          fontFamily: 'inherit',
          border: '1px solid var(--border-color-light)',
          background: 'transparent',
          color: 'var(--text-color-primary)',
          borderRadius: 4,
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.5 : 1,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
        }}
        title="Re-install this exact lock (skip-solve, byte-identical reproducibility)"
      >
        <RefreshCw size={10} />
        {busy ? '…' : 'Restore'}
      </button>
    </li>
  );
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diffMs = Date.now() - t;
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(mo / 12)}y ago`;
}
