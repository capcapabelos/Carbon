/// components/dashboard/canvas/edges/CustomEdge.tsx
// OPTIMIZED edge component with working delete button
// v4.2: Delete button ahora funciona usando useReactFlow

import React, { memo, useState } from 'react';
import { getBezierPath, useReactFlow, type EdgeProps } from 'reactflow';
import { X } from 'lucide-react';
import { NodeConnectionTypes, type NodeConnectionType } from '../constants';
import styles from './CustomEdge.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CustomEdgeData {
  connectionType?: NodeConnectionType;
  label?: string;
  hasError?: boolean;
  isRunning?: boolean;
  isSuccess?: boolean;
  itemCount?: number;
  showDeleteButton?: boolean;
  animated?: boolean;
}

export type CustomEdgeProps = EdgeProps<CustomEdgeData>;

// ============================================================================
// COMPONENT
// ============================================================================

function CustomEdgeBase({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
  markerEnd,
  style,
}: CustomEdgeProps) {
  const { deleteElements } = useReactFlow();
  const [isHovered, setIsHovered] = useState(false);

  // Bezier path calculation
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.25,
  });

  // Build class string
  let edgeClass = styles.customEdge;
  if (selected) edgeClass += ' ' + styles.selected;
  if (isHovered) edgeClass += ' ' + styles.hovered;
  if (data?.hasError) edgeClass += ' ' + styles.error;
  if (data?.isRunning) edgeClass += ' ' + styles.running;
  if (data?.isSuccess) edgeClass += ' ' + styles.success;

  // Delete handler - uses ReactFlow API directly
  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    deleteElements({ edges: [{ id }] });
  };

  // Show delete button when selected OR hovered
  const showDelete = (selected || isHovered) && data?.showDeleteButton !== false;

  return (
    <g
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Main edge path */}
      <path
        id={id}
        d={path}
        markerEnd={markerEnd}
        style={style}
        className={edgeClass}
        fill="none"
      />
      
      {/* Interaction area - wider for easier clicking/hovering */}
      <path
        d={path}
        fill="none"
        strokeWidth={20}
        stroke="transparent"
        className={styles.interactionPath}
        style={{ cursor: 'pointer' }}
      />

      {/* Delete button - appears on hover or selection */}
      {showDelete && (
        <foreignObject
          x={labelX - 12}
          y={labelY - 12}
          width={24}
          height={24}
          className={styles.labelForeignObject}
          style={{ overflow: 'visible' }}
        >
          <div className={styles.deleteButtonWrapper}>
            <button
              className={styles.deleteButton}
              onClick={handleDelete}
              onMouseDown={(e) => e.stopPropagation()}
              title="Delete connection"
              type="button"
            >
              <X size={12} strokeWidth={2.5} />
            </button>
          </div>
        </foreignObject>
      )}

      {/* Item count badge - only when has items and running/success */}
      {data?.itemCount !== undefined && data.itemCount > 0 && (
        <foreignObject
          x={labelX - 14}
          y={labelY - 10}
          width={28}
          height={20}
          className={styles.labelForeignObject}
        >
          <div className={`${styles.itemBadge} ${data.isSuccess ? styles.successBadge : ''}`}>
            {data.itemCount}
          </div>
        </foreignObject>
      )}

      {/* Running indicator dots */}
      {data?.isRunning && (
        <circle
          cx={labelX}
          cy={labelY}
          r={4}
          className={styles.runningDot}
        />
      )}
    </g>
  );
}

// Custom comparison for performance
function areEdgePropsEqual(prev: CustomEdgeProps, next: CustomEdgeProps): boolean {
  const positionThreshold = 0.5;
  
  const positionChanged = 
    Math.abs(prev.sourceX - next.sourceX) > positionThreshold ||
    Math.abs(prev.sourceY - next.sourceY) > positionThreshold ||
    Math.abs(prev.targetX - next.targetX) > positionThreshold ||
    Math.abs(prev.targetY - next.targetY) > positionThreshold;

  if (positionChanged) return false;
  if (prev.selected !== next.selected) return false;
  if (prev.data?.hasError !== next.data?.hasError) return false;
  if (prev.data?.isRunning !== next.data?.isRunning) return false;
  if (prev.data?.isSuccess !== next.data?.isSuccess) return false;
  if (prev.data?.itemCount !== next.data?.itemCount) return false;
  if (prev.data?.showDeleteButton !== next.data?.showDeleteButton) return false;

  return true;
}

const CustomEdge = memo(CustomEdgeBase, areEdgePropsEqual);

export default CustomEdge;

export const customEdgeTypes = {
  custom: CustomEdge,
  bezier: CustomEdge,
  workflow: CustomEdge,
};
