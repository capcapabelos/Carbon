'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useMemo } from 'react';
import ImageNext from 'next/image';
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import { XCircle, CheckCircle2, ThumbsUp, ThumbsDown, Lightbulb } from 'lucide-react';

interface ProactiveCardProps {
  onClose: () => void;
  onSkip: () => Promise<void>;
  question: string; // Aquí llega la idea proactiva
  questionsLeft: number;
}

const randomCiroPhrase = () => {
  const phrases = [
    'Ciro tiene una idea...',
    'Ciro ha detectado algo...',
    'Ciro sugiere lo siguiente...',
    'A Ciro se le ha ocurrido...',
  ];
  return phrases[Math.floor(Math.random() * phrases.length)];
};

export default function ProactiveCard1({ onClose, onSkip, question, questionsLeft }: ProactiveCardProps) {
  const { user } = useUser();
  const { darkMode } = useDarkMode();
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState(false);

  const ciroPhrase = useMemo(randomCiroPhrase, []);

  // Colores temáticos de Ciro pero con toque Ámbar para ideas
  const startGradientColor = '#FFE082'; // Ámbar claro para ideas
  const midGradientColor = '#FFD54F';
  const endCardColor = darkMode ? '#1A1A1A' : '#ffffff';

  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = '#FFB300'; // Botón de acción proactiva

  const handleFeedbackAndClose = async (rating: number) => {
    if (!user || !user.id) return;
    
    setIsLoading(true);
    try {
      // 1. Enviamos el feedback al endpoint que creamos antes
      await fetch('/api/daily-question/proactive-ideas/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, idea: question, rating }),
      });

      setIsLoading(false);
      setIsSuccess(true);
      setFeedbackSent(true);

      // 2. Después de un segundo, cerramos/saltamos a la siguiente
      setTimeout(() => {
        onSkip();
      }, 1000);
    } catch (error) {
      console.error('Error enviando feedback:', error);
      setIsLoading(false);
      onSkip(); // Cerramos igual para no bloquear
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
        borderRadius: '1rem',
        boxShadow: '0 10px 40px rgba(255,179,0,0.2)',
        width: '95%',
        maxWidth: '500px', // Un poco más estrecha para ideas
        maxHeight: '90vh',
        textAlign: 'center',
        border: darkMode ? '1px solid rgba(255,255,0,0.2)' : '1px solid rgba(255,179,0,0.3)',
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
            background: `linear-gradient(to bottom, ${startGradientColor} 0%, ${midGradientColor} 10%, ${endCardColor} 30%)`,
            zIndex: -1,
            borderRadius: '1rem',
          }}
        />
      )}
      
      {/* Cabecera superior fija */}
      <div style={{ position: 'absolute', top: '1rem', left: '1rem', right: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10 }}>
        <button
          onClick={onClose}
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: textColor, padding: '0.5rem' }}
        >
          <XCircle size={24} />
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <Lightbulb size={16} color="#FFB300" />
            <span style={{ color: textColor, opacity: 0.7, fontSize: '0.9rem', fontWeight: 600 }}>{questionsLeft} ideas</span>
        </div>
      </div>

      {/* Avatar de Ciro */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
        <div style={{ width: '3rem', height: '3rem', position: 'relative' }}>
          <ImageNext src="/avatars/azulcortado.png" alt="Ciro Icon" width={48} height={48} style={{ display: 'block', objectFit: 'contain' }} />
        </div>
        <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#FFB300' }}>
          {ciroPhrase}
        </div>
      </div>
      
      {/* TEXTO DE LA IDEA (SCROLLABLE) */}
      <div style={{ 
        flexGrow: 1, 
        overflowY: 'auto', 
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        maxHeight: '250px' 
      }} className="custom-scrollbar">
        <p style={{ 
            fontStyle: 'italic', 
            fontSize: '1.2rem', 
            lineHeight: '1.6',
            textAlign: 'center',
            margin: 0,
            fontWeight: 500
        }}>
          "{question}"
        </p>
      </div>

      {/* FOOTER DE ACCIÓN Y FEEDBACK */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem', alignItems: 'center' }}>
        
        <AnimatePresence mode="wait">
          {isLoading ? (
            <FidgetSpinner key="loader" size={24} color={saveButtonColor} />
          ) : isSuccess ? (
            <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} key="success">
                <CheckCircle2 size={32} color="#4CAF50" />
            </motion.div>
          ) : (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <p style={{ fontSize: '0.8rem', opacity: 0.6, marginBottom: '-0.5rem' }}>¿Qué te parece esta idea?</p>
                <div style={{ display: 'flex', gap: '1.5rem', justifyContent: 'center' }}>
                    <motion.button 
                        whileHover={{ scale: 1.2 }} 
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleFeedbackAndClose(0)}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#EF4444' }}
                    >
                        <ThumbsDown size={28} />
                    </motion.button>

                    <motion.button 
                        whileHover={{ scale: 1.2 }} 
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleFeedbackAndClose(1)}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#4CAF50' }}
                    >
                        <ThumbsUp size={28} />
                    </motion.button>
                </div>

                <motion.button
                    onClick={() => handleFeedbackAndClose(1)} // Por defecto 1 si le da a "Entendido"
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    style={{
                        padding: '0.8rem 2rem',
                        background: saveButtonColor,
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '0.8rem',
                        cursor: 'pointer',
                        fontSize: '1rem',
                        fontWeight: 700,
                        width: '100%',
                        boxShadow: '0 4px 15px rgba(255,179,0,0.3)'
                    }}
                >
                  ¡Entendido!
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
          Descartar sugerencia
        </button>
      </div>
    </motion.div>
  );
}