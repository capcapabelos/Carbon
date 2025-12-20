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
    'Ciro is analyzing...',
    'Ciro is wondering...',
    'Ciro is questioning...',
    'Ciro is curious about...',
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

  const startGradientColor = '#A5C1F0';
  const midGradientColor = '#C1D8F5';
  const endCardColor = darkMode ? '#1A1A1A' : '#ffffff';

  const textColor = darkMode ? '#ffffff' : '#222222';
  const inputBackground = darkMode ? '#222222' : '#f0f0f0';
  const inputBorder = darkMode ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.1)';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';

  const handleSave = async () => {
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
            question: question, // La pregunta original que está en la DB como pending
            answer: answer.trim(),
        };

        // IMPORTANTE: Cambiamos /api/brain por el nuevo orquestador proactivo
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
            onSkip(); // Avanza a la siguiente pregunta
        }, 1000);

    } catch (error) {
        console.error('Error al procesar la respuesta con destilación:', error);
        setIsLoading(false);
        alert('Hubo un error al procesar tu respuesta. Inténtalo de nuevo.');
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
        paddingTop: '5rem', // Un poco menos para dar espacio al scroll
        borderRadius: '1rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
        width: '95%',
        maxWidth: '600px',
        maxHeight: '90vh', // Limita la altura total al 90% de la pantalla
        textAlign: 'center',
        border: darkMode ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.1)',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.2rem',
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
        <span style={{ color: textColor, opacity: 0.7, fontSize: '0.9rem', fontWeight: 600 }}>{questionsLeft} left</span>
      </div>

      {/* Avatar y Frase fija */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
        <div style={{ width: '2.5rem', height: '2.5rem' }}>
          <ImageNext src="/avatars/azulcortado.png" alt="Ciro Icon" width={40} height={40} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
        </div>
        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'inherit', opacity: 0.9 }}>
          {thaliaPhrase}
        </div>
      </div>
      
      {/* ÁREA DE SCROLL PARA LA PREGUNTA/IDEA LARGA */}
      <div style={{ 
        flexGrow: 1, 
        overflowY: 'auto', 
        padding: '0.5rem',
        margin: '0 -0.5rem', // Compensa el padding para que el scroll no coma texto
        display: 'flex',
        flexDirection: 'column',
        justifyContent: question.length > 200 ? 'flex-start' : 'center',
        maxHeight: '300px' // Altura máxima antes de activar el scroll
      }} className="custom-scrollbar">
        <p style={{ 
            fontStyle: 'italic', 
            fontSize: '1.05rem', 
            lineHeight: '1.5',
            textAlign: 'center',
            margin: 0
        }}>
          {question}
        </p>
      </div>

      <textarea
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="Escribe tu respuesta aquí..."
        rows={4}
        disabled={isLoading || isSuccess}
        style={{
          width: '100%',
          padding: '1rem',
          borderRadius: '0.5rem',
          border: inputBorder,
          background: inputBackground,
          color: textColor,
          resize: 'none', // Fijo para no romper el layout
          fontSize: '1rem',
          flexShrink: 0
        }}
      />

      {/* Footer de botones fijo */}
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '0.8rem', flexShrink: 0 }}>
        <AnimatePresence mode="wait" initial={false}>
          {isLoading && (
            <motion.div
              key="spinner"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '46px' }}
            >
              <FidgetSpinner size={24} color={darkMode ? '#ffffff' : '#222222'} />
            </motion.div>
          )}
          {!isLoading && isSuccess && (
            <motion.div
              key="checkmark"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '46px' }}
            >
              <CheckCircle2 size={28} color="#4CAF50" />
            </motion.div>
          )}
          {!isLoading && !isSuccess && (
            <motion.button
              key="button"
              onClick={handleSave}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              style={{
                padding: '0.8rem 1.5rem',
                background: saveButtonColor,
                color: '#ffffff',
                border: 'none',
                borderRadius: '0.6rem',
                cursor: 'pointer',
                fontSize: '1rem',
                fontWeight: 600,
                minWidth: '140px',
                height: '46px'
              }}
            >
              Guardar respuesta
            </motion.button>
          )}
        </AnimatePresence>
        
        <button
          onClick={onSkip}
          disabled={isLoading || isSuccess}
          style={{
            padding: '0.5rem',
            background: 'transparent',
            color: textColor,
            border: 'none',
            fontSize: '0.9rem',
            opacity: 0.7,
            cursor: (isLoading || isSuccess) ? 'not-allowed' : 'pointer',
            textDecoration: 'underline'
          }}
        >
          Saltar sugerencia
        </button>
      </div>
    </motion.div>
  );
}