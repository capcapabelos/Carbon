'use client';

// Collapsed color-group node — the single card that stands in for a
// whole color group's worth of artifacts while the group is collapsed.
// Built on the shared ArtifactCard so it reads as a first-class canvas
// artifact (same near-square chrome, same icon-in-its-box header as a
// dataset), tinted with the group's colour. A subtle card stacked
// behind hints "this is a group of nodes". Double-click (or the canvas
// expand action) dispatches `pipeline:expand-group` to restore the block.

import { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import ArtifactCard from './artifact/ArtifactCard';
import canvasStyles from './pipelineCanvas.module.css';
import styles from './pipelineCollapsedGroupNode.module.css';

export interface PipelineCollapsedGroupNodeData {
  groupId: string;
  name: string;
  color: string;
  count: number;
}

export const EXPAND_GROUP_EVENT = 'pipeline:expand-group';
export const COLLAPSE_GROUP_EVENT = 'pipeline:collapse-group';

function PipelineCollapsedGroupNodeImpl({ data, selected }: NodeProps<PipelineCollapsedGroupNodeData>) {
  const expand = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(EXPAND_GROUP_EVENT, { detail: { groupId: data.groupId } }));
    }
  };

  const count = data.count;

  return (
    <div className={styles.stack} title="Double-click to expand">
      <ArtifactCard
        selected={selected}
        icon={renderIconByName('group-objects', 18, '#fff')}
        iconTint="rgba(255, 255, 255, 0.16)"
        headerTint={data.color}
        headerTextColor="#fff"
        iconColor="#fff"
        title={data.name}
        meta={`${count} contained node${count === 1 ? '' : 's'}`}
        onDoubleClick={expand}
        handles={
          <>
            <Handle type="target" position={Position.Left} className={canvasStyles.handle} />
            <Handle type="source" position={Position.Right} className={canvasStyles.handle} />
          </>
        }
      />
    </div>
  );
}

export default memo(PipelineCollapsedGroupNodeImpl);
