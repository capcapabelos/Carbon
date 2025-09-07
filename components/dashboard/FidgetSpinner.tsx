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
  duration = 2,
  profileImageUrl = 'https://res.cloudinary.com/dk0n5y71n/image/upload/v1716943144/fghhgh_d9g7m8.jpg',
}) => {
  const profileImageSize = size * 0.5;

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
      {/* El anillo que gira */}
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
        animate={{
          rotate: 360,
          transition: {
            repeat: Infinity,
            ease: 'easeInOut',
            duration: duration,
          },
        }}
      />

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