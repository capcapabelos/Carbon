// components/dashboard/canvas/edges/CustomEdge.tsx
// ULTRA-OPTIMIZED edge component for smooth dragging

import React, { memo } from 'react';
import { getBezierPath, type EdgeProps } from 'reactflow';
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
  onDelete?: (edgeId: string) => void;
  animated?: boolean;
}

export type CustomEdgeProps = EdgeProps<CustomEdgeData>;

// ============================================================================
// COMPONENT - Minimal, no hooks that cause re-renders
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
  // Direct calculation - no useMemo needed for simple bezier
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.25,
  });

  // Build class string directly - avoid useMemo overhead for simple string concat
  let edgeClass = styles.customEdge;
  if (selected) edgeClass += ' ' + styles.selected;
  if (data?.hasError) edgeClass += ' ' + styles.error;
  if (data?.isRunning) edgeClass += ' ' + styles.running;
  if (data?.isSuccess) edgeClass += ' ' + styles.success;

  return (
    <>
      {/* Main edge path - minimal */}
      <path
        id={id}
        d={path}
        markerEnd={markerEnd}
        style={style}
        className={edgeClass}
        fill="none"
      />
      
      {/* Interaction area - wider for easier clicking */}
      <path
        d={path}
        fill="none"
        strokeWidth={15}
        stroke="transparent"
        className={styles.interactionPath}
      />

      {/* Only render label elements when actually needed and selected */}
      {selected && data?.showDeleteButton && (
        <foreignObject
          x={labelX - 12}
          y={labelY - 12}
          width={24}
          height={24}
          className={styles.labelForeignObject}
        >
          <button
            className={styles.deleteButton}
            onClick={(e) => {
              e.stopPropagation();
              data.onDelete?.(id);
            }}
          >
            ×
          </button>
        </foreignObject>
      )}

      {/* Item count badge - only when has items */}
      {data?.itemCount !== undefined && data.itemCount > 0 && (
        <foreignObject
          x={labelX - 12}
          y={labelY - 10}
          width={24}
          height={20}
          className={styles.labelForeignObject}
        >
          <div className={`${styles.itemBadge} ${data.isSuccess ? styles.successBadge : ''}`}>
            {data.itemCount}
          </div>
        </foreignObject>
      )}
    </>
  );
}

// Custom comparison - only re-render when visual properties change
function areEdgePropsEqual(prev: CustomEdgeProps, next: CustomEdgeProps): boolean {
  // Position changes are the most frequent during drag
  // Use a threshold to avoid re-renders for tiny movements
  const positionThreshold = 0.5;
  
  const positionChanged = 
    Math.abs(prev.sourceX - next.sourceX) > positionThreshold ||
    Math.abs(prev.sourceY - next.sourceY) > positionThreshold ||
    Math.abs(prev.targetX - next.targetX) > positionThreshold ||
    Math.abs(prev.targetY - next.targetY) > positionThreshold;

  // If position changed significantly, we need to re-render
  if (positionChanged) return false;

  // Check other visual properties
  if (prev.selected !== next.selected) return false;
  if (prev.data?.hasError !== next.data?.hasError) return false;
  if (prev.data?.isRunning !== next.data?.isRunning) return false;
  if (prev.data?.isSuccess !== next.data?.isSuccess) return false;
  if (prev.data?.itemCount !== next.data?.itemCount) return false;

  return true;
}

const CustomEdge = memo(CustomEdgeBase, areEdgePropsEqual);

export default CustomEdge;

export const customEdgeTypes = {
  custom: CustomEdge,
  bezier: CustomEdge,
  workflow: CustomEdge,
};