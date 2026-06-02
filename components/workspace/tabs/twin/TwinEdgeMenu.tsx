// components/workspace/tabs/twin/TwinEdgeMenu.tsx
// Context menu for right-clicking edges in the Twin graph.
'use client';

import React, { useEffect, useRef } from 'react';
import type { TwinGraphEdge, TwinGraphNode } from './hooks/useTwinGraph';
import { getRelColor } from './hooks/useTwinGraph';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './twin.module.css';

export interface TwinEdgeMenuProps {
  edgeId: string;
  position: { x: number; y: number };
  edgeDataMap: Map<string, TwinGraphEdge>;
  dataMap: Map<string, TwinGraphNode>;
  onClose: () => void;
  onInspect: (edgeId: string) => void;
  onDismiss: (edgeId: string) => void;
  onViewInModelManager?: (linkTypeId: string) => void;
}

export default function TwinEdgeMenu({
  edgeId, position, edgeDataMap, dataMap,
  onClose, onInspect, onDismiss, onViewInModelManager,
}: TwinEdgeMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', handler), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', handler); };
  }, [onClose]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const edge = edgeDataMap.get(edgeId);
  if (!edge) return null;

  const displayName = edge.properties?.displayName || edge.properties?.linkTypeName || edge.properties?.name || edge.relType;
  const color = getRelColor(edge.relType);
  const srcNode = dataMap.get(edge.sourceId);
  const tgtNode = dataMap.get(edge.targetId);
  const linkTypeId = edge.properties?.id || edge.properties?.linkTypeId;

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(position.x, window.innerWidth - 230),
    top: Math.min(position.y, window.innerHeight - 250),
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.contextMenu} style={menuStyle}>
      {/* Header */}
      <div className={styles.contextMenuHeader}>
        <div className={styles.contextMenuDot} style={{ backgroundColor: color }} />
        <div className={styles.contextMenuName}>{displayName}</div>
      </div>
      <div style={{ padding: '2px 12px 6px', fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.3 }}>
        {srcNode?.displayName || '?'} &rarr; {tgtNode?.displayName || '?'}
      </div>

      <div className={styles.contextMenuDivider} />

      {/* Inspect */}
      <button className={styles.contextMenuItem} onClick={() => { onInspect(edgeId); onClose(); }}>
        {renderIconByName('info-sign', 14, 'currentColor')}
        Inspect properties
      </button>

      {/* View in Model Manager — only for link type edges (RELATES_TO) */}
      {edge.relType === 'RELATES_TO' && linkTypeId && (
        <button
          className={styles.contextMenuItem}
          onClick={() => { if (onViewInModelManager) { onViewInModelManager(linkTypeId); onClose(); } }}
        >
          {renderIconByName('link', 14, 'currentColor')}
          View in Ontology Manager
        </button>
      )}

      <div className={styles.contextMenuDivider} />

      {/* Dismiss */}
      <button className={styles.contextMenuItem} onClick={() => { onDismiss(edgeId); onClose(); }}>
        {renderIconByName('eye-off', 14, 'currentColor')}
        Dismiss from scene
      </button>

      {/* Delete */}
      <button className={`${styles.contextMenuItem} ${styles.contextMenuItemDanger}`} onClick={() => { onClose(); }}>
        {renderIconByName('issue', 14, '#cf222e')}
        Delete {displayName}
      </button>
    </div>
  );
}
