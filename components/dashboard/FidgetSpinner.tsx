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

  // --- 🔑 CLAVES PARA UN LOOP LIMPIO: Ajuste de Keyframes ---
  // Los dash arrays deben empezar y terminar igual para que la transición de vuelta sea invisible.
  // El último keyframe es el mismo que el primero.
  const dashArrayKeyframes = [
    `${circumference * 0.2} ${circumference * 0.8}`, // 0%
    `${circumference * 0.7} ${circumference * 0.3}`, // 20%
    `${circumference * 0.4} ${circumference * 0.6}`, // 40%
    `${circumference * 0.95} ${circumference * 0.05}`, // 60%
    `${circumference * 0.15} ${circumference * 0.85}`, // 80%
    `${circumference * 0.2} ${circumference * 0.8}` // 100% (Igual que el 0%)
  ];

  // Para el offset, se requiere un ciclo que no solo vuelva al estado inicial, sino que continúe.
  // El valor final debe ser un desplazamiento total (ej. una vuelta completa o más)
  // en relación al desplazamiento inicial (0), para que la transición sea lineal y continua.
  // Mantenemos tu secuencia, pero ajustamos el final.
  const dashOffsetKeyframes = [
    0,
    -circumference * 0.4,
    -circumference * 1.1,
    -circumference * 1.8,
    -circumference * 2.5,
    -circumference * 3.2,
  ];

  // El array 'times' debe tener un punto menos que los keyframes para el ciclo,
  // O tener el mismo número pero asegurando que el último valor sea 1 para cerrar el ciclo.
  // Ajustamos los keyframes para que sean 6 y los times también (de 0 a 1).
  const timesArray = [0, 0.2, 0.4, 0.6, 0.8, 1]; // 6 valores para 6 keyframes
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
          rotate: [0, 360],
        }}
        transition={{
          repeat: Infinity,
          ease: 'linear', // Esencial para una rotación sin saltos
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
            strokeDasharray: dashArrayKeyframes[0], // Usamos el primer keyframe
            strokeDashoffset: 0,
          }}
          animate={{
            strokeDasharray: dashArrayKeyframes,
            strokeDashoffset: dashOffsetKeyframes,
          }}
          transition={{
            repeat: Infinity,
            times: timesArray, // Array ajustado (6 elementos)
            ease: easeFunction,
            duration: duration,
            // ⚠️ CLAVE: Para asegurar la continuidad en loops complejos.
            repeatType: "reverse", // o "loop" si quieres una repetición directa
          }}
        />
      </motion.svg>
    </motion.div>
  );
};

export default FidgetSpinner;