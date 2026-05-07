// components/workspace/tabs/jupyter/ServerStatus.tsx
//
// Foundry-style "Active / Paused / …" pill dropdown for the notebook
// embed top-nav. Consumes the full lifecycle enum from
// useNotebookServerLifecycle so the pill colour, label and dropdown
// affordances stay in sync with what the overlay below shows.
//
// Pill variants:
//
//   running    → green "Active"     (Zap icon)
//   paused     → orange "Paused"    (Pause icon)
//   resuming   → blue "Resuming…"   (inline spinner, transitioning)
//   pausing    → blue "Pausing…"    (inline spinner, transitioning)
//   checking   → grey "Checking…"   (inline spinner, only on mount)
//   error      → red  "Error"       (AlertCircle icon)
//
// Dropdown items adapt to the state — Pause when running, Resume when
// paused, Retry when error. Restart is offered whenever the server is
// in a settled state (running/paused). During transitions the items
// that would issue another mutation are disabled to prevent the user
// from racing the in-flight call.

'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  Pause,
  Play,
  RefreshCcw,
  RotateCcw,
  ScrollText,
  Zap,
} from 'lucide-react';
import type { LifecycleStatus } from './useNotebookServerLifecycle';
import styles from './jupyter.module.css';

/** @deprecated kept for back-compat; use LifecycleStatus from
 *  useNotebookServerLifecycle directly. */
export type NotebookServerStatus = LifecycleStatus;

interface ServerStatusProps {
  status: LifecycleStatus;
  /** Last error message from the lifecycle hook; tooltip-only here. */
  errorMessage?: string | null;
  onPause: () => void | Promise<void>;
  onResume: () => void | Promise<void>;
  onRestart: () => void | Promise<void>;
  /** Optional — only relevant when status='error'. Re-issues the
   *  status check (refresh). Distinct from onRestart which would
   *  bounce the server itself. */
  onRetry?: () => void | Promise<void>;
  onViewLogs?: () => void;
}

interface PillPresentation {
  className: string;
  icon: React.ReactNode;
  label: string;
  /** When true the dropdown's mutation actions are disabled — we're
   *  mid-transition or unsure (`checking`/`error`). */
  isLocked: boolean;
}

function getPillPresentation(status: LifecycleStatus): PillPresentation {
  switch (status) {
    case 'running':
      return {
        className: styles.statusBtnActive,
        icon: <Zap size={13} />,
        label: 'Active',
        isLocked: false,
      };
    case 'paused':
      return {
        className: styles.statusBtnPaused,
        icon: <Pause size={13} />,
        label: 'Paused',
        isLocked: false,
      };
    case 'resuming':
      return {
        className: styles.statusBtnTransitioning,
        icon: <span className={styles.statusBtnSpinner} />,
        label: 'Resuming…',
        isLocked: true,
      };
    case 'pausing':
      return {
        className: styles.statusBtnTransitioning,
        icon: <span className={styles.statusBtnSpinner} />,
        label: 'Pausing…',
        isLocked: true,
      };
    case 'checking':
      return {
        className: styles.statusBtnChecking,
        icon: <span className={styles.statusBtnSpinner} />,
        label: 'Checking…',
        isLocked: true,
      };
    case 'error':
      return {
        className: styles.statusBtnError,
        icon: <AlertCircle size={13} />,
        label: 'Error',
        // Locked from the user's perspective: pause/resume don't make
        // sense until we re-check. Retry stays available.
        isLocked: true,
      };
  }
  // Defensive fallback. The switch above is exhaustive over
  // LifecycleStatus, but a stale Fast Refresh state or a backend drift
  // can land an unexpected string here at runtime — without a default
  // the function returns `undefined` and crashes the component on
  // `pill.label`. Treat unknowns as `checking`-equivalent: locked
  // controls, neutral spinner, generic label.
  return {
    className: styles.statusBtnChecking,
    icon: <span className={styles.statusBtnSpinner} />,
    label: 'Checking…',
    isLocked: true,
  };
}


export default function ServerStatus({
  status, errorMessage,
  onPause, onResume, onRestart, onRetry, onViewLogs,
}: ServerStatusProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const w = wrapRef.current;
      if (w && !w.contains(e.target as Node)) setOpen(false);
    };
    const t = setTimeout(() => document.addEventListener('mousedown', onDocClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [open]);

  const pill = getPillPresentation(status);

  const showPause   = status === 'running';
  const showResume  = status === 'paused';
  const showRetry   = status === 'error' && !!onRetry;
  // Restart only makes sense when we're confident about the
  // current state — i.e. when the server is settled.
  const canRestart  = status === 'running' || status === 'paused';

  const tooltip = status === 'error' && errorMessage
    ? errorMessage
    : pill.label;

  return (
    <div className={styles.statusWrap} ref={wrapRef}>
      <button
        type="button"
        className={pill.className}
        aria-haspopup="menu"
        aria-expanded={open}
        title={tooltip}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.statusBtnIcon}>{pill.icon}</span>
        <span className={styles.statusBtnLabel}>{pill.label}</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div className={styles.statusDropdown} role="menu">
          {showRetry && (
            <button
              type="button"
              role="menuitem"
              className={styles.statusMenuItem}
              onClick={() => { setOpen(false); onRetry?.(); }}
            >
              <span className={styles.statusMenuIcon}><RotateCcw size={14} /></span>
              <span>Retry</span>
            </button>
          )}

          {showPause && (
            <button
              type="button"
              role="menuitem"
              className={styles.statusMenuItem}
              onClick={() => { setOpen(false); onPause(); }}
              disabled={pill.isLocked}
            >
              <span className={styles.statusMenuIcon}><Pause size={14} /></span>
              <span>Pause workspace</span>
            </button>
          )}

          {showResume && (
            <button
              type="button"
              role="menuitem"
              className={styles.statusMenuItem}
              onClick={() => { setOpen(false); onResume(); }}
              disabled={pill.isLocked}
            >
              <span className={styles.statusMenuIcon}><Play size={14} /></span>
              <span>Resume workspace</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className={styles.statusMenuItem}
            onClick={() => { setOpen(false); onRestart(); }}
            disabled={!canRestart}
          >
            <span className={styles.statusMenuIcon}><RefreshCcw size={14} /></span>
            <span>Restart workspace</span>
          </button>

          <div className={styles.statusMenuSep} />

          <button
            type="button"
            role="menuitem"
            className={styles.statusMenuItem}
            onClick={() => { setOpen(false); onViewLogs?.(); }}
            disabled={!onViewLogs}
          >
            <span className={styles.statusMenuIcon}><ScrollText size={14} /></span>
            <span>View logs</span>
          </button>
        </div>
      )}
    </div>
  );
}
