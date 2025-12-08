'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useMemo } from 'react';
import ImageNext from 'next/image';
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import { XCircle, CheckCircle2 } from 'lucide-react';

interface CardProps {
  onClose: () => void;
  onSkip: () => void;
  question: string;
  questionsLeft: number;
}

const randomThaliaPhrase = () => {
  const phrases = [
    'Tariq is analyzing...',
    'Tariq is wondering...',
    'Tariq is questioning...',
    'Tariq is curious about...',
  ];
  return phrases[Math.floor(Math.random() * phrases.length)];
};

export default function Card5({ onClose, onSkip, question, questionsLeft }: CardProps) {
  const { user } = useUser();
  const { darkMode } = useDarkMode();
  const [answer, setAnswer] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const thaliaPhrase = useMemo(randomThaliaPhrase, []);

  // Define los colores para el gradiente interno
  const startGradientColor = '#F0E6A5'; // Un amarillo crema muy claro
  const midGradientColor = '#F5F0D5'; // Un color aún más claro para la transición
  const endCardColor = darkMode ? '#1A1A1A' : '#ffffff'; // Color del fondo del card (blanco o negro)
  
  const textColor = darkMode ? '#ffffff' : '#222222';
  const inputBackground = darkMode ? '#222222' : '#f0f0f0';
  const inputBorder = darkMode ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.1)';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';

  const handleSave = async () => {
    // ... (rest of your existing code for handleSave)
    if (!user || !user.id) {
        alert('Error: No se encontró el usuario. No se puede guardar.');
        return;
      }
      if (!answer.trim()) {
        onSkip();
        return;
      }
  
      setIsLoading(true);
      setIsSuccess(false);
  
      try {
        const payload = {
          userId: user.id,
          storeKey: 'purple',
          question: question,
          answer: answer.trim(),
        };
  
        const response = await fetch('/api/brain-processor', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
  
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
  
        setIsLoading(false);
        setIsSuccess(true);
        
        setTimeout(() => {
          onSkip();
        }, 1000);
  
      } catch (error) {
        console.error('Error al guardar la respuesta:', error);
        setIsLoading(false);
        alert('Hubo un error al guardar la respuesta. Inténtalo de nuevo.');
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
        // === SOLUCIÓN APLICADA: Si NO es modo oscuro, el fondo es transparente ===
        background: darkMode ? endCardColor : 'transparent', // Permite que el gradiente se vea
        color: textColor,
        padding: '2rem',
        paddingTop: '6rem',
        borderRadius: '1rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
        width: '90%',
        maxWidth: '600px',
        textAlign: 'center',
        border: darkMode ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.1)',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.5rem',
        position: 'relative',
        overflow: 'hidden' // Oculta cualquier desbordamiento del gradiente animado
      }}
    >
      {/* Nueva capa para el gradiente con la animación de entrada */}
      {!darkMode && (
        <motion.div
          initial={{ opacity: 0, y: '-100%' }} // Comienza invisible y por encima del card
          animate={{ opacity: 1, y: '0%' }} // Se desliza a su posición final y se hace visible
          transition={{ duration: 0.8, ease: "easeOut" }} // Animación suave y elegante
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            background: `linear-gradient(to bottom, ${startGradientColor} 0%, ${midGradientColor} 10%, ${endCardColor} 30%)`,
            zIndex: -1, // Se coloca detrás del contenido del card
            borderRadius: '1rem',
          }}
        />
      )}
      
      {/* Contenido del card */}
      <div style={{ position: 'absolute', top: '1rem', left: '1rem', right: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            color: textColor,
            padding: '0.5rem',
          }}
        >
          <XCircle size={24} />
        </button>
        <span style={{ color: textColor, opacity: 0.7, fontSize: '0.9rem' }}>{questionsLeft} left</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem' }}>
        <div style={{ width: '2rem', height: '2rem' }}>
          <ImageNext src="/avatars/amarillocortado.png" alt="Tariq Icon" width={32} height={32} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
        </div>
        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'inherit', opacity: 0.9 }}>
          {thaliaPhrase}
        </div>
      </div>
      
      <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <p style={{ fontStyle: 'italic', fontSize: '1.1rem' }}>
          {question}
        </p>
      </div>

      <textarea
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="Answer here"
        rows={6}
        disabled={isLoading || isSuccess}
        style={{
          width: '100%',
          padding: '1rem',
          borderRadius: '0.5rem',
          border: inputBorder,
          background: inputBackground,
          color: textColor,
          resize: 'vertical',
          fontSize: '1rem',
        }}
      />

      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '1rem', marginTop: '1rem', minHeight: '46px' }}>
        <AnimatePresence mode="wait" initial={false}>
          {isLoading && (
            <motion.div
              key="spinner"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: '120px',
                height: '46px',
              }}
            >
              <FidgetSpinner size={24} color={darkMode ? '#ffffff' : '#222222'} />
            </motion.div>
          )}
          {!isLoading && isSuccess && (
            <motion.div
              key="checkmark"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: '120px',
                height: '46px',
              }}
            >
              <CheckCircle2 size={24} color="#4CAF50" />
            </motion.div>
          )}
          {!isLoading && !isSuccess && (
            <motion.button
              key="button"
              onClick={handleSave}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ duration: 0.15 }}
              style={{
                padding: '0.75rem 1.5rem',
                background: saveButtonColor,
                color: '#ffffff',
                border: 'none',
                borderRadius: '0.5rem',
                cursor: 'pointer',
                transition: 'background 0.2s',
                minWidth: '120px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              Save
            </motion.button>
          )}
        </AnimatePresence>
        <button
          onClick={onSkip}
          disabled={isLoading || isSuccess}
          style={{
            padding: '0.75rem 1.5rem',
            background: 'transparent',
            color: textColor,
            border: 'none',
            borderRadius: '0.5rem',
            cursor: (isLoading || isSuccess) ? 'not-allowed' : 'pointer',
            transition: 'background 0.2s',
          }}
        >
          Skip question
        </button>
      </div>
    </motion.div>
  );
}