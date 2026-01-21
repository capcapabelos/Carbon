// components/dashboard/canvas/edges/CustomConnectionLine.tsx
// OPTIMIZED connection line - minimal rendering

import React from 'react';
import { getBezierPath, Position, type ConnectionLineComponentProps } from 'reactflow';

const CustomConnectionLine: React.FC<ConnectionLineComponentProps> = ({
  fromX,
  fromY,
  fromPosition,
  toX,
  toY,
  toPosition,
}) => {
  // Direct calculation, no useMemo needed
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition || Position.Right,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition || Position.Left,
    curvature: 0.25,
  });

  return (
    <g>
      <path
        d={path}
        fill="none"
        stroke="#6366f1"
        strokeWidth={2}
        strokeDasharray="6 3"
      />
      <circle
        cx={toX}
        cy={toY}
        r={6}
        fill="#6366f1"
      />
    </g>
  );
};

export default CustomConnectionLine;

export const defaultConnectionLineStyle = {
  stroke: '#6366f1',
  strokeWidth: 2,
};