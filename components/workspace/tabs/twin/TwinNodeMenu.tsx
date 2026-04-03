// components/workspace/tabs/twin/TwinNodeMenu.tsx — v4.0
// Context menu with expand/collapse, pin/unpin, inspect, dismiss
// All icons use Blueprint (BP) icon set via renderIconByName.

'use client';

import React, { useEffect, useRef } from 'react';
import type { Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { TwinGraphNode } from './hooks/useTwinGraph';
import { getDefaultLabelColor } from './hooks/useTwinGraph';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './twin.module.css';

export interface TwinMenuPosition { x: number; y: number; }

export interface TwinNodeMenuProps {
  nodeId: string;
  position: TwinMenuPosition;
  dataMap: Map<string, TwinGraphNode>;
  allRelationships: NvlRelationship[];
  onClose: () => void;
  onInspect: (nodeId: string) => void;
  onExpand: (nodeId: string) => void;
  onCollapse: (nodeId: string) => void;
  onSelectRelated: (nodeIds: string[]) => void;
  onDismissNodes: (nodeIds: string[]) => void;
  onFitToNodes: (nodeIds: string[]) => void;
  onPinNode: (nodeId: string) => void;
  onUnpinNode: (nodeId: string) => void;
  isPinned: boolean;
  isExpanded: boolean;
  isExpandable: boolean;
  isCollapsible: boolean;
  neighborCount: number;
  onToggleSelect?: (nodeId: string) => void;
  isSelected?: boolean;
  onHideNode?: (nodeId: string) => void;
}

export default function TwinNodeMenu({
  nodeId, position, dataMap, allRelationships,
  onClose, onInspect, onExpand, onCollapse,
  onSelectRelated, onDismissNodes, onFitToNodes,
  onPinNode, onUnpinNode,
  isPinned, isExpanded, isExpandable, isCollapsible, neighborCount,
  onToggleSelect, isSelected,
  onHideNode,
}: TwinNodeMenuProps) {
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

  const rawNode = dataMap.get(nodeId);
  const displayName = rawNode?.displayName || nodeId;
  const label = rawNode?.label || 'Unknown';
  const color = rawNode?.properties?.color || getDefaultLabelColor(label);

  const connectedIds = [...new Set(
    allRelationships
      .filter((r) => r.from === nodeId || r.to === nodeId)
      .map((r) => (r.from === nodeId ? r.to : r.from))
  )];

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(position.x, window.innerWidth - 230),
    top: Math.min(position.y, window.innerHeight - 380),
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.contextMenu} style={menuStyle}>
      {/* Header */}
      <div className={styles.contextMenuHeader}>
        <div className={styles.contextMenuDot} style={{ backgroundColor: color }} />
        <div className={styles.contextMenuName}>{displayName}</div>
        <span className={styles.contextMenuLabel} style={{ color }}>:{label}</span>
      </div>

      <div className={styles.contextMenuDivider} />

      {/* Select / Deselect (browser mode) */}
      {onToggleSelect && (
        <button className={styles.contextMenuItem} onClick={() => { onToggleSelect(nodeId); onClose(); }}>
          {isSelected
            ? <>{renderIconByName('cross-circle', 14, '#cf222e')} Deselect</>
            : <>{renderIconByName('tick-circle', 14, '#2d72d2')} Select for workspace</>
          }
        </button>
      )}

      {/* Inspect */}
      <button className={styles.contextMenuItem} onClick={() => { onInspect(nodeId); onClose(); }}>
        {renderIconByName('info-sign', 14, 'currentColor')}
        Inspect properties
      </button>

      {/* Expand / Collapse */}
      {isExpandable && !isExpanded && (
        <button className={styles.contextMenuItem} onClick={() => { onExpand(nodeId); onClose(); }}>
          {renderIconByName('object-view', 14, 'currentColor')}
          Expand ({neighborCount} neighbors)
        </button>
      )}
      {(isExpanded || isCollapsible) && (
        <button className={styles.contextMenuItem} onClick={() => { onCollapse(nodeId); onClose(); }}>
          {renderIconByName('object-view', 14, 'currentColor')}
          Collapse ({neighborCount})
        </button>
      )}

      {/* Pin / Unpin */}
      {isPinned ? (
        <button className={styles.contextMenuItem} onClick={() => { onUnpinNode(nodeId); onClose(); }}>
          {renderIconByName('unpin', 14, 'currentColor')}
          Unpin
        </button>
      ) : (
        <button className={styles.contextMenuItem} onClick={() => { onPinNode(nodeId); onClose(); }}>
          {renderIconByName('pin', 14, 'currentColor')}
          Pin
        </button>
      )}

      {connectedIds.length > 0 && (
        <>
          <div className={styles.contextMenuDivider} />
          <button className={styles.contextMenuItem} onClick={() => { onSelectRelated(connectedIds); onClose(); }}>
            {renderIconByName('search-around', 14, 'currentColor')}
            Select related ({connectedIds.length})
          </button>
          <button className={styles.contextMenuItem} onClick={() => { onFitToNodes([nodeId, ...connectedIds]); onClose(); }}>
            {renderIconByName('zoom-to-fit', 14, 'currentColor')}
            Zoom to neighborhood
          </button>
        </>
      )}

      <div className={styles.contextMenuDivider} />
      <button className={styles.contextMenuItem} onClick={() => { onDismissNodes([nodeId]); onClose(); }}>
        {renderIconByName('eye-off', 14, 'currentColor')}
        Dismiss from scene
      </button>
      {onHideNode && (
        <button className={`${styles.contextMenuItem} ${styles.contextMenuItemDanger}`} onClick={() => { onHideNode(nodeId); onClose(); }}>
          {renderIconByName('trash', 14, 'currentColor')}
          Delete from Twin
        </button>
      )}
    </div>
  );
}
