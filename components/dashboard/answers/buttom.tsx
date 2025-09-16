'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect, useCallback } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';
import Card1 from './Card1';
import Card2 from './Card2';
import Card3 from './Card3';
import Card4 from './Card4';
import Card5 from './Card5';
import Card6 from './Card6';

const cards = [Card1, Card2, Card3, Card4, Card5, Card6];
const API_URL = '/api/daily-question';

export default function FloatingButtom() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const [questionsLeft, setQuestionsLeft] = useState(0);
  const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
  const [isCardVisible, setIsCardVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentCardComponent, setCurrentCardComponent] = useState<any>(null);

  const primaryPurple = '#5C2D91';
  const textColorLight = '#ffffff';

  const fetchQuestion = useCallback(async () => {
    if (!isLoaded || !user) {
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch(`${API_URL}?userId=${user.id}`);
      if (!response.ok) throw new Error('Error al cargar la pregunta.');
      const data = await response.json();

      if (data.question) {
        setCurrentQuestion(data.question);
        setQuestionsLeft(data.questionsLeft);
        const newCardIndex = Math.floor(Math.random() * cards.length);
        setCurrentCardComponent(() => cards[newCardIndex]);
      } else {
        setCurrentQuestion(null);
        setQuestionsLeft(0);
      }
    } catch (error) {
      console.error('Failed to fetch daily question:', error);
    } finally {
      setIsLoading(false);
    }
  }, [isLoaded, user]);

  useEffect(() => {
    if (isLoaded && user) {
      fetchQuestion();
    }
  }, [isLoaded, user, fetchQuestion]);

  const handleHideCard = () => {
    setIsCardVisible(false);
  };

  const handleNextQuestion = async () => {
    // Aquí, en un escenario real, enviarías la respuesta del usuario al backend antes de buscar la siguiente pregunta.
    // fetch('/api/process-answer', { method: 'POST', body: JSON.stringify({ userId: user.id, answer: '...' }) });
    setIsCardVisible(false);
    await fetchQuestion();
  };

  const handleButtonClick = () => {
    if (isCardVisible) {
      handleHideCard();
    } else {
      if (questionsLeft === 0 && !currentQuestion) {
        alert('¡Has completado todas las preguntas de hoy! Vuelve mañana para más.');
        return;
      }
      setIsCardVisible(true);
    }
  };

  const CardComponent = currentCardComponent || (() => null);
  const allQuestionsAnswered = questionsLeft === 0 && !currentQuestion;

  return (
    <>
      <motion.button
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.5 }}
        style={{
          position: 'fixed',
          bottom: '2rem',
          right: '2rem',
          background: primaryPurple,
          color: textColorLight,
          padding: '1.2rem',
          borderRadius: '50%',
          border: 'none',
          fontSize: '1.5rem',
          fontWeight: 600,
          cursor: isLoading || allQuestionsAnswered ? 'not-allowed' : 'pointer',
          boxShadow: '0 8px 25px rgba(0,0,0,0.4)',
          transition: 'transform 0.2s ease, box-shadow 0.2s ease',
          zIndex: 100,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '60px',
          height: '60px',
        }}
        onClick={handleButtonClick}
        disabled={isLoading || allQuestionsAnswered}
      >
        <AnimatePresence mode="wait">
          <motion.span
            key={isCardVisible ? "close" : "open"}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{ position: 'absolute', display: 'flex' }}
          >
            {isCardVisible ? '×' : '+'}
          </motion.span>
        </AnimatePresence>

        {questionsLeft > 0 && !isCardVisible && (
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20, delay: 1 }}
            style={{
              position: 'absolute',
              top: '-8px',
              left: '-8px',
              background: '#FF5722',
              color: '#ffffff',
              borderRadius: '50%',
              width: '24px',
              height: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '0.8rem',
              fontWeight: 700,
              boxShadow: '0 2px 10px rgba(0,0,0,0.2)',
            }}
          >
            {questionsLeft}
          </motion.div>
        )}
      </motion.button>

      {allQuestionsAnswered && (
        <motion.button
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ duration: 0.3 }}
          style={{
            position: 'fixed',
            bottom: '2rem',
            right: '90px',
            background: '#4CAF50',
            color: '#ffffff',
            padding: '1rem 1.5rem',
            borderRadius: '1rem',
            border: 'none',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
            zIndex: 100,
          }}
          onClick={fetchQuestion}
          disabled={isLoading}
        >
          {isLoading ? 'Generando...' : 'Restablecer preguntas'}
        </motion.button>
      )}

      {isCardVisible && (
        <div className={styles.modalOverlay}>
          <AnimatePresence mode="wait">
            {currentQuestion && (
              <motion.div
                key={currentQuestion}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.3 }}
              >
                <CardComponent onClose={handleHideCard} onSkip={handleNextQuestion} question={currentQuestion} questionsLeft={questionsLeft} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}