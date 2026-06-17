'use client';

// components/workspace/tabs/pipelines/artifact/ArtifactCard.tsx
// ═══════════════════════════════════════════════════════════════════
// Canonical container for the 8 pipeline artifact kinds (source,
// dataset, transform_path, pipeline_join, pipeline_split, and the
// three pipeline_output variants).
//
// Layout contract:
//
//   .header (FIXED height, identical across all artifacts)
//     ├─ .iconBox  (tinted left compartment, fills header height)
//     └─ .titleWrap
//          ├─ .title
//          └─ .subtitle (optional)
//   .footer (optional, subtle band)
//   .handleRows (optional)
//     └─ .handleRow × N
//
// The icon compartment is anchored to the header row only — it does
// NOT span the whole card. That keeps the "title cell" identical in
// thickness whether the artifact is a bare dataset or a split with
// extra rows below.
//
// What this component intentionally does NOT do:
//   - render ReactFlow <Handle/>s. Each artifact still mounts its
//     own handles because their positions/ids/polarity differ per
//     kind. The card just provides the labelled rows the handles
//     align against; handles are passed as `handles` and rendered
//     as direct children of the card root.
//   - manage hover-island / edit-pill state. Those overlays sit
//     outside the card in the artifact wrapper and stay unchanged.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { Loader2 } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import type { ReadMode } from '@/lib/pipelines/readMode';
import { CHECKPOINT_STRATEGY_LABEL, type CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import styles from './artifactCard.module.css';

export type ArtifactCardState =
  | 'idle'      // default — no status decoration
  | 'pending'   // muted footer, no badge
  | 'running'   // amber ring + spinner badge
  | 'success'   // green-tinted footer label
  | 'warning'   // amber ring + warning-sign badge (non-blocking issue)
  | 'error';    // red ring + alert badge

export interface ArtifactCardProps {
  /** Visual state. Drives the border ring + floating badge + footer
   *  variant. Default 'idle' = neutral artifact (e.g. a dataset). */
  state?: ArtifactCardState;
  /** Whether this artifact is the currently-selected node. Composes
   *  with state-specific rings (error+selected goes red). */
  selected?: boolean;
  /** Icon glyph rendered inside the tinted left compartment. Pass
   *  null to render the no-icon variant (header collapses to just
   *  the title wrap). */
  icon?: React.ReactNode;
  /** Per-kind tint for the icon compartment. Falls back to neutral
   *  slate when omitted. */
  iconTint?: string;
  /** Optional fill for the whole header band (behind the title too,
   *  not just the icon box). Used by the collapsed color-group card so
   *  the artifact carries its group colour across the top. Omit for the
   *  default white header. */
  headerTint?: string;
  /** Title (and any header glyph) colour when the header is filled with
   *  a solid `headerTint` — pass e.g. '#fff' so the label stays legible
   *  on the colour. Omit to keep the default dark title. */
  headerTextColor?: string;
  /** Foreground colour for the icon glyph. */
  iconColor?: string;
  /** Primary label. Single line, ellipsis on overflow. */
  title: React.ReactNode;
  /** Inline subtitle below the title inside the header. Distinct
   *  from the footer — sits inside the body, no background. */
  subtitle?: React.ReactNode;
  /** Footer text. Single-line; truncates with ellipsis. Pass null
   *  for cards without a footer (e.g. compact variants). */
  meta?: React.ReactNode;
  /** Optional handle rows rendered between the footer and the card
   *  bottom. Build via <ArtifactHandleRow> children. */
  handleRows?: React.ReactNode;
  /** Manual override for the floating badge. Defaults to the icon
   *  derived from `state` (alert for error, spinner for running). */
  statusBadge?: React.ReactNode;
  /** Tooltip on the status badge — typically the compiler error
   *  message for state='error'. */
  statusTitle?: string;

  className?: string;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Cursor hint. Defaults to 'pointer' when any handler is supplied. */
  interactive?: boolean;
  /** Slimmer footer padding for artifacts whose meta line is a short
   *  status (e.g. outputs: "Not yet deployed"). Header geometry stays
   *  unchanged so the icon row aligns with every other artifact on
   *  the canvas. */
  compact?: boolean;

  /** Optional ReactFlow <Handle/>s — rendered as direct children of
   *  the card so they anchor to its bounding box. Kept opaque
   *  (typed as ReactNode) so this module stays free of ReactFlow
   *  type imports. */
  handles?: React.ReactNode;

  /** Propagated computation mode for this artifact. `incremental`
   *  renders a small footer pill so the whole DAG reads consistently;
   *  `snapshot` (the default) renders nothing to avoid clutter. */
  readMode?: ReadMode;

  /** Marked as a checkpoint — renders a flag badge in the top-right
   *  corner. When a status badge (error/warning/running) is also shown,
   *  the flag sits to its left so both stay visible. */
  checkpoint?: boolean;
  /** The checkpoint's storage strategy — surfaced in the flag badge's
   *  tooltip ("Checkpoint · Short-term disk"). Omit → bare "Checkpoint". */
  checkpointStrategy?: CheckpointStrategy;

  /** Marks the artifact as an INTERMEDIATE (utilitarian pipeline-operation)
   *  output — renders a muted grey "Intermediate" chip in the footer so it
   *  reads as scaffolding, not a deliberate dataset. */
  intermediate?: boolean;
}

function footerClassForState(state: ArtifactCardState): string {
  // Success keeps the neutral footer colour — the "N columns" payload
  // is itself the success signal, no need to repaint it green. Only
  // error / warning / running shift the text colour; idle / pending /
  // success share the default tertiary grey.
  switch (state) {
    case 'error':   return styles.footerError;
    case 'warning': return styles.footerWarning;
    case 'running': return styles.footerRunning;
    default:        return '';
  }
}

function defaultBadgeForState(state: ArtifactCardState): React.ReactNode | null {
  switch (state) {
    case 'error':
      // Blueprint `error` is a filled-disc glyph with the exclamation
      // as an evenodd cutout: painted red, it reads as a self-contained
      // error indicator without the badge needing its own ring or
      // background. Sized to fill the 18px slot edge-to-edge so the
      // mark looks deliberate, not stamped over the artifact.
      return (
        <span className={`${styles.badge} ${styles.badgeError}`}>
          {renderIconByName('error', 18, '#b91c1c')}
        </span>
      );
    case 'warning':
      // Filled warning-sign in amber — same family as `error` but for
      // non-blocking issues. The bare halo holds the glyph; no extra
      // ring needed because the BP shape is self-contained.
      return (
        <span className={`${styles.badge} ${styles.badgeWarning}`}>
          {renderIconByName('warning-sign', 18, '#f59e0b')}
        </span>
      );
    case 'running':
      // Loader2 is an outline glyph — keep the ringed white badge so
      // the spinner stays legible above the canvas background.
      return (
        <span className={`${styles.badge} ${styles.badgeRunning}`}>
          <Loader2 size={11} className={styles.badgeSpinner} />
        </span>
      );
    default:
      return null;
  }
}

export function ArtifactCard({
  state = 'idle',
  selected = false,
  icon,
  iconTint,
  headerTint,
  headerTextColor,
  iconColor,
  title,
  subtitle,
  meta,
  handleRows,
  statusBadge,
  statusTitle,
  className,
  onClick,
  onDoubleClick,
  interactive,
  compact,
  handles,
  readMode,
  checkpoint,
  checkpointStrategy,
  intermediate,
}: ArtifactCardProps) {
  const isInteractive = interactive ?? (!!onClick || !!onDoubleClick);
  const hasIcon = icon !== null && icon !== undefined;
  const incremental = readMode === 'incremental';
  // Footer pills (Intermediate / Incremental) force the footer row even
  // when there's no meta text, and switch it to the inline pill layout.
  const hasPills = incremental || !!intermediate;
  const hasMeta = (meta !== null && meta !== undefined) || hasPills;
  const hasHandleRows = !!handleRows;
  const headerOnly = !hasMeta && !hasHandleRows;

  const rootClassName = [
    styles.card,
    hasIcon ? '' : styles.cardNoIcon,
    headerOnly ? styles.cardHeaderOnly : '',
    compact ? styles.cardCompact : '',
    selected ? styles.stateSelected : '',
    state === 'error' ? styles.stateError : '',
    state === 'warning' ? styles.stateWarning : '',
    state === 'running' ? styles.stateRunning : '',
    isInteractive ? styles.cardInteractive : styles.cardStatic,
    className ?? '',
  ].filter(Boolean).join(' ');

  // CSS custom properties aren't on React.CSSProperties; cast through
  // a record to set them without `any`.
  const iconStyle = {} as Record<string, string>;
  if (iconTint)  iconStyle['--ac-icon-tint']  = iconTint;
  if (iconColor) iconStyle['--ac-icon-color'] = iconColor;

  const badge = statusBadge !== undefined
    ? statusBadge
    : defaultBadgeForState(state);

  return (
    <div
      className={rootClassName}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {badge !== null && (
        <span title={statusTitle} aria-hidden={!statusTitle}>
          {badge}
        </span>
      )}

      {checkpoint && (
        <span
          className={`${styles.checkpointBadge} ${badge !== null ? styles.checkpointBadgeShifted : ''}`}
          title={checkpointStrategy ? `Checkpoint · ${CHECKPOINT_STRATEGY_LABEL[checkpointStrategy]}` : 'Checkpoint'}
        >
          {renderIconByName('flag', 11, '#fff')}
        </span>
      )}

      <div
        className={styles.header}
        style={(headerTint || headerTextColor) ? ({
          ...(headerTint ? { '--ac-header-tint': headerTint } : {}),
          ...(headerTextColor ? { '--ac-header-text': headerTextColor } : {}),
        } as React.CSSProperties) : undefined}
      >
        {hasIcon && (
          <div className={styles.iconBox} style={iconStyle as React.CSSProperties}>
            {icon}
          </div>
        )}
        <div className={styles.titleWrap}>
          <div className={styles.title} title={typeof title === 'string' ? title : undefined}>
            {title}
          </div>
          {subtitle && (
            <div className={styles.subtitle}>{subtitle}</div>
          )}
        </div>
      </div>

      {hasMeta && (
        <div className={`${styles.footer} ${footerClassForState(state)}${hasPills ? ` ${styles.footerRow}` : ''}`}>
          {hasPills ? (
            <>
              {(meta !== null && meta !== undefined) && <span className={styles.footerText}>{meta}</span>}
              {intermediate && (
                <span className={styles.intermediatePill} title="Intermediate — a utilitarian pipeline-operation output, not a deliberate dataset">
                  Intermediate
                </span>
              )}
              {incremental && (
                <span className={styles.readModePill} title="Incremental computation — propagated from this artifact's inputs">
                  Incremental
                </span>
              )}
            </>
          ) : meta}
        </div>
      )}

      {hasHandleRows && (
        <div className={styles.handleRows}>{handleRows}</div>
      )}

      {handles}
    </div>
  );
}

// ─────────────────────────────────────────────────── Composable slots

/** Labelled handle row. Use for joins (Left / Right inputs) and
 *  splits (Input / True / False outputs). The row only carries the
 *  label — the visible port is the ReactFlow Handle anchored to the
 *  card edge at the row's vertical centre. Pass `align="right"` for
 *  output rows so the label sits next to the right-edge handle. */
export function ArtifactHandleRow({
  label,
  align = 'left',
}: {
  label: React.ReactNode;
  align?: 'left' | 'right';
}) {
  return (
    <div className={`${styles.handleRow} ${align === 'right' ? styles.handleRowRight : ''}`}>
      <span>{label}</span>
    </div>
  );
}

/** Hollow dot used inline inside the footer (e.g. "● Not yet
 *  deployed" on an output artifact). Inherits the footer colour. */
export function ArtifactFooterDot() {
  return <span className={styles.footerDot} aria-hidden />;
}

export default ArtifactCard;
