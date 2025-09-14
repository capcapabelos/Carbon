'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface FidgetSpinnerProps {
  size?: number;
  color?: string;
  duration?: number;
}

const FidgetSpinner: React.FC<FidgetSpinnerProps> = ({
  size = 60,
  color = '#42A5F5',
  duration = 3,
}) => {
  const strokeWidth = size * 0.08;
  const radius = size / 2 - strokeWidth / 2;
  const circumference = 2 * Math.PI * radius;

  const dashArrayKeyframes = [
    `${circumference * 0.2} ${circumference * 0.8}`,
    `${circumference * 0.7} ${circumference * 0.3}`,
    `${circumference * 0.4} ${circumference * 0.6}`,
    `${circumference * 0.95} ${circumference * 0.05}`,
    `${circumference * 0.15} ${circumference * 0.85}`,
    `${circumference * 0.8} ${circumference * 0.2}`,
    `${circumference * 0.2} ${circumference * 0.8}`
  ];

  const dashOffsetKeyframes = [
    0,
    -circumference * 0.4,
    -circumference * 1.1,
    -circumference * 1.8,
    -circumference * 2.5,
    -circumference * 3.2,
    -circumference * 3.6
  ];

  const rotateKeyframes = [0, 360];
  const timesArray = [0, 0.2, 0.4, 0.6, 0.8, 1, 1];
  const easeFunction = 'easeInOut';

  return (
    <motion.div
      style={{
        width: size,
        height: size,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{
          position: 'absolute',
          transformOrigin: 'center',
        }}
        animate={{
          rotate: rotateKeyframes,
        }}
        transition={{
          repeat: Infinity,
          ease: 'linear',
          duration: duration,
        }}
      >
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          initial={{
            strokeDasharray: `${circumference * 0.2} ${circumference * 0.8}`,
            strokeDashoffset: 0,
          }}
          animate={{
            strokeDasharray: dashArrayKeyframes,
            strokeDashoffset: dashOffsetKeyframes,
          }}
          transition={{
            repeat: Infinity,
            times: timesArray,
            ease: easeFunction,
            duration: duration,
          }}
        />
      </motion.svg>
      {/* ✅ La imagen rota ha sido eliminada por completo de este componente. */}
    </motion.div>
  );
};

export default FidgetSpinner;