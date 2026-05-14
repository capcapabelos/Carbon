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
// The hover-side action menu is a source-specific affordance: it
// stays as a separate floating element next to the wrapper, rendered
// only while the cursor is over the node. Driven by local hover
// state — keeps the source node decoupled from the global
// HoverIslandContext that other artifacts share.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useMemo, useState } from 'react';
import Image from 'next/image';
import { Download, Edit3, GitBranch } from 'lucide-react';
import { type NodeProps } from 'reactflow';
import { usePipelineActions } from './PipelineCanvas';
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
  const [hovered, setHovered] = useState(false);
  const [menuExpanded, setMenuExpanded] = useState(false);
  const actions = usePipelineActions();

  const menuItems: MenuItem[] = useMemo(() => [
    {
      id: 'import-data',
      icon: <Download size={14} />,
      label: 'Import data',
      onClick: () => actions?.openImportDataForSource(id),
    },
    {
      id: 'configure',
      icon: <Edit3 size={14} />,
      label: 'Configure source',
      onClick: () => actions?.openConfigureForSource(id),
    },
    {
      id: 'explore-syncs',
      icon: <GitBranch size={14} />,
      label: 'Explore source and create syncs',
      onClick: () => actions?.openExploreForSource(id),
    },
  ], [actions, id]);

  return (
    <div
      className={styles.srcNodeWrapper}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => { setHovered(false); setMenuExpanded(false); }}
    >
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
        interactive={false}
      />

      {hovered && (
        <div
          className={`${styles.srcMenu} ${menuExpanded ? styles.srcMenuExpanded : ''}`}
          onMouseEnter={() => setMenuExpanded(true)}
          onMouseLeave={() => setMenuExpanded(false)}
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
