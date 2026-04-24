// ═══════════════════════════════════════════════════════════════════
// PlaceholderArtifactNode.tsx — v0 renderer for every artifact kind
//
// Shows the artifact label + kind badge, with handles for incoming
// and outgoing connections.  Replaced kind-by-kind as we build the
// real renderers (SourceSinkNode, TransformNode, PolicyNode, ...).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import s from './PlaceholderArtifactNode.module.css';
import type { ArtifactData } from '../types';

export default function PlaceholderArtifactNode({ data, selected }: NodeProps<ArtifactData>) {
  return (
    <div className={s.node} data-kind={data.kind} data-selected={selected ? 'true' : 'false'}>
      {/* Incoming */}
      <Handle
        type="target"
        position={Position.Left}
        className={s.handle}
      />

      <div className={s.body}>
        <div className={s.kindBadge} data-kind={data.kind}>{data.kind}</div>
        <div className={s.label}>{data.label}</div>
        {data.description && <div className={s.description}>{data.description}</div>}
      </div>

      {/* Outgoing */}
      <Handle
        type="source"
        position={Position.Right}
        className={s.handle}
      />
    </div>
  );
}
