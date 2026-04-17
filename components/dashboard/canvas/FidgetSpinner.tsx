// components/dashboard/canvas/FidgetSpinner.tsx
// Spinner elegante estilo Material Design / Apple

'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface FidgetSpinnerProps {
  size?: number;
  color?: string;
}

const FidgetSpinner: React.FC<FidgetSpinnerProps> = ({
  size = 50,
  color = '#42A5F5',
}) => {
  // --- CONSTANTES FÍSICAS ---
  const strokeWidth = size * 0.1;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  
  // --- DURACIÓN ESTÁNDAR ---
  const SPEED = 1.5; 

  // --- MATEMÁTICAS DEL LOOP ---
  const dashArrayKeyframes = [
    `1 ${circumference - 1}`,
    `${circumference * 0.75} ${circumference * 0.25}`,
    `1 ${circumference - 1}`,
  ];

  const dashOffsetKeyframes = [
    0,                        
    -circumference * 0.5,
    -circumference
  ];

  return (
    <motion.div
      style={{
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}
    >
      {/* Rotación Estructural */}
      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ originX: '50%', originY: '50%' }}
        animate={{ rotate: 360 }}
        transition={{
          duration: SPEED * 1.5,
          repeat: Infinity,
          ease: "linear",
        }}
      >
        {/* La Línea Viva */}
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          
          animate={{
            strokeDasharray: dashArrayKeyframes,
            strokeDashoffset: dashOffsetKeyframes,
          }}
          transition={{
            duration: SPEED,
            repeat: Infinity,
            ease: "easeInOut",
            times: [0, 0.5, 1],
            repeatType: "loop",
          }}
        />
      </motion.svg>
    </motion.div>
  );
};

export default FidgetSpinner;
