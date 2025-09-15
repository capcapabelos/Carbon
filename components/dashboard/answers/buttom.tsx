'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';
import Card1 from './Card1';
import Card2 from './Card2';
import Card3 from './Card3';
import Card4 from './Card4';
import Card5 from './Card5';
import Card6 from './Card6';

// Array de componentes de tarjetas para seleccionar
const cards = [Card1, Card2, Card3, Card4, Card5, Card6];
const DAILY_QUESTION_LIMIT = 4;

export default function FloatingButtom() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const [questionsQueue, setQuestionsQueue] = useState<string[]>([]);
  const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
  const [isCardVisible, setIsCardVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // ✅ Nuevo estado para mapear preguntas a componentes de tarjeta
  const [questionCardMap, setQuestionCardMap] = useState<{ [key: string]: string }>({});

  const primaryPurple = '#5C2D91';
  const textColorLight = '#ffffff';

  // Función para obtener el nombre del componente (clave para el mapa)
  const getComponentName = (Component: any) => Component.name;
  
  const loadQuestions = async () => {
    if (!isLoaded || !user) {
      return;
    }

    setIsLoading(true);
    try {
      const newQuestions = [];
      for (let i = 0; i < DAILY_QUESTION_LIMIT; i++) {
        const response = await fetch(`/api/daily-question?userId=${user.id}`);
        if (!response.ok) throw new Error('Error al cargar la pregunta.');
        const data = await response.json();
        newQuestions.push(data.question);
      }
      setQuestionsQueue(newQuestions);
      // Limpiamos el mapa de preguntas al cargar nuevas
      setQuestionCardMap({});
      localStorage.setItem('lastGeneratedDate', new Date().toISOString().slice(0, 10));
      localStorage.setItem('questionsQueue', JSON.stringify(newQuestions));
      localStorage.setItem('questionCardMap', JSON.stringify({}));
    } catch (error) {
      console.error('Failed to generate daily questions:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isLoaded && user) {
      const lastGeneratedDate = localStorage.getItem('lastGeneratedDate');
      const today = new Date().toISOString().slice(0, 10);
      const storedQuestions = JSON.parse(localStorage.getItem('questionsQueue') || '[]');
      // ✅ Carga el mapa de tarjetas del localStorage
      const storedQuestionCardMap = JSON.parse(localStorage.getItem('questionCardMap') || '{}');
      
      if (lastGeneratedDate !== today || storedQuestions.length === 0) {
        loadQuestions();
      } else {
        setQuestionsQueue(storedQuestions);
        setQuestionCardMap(storedQuestionCardMap);
      }
    }
  }, [isLoaded, user]);

  const handleClose = () => {
    setIsCardVisible(false);
  };

  const handleNextQuestion = () => {
    const [nextQuestion, ...remainingQuestions] = questionsQueue;
    setQuestionsQueue(remainingQuestions);
    localStorage.setItem('questionsQueue', JSON.stringify(remainingQuestions));
  
    if (remainingQuestions.length > 0) {
      setCurrentQuestion(remainingQuestions[0]);
    } else {
      setIsCardVisible(false);
      setCurrentQuestion(null);
    }
  };

  const handleButtonClick = () => {
    if (isCardVisible) {
      handleClose();
    } else {
      if (questionsQueue.length === 0) {
        alert('¡Has completado todas las preguntas de hoy! Vuelve mañana para más.');
        return;
      }
      
      const [firstQuestion] = questionsQueue;
      setCurrentQuestion(firstQuestion);
      
      // ✅ Lógica de asignación de tarjeta estable
      let cardName = questionCardMap[firstQuestion];
      if (!cardName) {
        const randomCard = cards[Math.floor(Math.random() * cards.length)];
        cardName = getComponentName(randomCard);
        setQuestionCardMap(prevMap => {
          const newMap = { ...prevMap, [firstQuestion]: cardName };
          localStorage.setItem('questionCardMap', JSON.stringify(newMap));
          return newMap;
        });
      }
      
      setIsCardVisible(true);
    }
  };

  // ✅ Busca el componente por su nombre en el array de cards
  const CardComponent = cards.find(c => getComponentName(c) === questionCardMap[currentQuestion || '']) || (() => null);

  const allQuestionsAnswered = questionsQueue.length === 0 && !currentQuestion && !isCardVisible;
  const questionsLeft = questionsQueue.length;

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
          cursor: isLoading || (allQuestionsAnswered && !isCardVisible) ? 'not-allowed' : 'pointer',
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
        disabled={isLoading || (allQuestionsAnswered && !isCardVisible)}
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
        
        {questionsQueue.length > 0 && !isCardVisible && (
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
          onClick={loadQuestions}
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
                <CardComponent onClose={handleClose} onSkip={handleNextQuestion} question={currentQuestion} questionsLeft={questionsLeft} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}