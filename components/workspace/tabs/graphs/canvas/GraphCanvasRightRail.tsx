// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphCanvasRightRail.tsx
// ═══════════════════════════════════════════════════════════════════
// Floating vertical rail anchored to the top-right edge of GraphCanvas.
// Mirrors the visual language of the left cornerBtn / GraphCanvasToolbar
// (theme-aware surface, soft shadow, 3px radius). Holds the panel
// switchers + a single expand/collapse chevron whose glyph flips
// between double-chevron-left (expand) and double-chevron-right
// (collapse) depending on which side panel is currently open.
//
// Purely presentational: every action is a callback owned by the
// parent so this rail does not hold any panel state of its own.
// Icons are pulled from the central Blueprint icon registry via
// renderIconByName — no inline SVG paths.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './graphCanvasRightRail.module.css';

export interface GraphCanvasRightRailProps {
  /** Whether the configuration drawer (GraphSidebar) is open. Drives
   *  the active state of the properties button. */
  configOpen: boolean;
  /** Toggle the configuration drawer. */
  onToggleConfig: () => void;
  /** Whether the build drawer (GraphBuildSidebar) is open. Drives
   *  the active state of the build button. */
  buildOpen: boolean;
  /** Toggle the build drawer. */
  onToggleBuild: () => void;
  /** Whether the data-source drawer is open. Drives the active state
   *  of the data-cloud button. */
  dataSourceOpen: boolean;
  /** Toggle the data-source drawer. */
  onToggleDataSource: () => void;
  /** Optional logo URL — when set, the data-cloud button morphs into
   *  the selected source's logo (preserving the original behaviour of
   *  the old top-left corner button). */
  dataSourceLogoSrc?: string | null;
}

export default function GraphCanvasRightRail({
  configOpen,
  onToggleConfig,
  buildOpen,
  onToggleBuild,
  dataSourceOpen,
  onToggleDataSource,
  dataSourceLogoSrc,
}: GraphCanvasRightRailProps) {
  // The build drawer is wider (480px) than the other two (420px), so
  // we pick the right shift class based on which one is currently open.
  // Mutual exclusion is enforced upstream by GraphCanvas, so at most
  // one of these is true at any time — no need to combine offsets.
  const anyOpen = configOpen || buildOpen || dataSourceOpen;
  const shiftClass = buildOpen
    ? styles.rootShiftedBuild
    : anyOpen
    ? styles.rootShifted
    : '';

  // The bottom chevron mirrors "any panel open" — its glyph flips
  // direction and its click collapses whichever is currently open
  // (or opens config as the default expand target when none is).
  const onChevronClick = () => {
    if (dataSourceOpen) onToggleDataSource();
    else if (buildOpen) onToggleBuild();
    else onToggleConfig();
  };

  return (
    <div
      className={`${styles.root} ${shiftClass}`}
      role="toolbar"
      aria-orientation="vertical"
      aria-label="Canvas right rail"
    >
      <RailButton
        icon="properties"
        title="Configuration"
        ariaLabel="Open configuration panel"
        onClick={onToggleConfig}
        active={configOpen}
      />

      <RailButton
        icon="build"
        title="Build"
        ariaLabel="Open build panel"
        onClick={onToggleBuild}
        active={buildOpen}
      />

      <RailButton
        icon="data-cloud"
        logoSrc={dataSourceLogoSrc ?? undefined}
        title={
          dataSourceOpen
            ? 'Collapse data sources'
            : dataSourceLogoSrc
            ? 'Data source'
            : 'Data sources'
        }
        ariaLabel="Toggle data sources panel"
        onClick={onToggleDataSource}
        active={dataSourceOpen}
      />

      <span className={styles.divider} aria-hidden />

      <RailButton
        icon={anyOpen ? 'double-chevron-right' : 'double-chevron-left'}
        title={anyOpen ? 'Collapse panel' : 'Expand panel'}
        ariaLabel={anyOpen ? 'Collapse panel' : 'Expand panel'}
        onClick={onChevronClick}
      />
    </div>
  );
}

// ─── Single icon button ──────────────────────────────────────────
function RailButton({
  icon,
  title,
  ariaLabel,
  onClick,
  active,
  disabled,
  logoSrc,
}: {
  icon: string;
  title: string;
  ariaLabel: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  /** Optional logo URL — when set, replaces the BP icon glyph with
   *  an <img> at the same optical size. Used by the data-source
   *  button to morph into the bound source's brand mark. */
  logoSrc?: string;
}) {
  const cls = [styles.btn, active ? styles.btnActive : '']
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={active}
    >
      {logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoSrc} alt="" className={styles.btnLogo} />
      ) : (
        renderIconByName(icon, 16, 'currentColor')
      )}
    </button>
  );
}
