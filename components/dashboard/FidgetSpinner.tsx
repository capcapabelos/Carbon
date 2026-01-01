'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface FidgetSpinnerProps {
  size?: number;
  color?: string;
}

const FidgetSpinner: React.FC<FidgetSpinnerProps> = ({
  size = 50, // Estándar habitual en interfaces (40px-60px)
  color = '#42A5F5', // Tu azul preferido
}) => {
  // --- CONSTANTES FÍSICAS ---
  const strokeWidth = size * 0.1; // 10% del tamaño para buena visibilidad
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  
  // --- DURACIÓN ESTÁNDAR DE GOOGLE / MATERIAL DESIGN ---
  // 1.5s es el "sweet spot" de la industria. 
  // Menos de 1s causa ansiedad; más de 2s parece que la app es lenta.
  const SPEED = 1.5; 

  // --- MATEMÁTICAS DEL LOOP (Material Design Indeterminate) ---
  // 1. La línea respira: de muy corta a muy larga y vuelta a corta.
  const dashArrayKeyframes = [
    `1 ${circumference - 1}`,           // 0%: Un punto
    `${circumference * 0.75} ${circumference * 0.25}`, // 50%: 75% del círculo
    `1 ${circumference - 1}`,           // 100%: Un punto de nuevo
  ];

  // 2. El desplazamiento: SIMULA la rotación interna.
  // El truco de Google es que la línea viaja más rápido de lo que se encoge.
  const dashOffsetKeyframes = [
    0,                        
    -circumference * 0.5,     // A mitad de camino se ha movido medio círculo
    -circumference            // Al final ha dado una vuelta completa "interna"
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
      {/* CAPA 1: Rotación Estructural (La base que siempre gira) */}
      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ originX: '50%', originY: '50%' }}
        animate={{ rotate: 360 }}
        transition={{
          duration: SPEED * 1.5, // 2.25s: Desincronizado con la respiración para que no sea repetitivo
          repeat: Infinity,
          ease: "linear",
        }}
      >
        {/* CAPA 2: La Línea Viva (Expansion/Contracción) */}
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round" // El toque Apple
          
          animate={{
            strokeDasharray: dashArrayKeyframes,
            strokeDashoffset: dashOffsetKeyframes,
          }}
          transition={{
            duration: SPEED, // 1.5s clavados
            repeat: Infinity,
            ease: "easeInOut", // Aceleración suave al estilo iOS/Material
            times: [0, 0.5, 1],
            repeatType: "loop", // Siempre hacia adelante
          }}
        />
      </motion.svg>
    </motion.div>
  );
};

export default FidgetSpinner;