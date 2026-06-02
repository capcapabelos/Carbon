'use client';

// components/workspace/tabs/pipelines/PipelineSourceNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Canvas artifact for a configured integration source (PostgreSQL,
// MongoDB, Salesforce, …). Composes the canonical ArtifactCard so the
// shell matches every other artifact family — same geometry, same
// outline, same footer treatment. Two notable differences vs. the
// other 7 kinds:
//
//   1. Uses an `<Image>` integration LOGO instead of a Blueprint glyph.
//      The iconBox tint stays neutral so the logo's brand colours
//      read cleanly (Postgres blue, Mongo green, etc.) without the
//      compartment fighting them.
//
//   2. Does NOT participate in the DAG. There are no ReactFlow Handle
//      ports — datasets synced from the source become their own
//      dataset nodes via the Import-data picker. The source is a pure
//      config endpoint.
//
// The side-action menu (Import data / Configure source / Explore
// source) follows the same click-to-open contract as the dataset /
// artifact hover-island: clicking the card toggles its visibility
// through the global HoverIslandContext (only ONE island open at a
// time across the canvas), and a click on the pane or a different
// node dismisses it. Once open, hovering the menu expands it from
// the compact icon-only state to the full labelled list — same
// micro-interaction the HoverActionIsland uses.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useMemo, useState } from 'react';
import Image from 'next/image';
import { type NodeProps } from 'reactflow';
import { usePipelineActions, useHoverIsland } from './pipelineActionsContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import ArtifactCard from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';

// Neutral iconBox tint for sources. Each integration brings its own
// brand colours via the logo image — a colourful compartment would
// fight them. 5% slate keeps the compartment present but quiet so the
// logo reads cleanly on either light or dark canvas backgrounds.
const SOURCE_TINT = 'rgba(15, 23, 42, 0.05)';

export interface PipelineSourceNodeData {
  integrationId: string;
  /** Display label for the integration (e.g. "PostgreSQL"). */
  integrationName: string;
  /** Asset path used by next/image for the integration logo. */
  logo: string;
  /** Connector display name (e.g. "New PostgreSQL connector"). */
  connectorName: string;
  /** Persisted after the user runs the connect flow once. Lets future
   *  Explore-from-menu calls skip the connect step and go straight to
   *  fetching tables; lets Configure-from-menu pre-fill the form. */
  credentialId?: string;
  sourceFileId?: string;
  /** Snapshot of the credentials the user submitted on the last successful
   *  connect. Same security boundary as the pipeline spec (workspace RLS).
   *  Stored so the credentials editor isn't empty when the user revisits.
   *  Empty object until the first connect succeeds. */
  credentials?: Record<string, any>;
}

interface MenuItem {
  id: string;
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
}

function PipelineSourceNodeImpl({ id, data, selected }: NodeProps<PipelineSourceNodeData>) {
  // Expansion (compact icons-only vs. labelled list) is driven by
  // hovering the menu itself. Visibility is owned by the global
  // hover-island context so the source's menu and the dataset /
  // artifact islands share the same "only one open at a time"
  // contract — clicking another node or the pane dismisses this one.
  const [menuExpanded, setMenuExpanded] = useState(false);
  const { openId, setOpenId } = useHoverIsland();
  const islandOpen = openId === id;
  const actions = usePipelineActions();

  const menuItems: MenuItem[] = useMemo(() => [
    {
      id: 'import-data',
      icon: renderIconByName('export', 14),
      label: 'Import data',
      onClick: () => actions?.openImportDataForSource(id),
    },
    {
      id: 'configure',
      icon: renderIconByName('edit', 14),
      label: 'Configure source',
      onClick: () => actions?.openConfigureForSource(id),
    },
    {
      id: 'explore-syncs',
      icon: renderIconByName('search', 14),
      label: 'Explore source and create syncs',
      onClick: () => actions?.openExploreForSource(id),
    },
  ], [actions, id]);

  // Closing the island also collapses the menu back to compact so a
  // re-open starts in the same state every time.
  const handleCardClick = () => {
    if (islandOpen) {
      setOpenId(null);
      setMenuExpanded(false);
    } else {
      setOpenId(id);
    }
  };

  return (
    <div className={styles.srcNodeWrapper}>
      <ArtifactCard
        selected={selected}
        icon={
          <Image
            src={data.logo}
            alt={data.integrationName}
            width={22}
            height={22}
            style={{ objectFit: 'contain' }}
          />
        }
        iconTint={SOURCE_TINT}
        title={data.connectorName}
        meta={data.integrationName}
        onClick={handleCardClick}
      />

      {islandOpen && (
        <div
          className={`${styles.srcMenu} ${menuExpanded ? styles.srcMenuExpanded : ''}`}
          onMouseEnter={() => setMenuExpanded(true)}
          onMouseLeave={() => setMenuExpanded(false)}
          // Marker attribute: same contract as HoverActionIsland — the
          // document-level mousedown listener in PipelineCanvas uses
          // `closest('[data-hover-island]')` to distinguish clicks
          // inside the menu (keep open) from clicks elsewhere on the
          // canvas (close). DO NOT remove without updating that
          // listener.
          data-hover-island
          role="menu"
        >
          {menuItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.srcMenuItem}
              role="menuitem"
              aria-label={item.label}
              title={menuExpanded ? undefined : item.label}
              onClick={(e) => {
                e.stopPropagation();
                item.onClick?.();
              }}
            >
              <span className={styles.srcMenuIcon}>{item.icon}</span>
              {menuExpanded && (
                <span className={styles.srcMenuLabel}>{item.label}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default memo(PipelineSourceNodeImpl);
