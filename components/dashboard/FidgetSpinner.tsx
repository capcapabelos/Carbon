'use client';

import React from 'react';
import { motion, useCycle } from 'framer-motion';

interface SingleRingSpinnerProps {
  size?: number;
  color?: string;
  duration?: number;
}

const SingleRingSpinner: React.FC<SingleRingSpinnerProps> = ({ 
  size = 50, 
  color = '#42A5F5', // Azul vibrante por defecto
  duration = 2 
}) => {
  const [isAnimating, cycleAnimation] = useCycle(0, 1);

  const spinnerVariants = {
    // La animación principal rota el contenedor
    rotate: {
      rotate: 360,
      transition: {
        repeat: Infinity,
        ease: 'linear',
        duration: duration,
      },
    },
    // La animación del anillo añade un efecto de "pulso" y escala
    pulse: (index: number) => ({
      scale: [1, 1.1, 1], // Escala para crear el efecto de pulso
      opacity: [1, 0.8, 1], // Opacidad para el efecto de pulso
      transition: {
        repeat: Infinity,
        ease: 'easeInOut',
        duration: duration / 1.5,
        delay: index * (duration / 4),
      },
    }),
  };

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
      variants={spinnerVariants}
      animate="rotate"
    >
      <motion.div
        style={{
          width: size,
          height: size,
          border: `${size * 0.08}px solid transparent`,
          borderTopColor: color,
          borderRightColor: color,
          borderRadius: '50%',
          position: 'absolute',
          boxShadow: `0 0 ${size * 0.05}px ${color}`,
        }}
        variants={spinnerVariants.pulse(isAnimating)}
      />
    </motion.div>
  );
};

export default SingleRingSpinner;