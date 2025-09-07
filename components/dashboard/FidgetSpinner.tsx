'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface FidgetSpinnerProps {
    size?: number;
    color?: string;
    duration?: number;
}

const FidgetSpinner: React.FC<FidgetSpinnerProps> = ({ size = 30, color = '#C5B358', duration = 1.2 }) => {
    
    // Define the linear easing array to resolve the type error.
    const linear = [0, 0, 1, 1];

    const spinnerVariants = {
        animate: {
            rotate: 360,
            transition: {
                loop: Infinity,
                ease: linear,
                duration: duration,
            },
        },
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
            animate="animate"
        >
            <div style={{
                width: size * 0.7,
                height: size * 0.7,
                border: `${size * 0.08}px solid transparent`,
                borderTopColor: color,
                borderRightColor: color,
                borderRadius: '50%',
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                boxShadow: `0 0 ${size * 0.05}px ${color}`,
            }} />
            <div style={{
                width: size * 0.5,
                height: size * 0.5,
                border: `${size * 0.08}px solid transparent`,
                borderBottomColor: color,
                borderLeftColor: color,
                borderRadius: '50%',
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                boxShadow: `0 0 ${size * 0.05}px ${color}`,
            }} />
        </motion.div>
    );
};

export default FidgetSpinner;