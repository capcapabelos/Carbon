'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useMemo } from 'react';
import ImageNext from 'next/image';
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import { XCircle, CheckCircle2, ThumbsUp, ThumbsDown, Eye } from 'lucide-react';

interface ProactiveCardProps {
  onClose: () => void;
  onSkip: () => Promise<void>;
  question: string; // El insight proactivo de Thalía
  questionsLeft: number;
}

const randomThaliaPhrase = () => {
  const phrases = [
    'Thalía ha proyectado un escenario...',
    'Thalía ve una conexión invisible...',
    'Thalía sugiere esta evolución...',
    'Thalía ha descifrado una tendencia...',
  ];
  return phrases[Math.floor(Math.random() * phrases.length)];
};

export default function ProactiveCardThalia({ onClose, onSkip, question, questionsLeft }: ProactiveCardProps) {
  const { user } = useUser();
  const { darkMode } = useDarkMode();
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const thaliaPhrase = useMemo(randomThaliaPhrase, []);

  // Paleta de Thalía: Morados y Púrpuras
  const startGradientColor = '#B298D7'; 
  const midGradientColor = '#D4C4F0'; 
  const endCardColor = darkMode ? '#1A1A1A' : '#ffffff'; 

  const textColor = darkMode ? '#ffffff' : '#222222';
  const accentColor = '#5C2D91'; // El púrpura característico

  const handleFeedback = async (rating: number) => {
    if (!user || !user.id) return;

    setIsLoading(true);
    try {
      await fetch('/api/daily-question/proactive-ideas/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, idea: question, rating }),
      });

      setIsLoading(false);
      setIsSuccess(true);

      setTimeout(() => {
        onSkip(); 
      }, 1000);
    } catch (error) {
      console.error('Error enviando feedback de Thalía:', error);
      setIsLoading(false);
      onSkip();
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={{ duration: 0.3 }}
      className={styles.modalContent}
      style={{
        background: darkMode ? endCardColor : 'transparent', 
        color: textColor,
        padding: '2rem',
        paddingTop: '5rem', 
        borderRadius: '1.2rem',
        boxShadow: darkMode ? '0 15px 40px rgba(0,0,0,0.6)' : '0 15px 40px rgba(92,45,145,0.15)',
        width: '95%',
        maxWidth: '550px',
        maxHeight: '90vh',
        textAlign: 'center',
        border: darkMode ? '1px solid rgba(178,152,215,0.3)' : '1px solid rgba(92,45,145,0.2)',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.5rem',
        position: 'relative',
        overflow: 'hidden' 
      }}
    >
      {!darkMode && (
        <motion.div
          initial={{ opacity: 0, y: '-100%' }} 
          animate={{ opacity: 1, y: '0%' }} 
          transition={{ duration: 0.8, ease: "easeOut" }} 
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            background: `linear-gradient(to bottom, ${startGradientColor} 0%, ${midGradientColor} 12%, ${endCardColor} 35%)`,
            zIndex: -1, 
            borderRadius: '1.2rem',
          }}
        />
      )}
      
      {/* Cabecera */}
      <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', right: '1.2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10 }}>
        <button
          onClick={onClose}
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: textColor, padding: '0.5rem' }}
        >
          <XCircle size={24} opacity={0.6} />
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', opacity: 0.8 }}>
            <Eye size={16} color={accentColor} />
            <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>{questionsLeft} visiones de Thalía</span>
        </div>
      </div>

      {/* Identidad Thalía */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
        <div style={{ width: '3.2rem', height: '3.2rem', borderRadius: '50%', overflow: 'hidden', border: `2px solid ${accentColor}` }}>
          <ImageNext src="/avatars/moradocortado.png" alt="Thalía Icon" width={52} height={52} style={{ display: 'block', objectFit: 'contain' }} />
        </div>
        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: accentColor, letterSpacing: '0.02em' }}>
          {thaliaPhrase}
        </div>
      </div>
      
      {/* Contenido del Insight */}
      <div style={{ 
        flexGrow: 1, 
        overflowY: 'auto', 
        padding: '1rem',
        maxHeight: '260px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center'
      }} className="custom-scrollbar">
        <p style={{ 
            fontStyle: 'italic', 
            fontSize: '1.15rem', 
            lineHeight: '1.6',
            fontWeight: 500,
            margin: 0,
            color: darkMode ? '#eee' : '#111'
        }}>
          "{question}"
        </p>
      </div>

      {/* Footer de Feedback */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem', flexShrink: 0 }}>
        
        <AnimatePresence mode="wait">
          {isLoading ? (
            <div style={{ height: '50px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FidgetSpinner size={24} color={accentColor} />
            </div>
          ) : isSuccess ? (
            <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} style={{ height: '50px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircle2 size={32} color="#4CAF50" />
            </motion.div>
          ) : (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '2rem' }}>
                    <motion.button 
                        whileHover={{ scale: 1.2, y: -2 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleFeedback(0)}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}
                    >
                        <ThumbsDown size={26} color="#EF4444" />
                        <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#EF4444' }}></span>
                    </motion.button>

                    <motion.button 
                        whileHover={{ scale: 1.2, y: -2 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleFeedback(1)}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}
                    >
                        <ThumbsUp size={26} color={accentColor} />
                        <span style={{ fontSize: '0.7rem', fontWeight: 700, color: accentColor }}></span>
                    </motion.button>
                </div>

                <motion.button
                  onClick={() => handleFeedback(1)}
                  whileHover={{ scale: 1.02, boxShadow: '0 8px 20px rgba(92,45,145,0.3)' }}
                  whileTap={{ scale: 0.98 }}
                  style={{
                    padding: '0.9rem 1.5rem',
                    background: accentColor,
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '0.8rem',
                    cursor: 'pointer',
                    fontSize: '1rem',
                    fontWeight: 700,
                    width: '100%',
                    transition: 'all 0.2s ease'
                  }}
                >
                  ¡Brillante visión, Thalía!
                </motion.button>
            </div>
          )}
        </AnimatePresence>
        
        <button
          onClick={() => onSkip()}
          style={{
            background: 'transparent',
            color: textColor,
            border: 'none',
            fontSize: '0.85rem',
            opacity: 0.5,
            cursor: 'pointer',
            textDecoration: 'underline'
          }}
        >
          Ver en otro momento
        </button>
      </div>
    </motion.div>
  );
}