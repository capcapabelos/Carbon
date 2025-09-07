'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface SingleRingSpinnerProps {
  size?: number;
  color?: string;
  duration?: number;
  profileImageUrl?: string;
}

const SingleRingSpinner: React.FC<SingleRingRingSpinnerProps> = ({
  size = 60,
  color = '#42A5F5',
  duration = 4,
  profileImageUrl = 'https://res.cloudinary.com/dk0n5y71n/image/upload/v1716943144/fghhgh_d9g7m8.jpg',
}) => {
  const profileImageSize = size * 0.5;
  const strokeWidth = size * 0.08;
  const radius = size / 2 - strokeWidth / 2;
  const circumference = 2 * Math.PI * radius;

  // Keyframes para la longitud de la banda (strokeDasharray)
  const dashArrayKeyframes = [
    `${circumference * 0.2} ${circumference * 0.8}`,
    `${circumference * 0.7} ${circumference * 0.3}`,
    `${circumference * 0.4} ${circumference * 0.6}`,
    `${circumference * 0.95} ${circumference * 0.05}`,
    `${circumference * 0.15} ${circumference * 0.85}`,
    `${circumference * 0.8} ${circumference * 0.2}`,
  ];

  // Keyframes para el desplazamiento de la banda (strokeDashoffset)
  // Valores crecientes y cuidadosamente espaciados para evitar cualquier "salto".
  const dashOffsetKeyframes = [
    0,
    -circumference * 0.4,
    -circumference * 1.1,
    -circumference * 1.8,
    -circumference * 2.5,
    -circumference * 3.2,
  ];

  // Keyframes para la rotación del SVG completo
  const rotateKeyframes = [0, 180, 360, 540, 720, 900, 1080];

  // Tiempos para sincronizar todas las animaciones
  const timesArray = [0, 0.2, 0.4, 0.6, 0.8, 1];

  // Funciones de easing para un efecto de péndulo ultra fluido.
  // 'easeOut' y 'easeIn' para transiciones suaves entre la desaceleración y la aceleración.
  const easeFunctions = [
    'easeOut',
    'linear',
    'easeIn',
    'easeOut',
    'linear',
    'easeIn',
  ];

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
          times: timesArray,
          ease: easeFunctions,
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
            ease: easeFunctions,
            duration: duration,
          }}
        />
      </motion.svg>

      {/* La imagen de perfil de Tariq */}
      <img
        src={profileImageUrl}
        alt="Perfil de Tariq"
        style={{
          width: profileImageSize,
          height: profileImageSize,
          borderRadius: '50%',
          objectFit: 'cover',
          position: 'absolute',
          zIndex: 1,
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
        }}
      />
    </motion.div>
  );
};

export default SingleRingSpinner;