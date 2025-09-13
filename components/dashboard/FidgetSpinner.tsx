'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface SingleRingSpinnerProps {
  size?: number;
  color?: string;
  duration?: number;
  profileImageUrl?: string;
}

const SingleRingSpinner: React.FC<SingleRingSpinnerProps> = ({
  size = 60,
  color = '#42A5F5',
  duration = 4,
  profileImageUrl = 'https://res.cloudinary.com/dk0n5y71n/image/upload/v1716943144/fghhgh_d9g7m8.jpg',
}) => {
  const profileImageSize = size * 0.5;
  const strokeWidth = size * 0.08;
  const radius = size / 2 - strokeWidth / 2;
  const circumference = 2 * Math.PI * radius;

  // Añadimos el keyframe inicial al final para un bucle perfecto
  const dashArrayKeyframes = [
    `${circumference * 0.2} ${circumference * 0.8}`,
    `${circumference * 0.7} ${circumference * 0.3}`,
    `${circumference * 0.4} ${circumference * 0.6}`,
    `${circumference * 0.95} ${circumference * 0.05}`,
    `${circumference * 0.15} ${circumference * 0.85}`,
    `${circumference * 0.8} ${circumference * 0.2}`,
    // ¡Clave para la fluidez! Repetimos el primer valor al final
    `${circumference * 0.2} ${circumference * 0.8}`
  ];

  // Añadimos el keyframe inicial al final para un bucle perfecto
  const dashOffsetKeyframes = [
    0,
    -circumference * 0.4,
    -circumference * 1.1,
    -circumference * 1.8,
    -circumference * 2.5,
    -circumference * 3.2,
    // ¡Clave para la fluidez! Añadimos un valor final que asegura la continuidad
    // El último valor debe ser coherente con la rotación para un bucle sin saltos.
    // Aquí usamos un valor que representa una vuelta completa del spinner.
    -circumference * 3.6
  ];

  // Keyframes de rotación: de 0 a una vuelta completa (360 grados) para un bucle perfecto
  const rotateKeyframes = [0, 360];

  // Tiempos ajustados para el nuevo número de keyframes
  const timesArray = [0, 0.2, 0.4, 0.6, 0.8, 1, 1];

  // Easing constante para una animación ultra fluida y sin saltos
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

      {/* La imagen de perfil */}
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