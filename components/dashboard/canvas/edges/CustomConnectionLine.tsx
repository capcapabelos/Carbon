// components/dashboard/canvas/edges/CustomConnectionLine.tsx
// Línea de conexión mientras se arrastra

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
      {/* Línea principal */}
      <path
        d={path}
        fill="none"
        stroke="var(--primary, #6366f1)"
        strokeWidth={2}
        strokeDasharray="6 3"
        style={{
          animation: 'flowDash 0.5s linear infinite',
        }}
      />
      {/* Punto en el cursor */}
      <circle
        cx={toX}
        cy={toY}
        r={6}
        fill="var(--primary, #6366f1)"
        style={{
          filter: 'drop-shadow(0 2px 4px rgba(99, 102, 241, 0.3))',
        }}
      />
      {/* Halo del punto */}
      <circle
        cx={toX}
        cy={toY}
        r={10}
        fill="none"
        stroke="var(--primary, #6366f1)"
        strokeWidth={1}
        opacity={0.3}
      />
      
      <style>
        {`
          @keyframes flowDash {
            from { stroke-dashoffset: 9; }
            to { stroke-dashoffset: 0; }
          }
        `}
      </style>
    </g>
  );
};

export default CustomConnectionLine;

export const defaultConnectionLineStyle = {
  stroke: 'var(--primary, #6366f1)',
  strokeWidth: 2,
};
