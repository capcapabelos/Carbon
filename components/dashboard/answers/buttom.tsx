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
  const [questionsQueue, setQuestionsQueue] = useState([]);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [isCardVisible, setIsCardVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // ✅ Estado para almacenar el componente de la tarjeta seleccionado
  const [currentCardComponent, setCurrentCardComponent] = useState(null);

  const primaryPurple = '#5C2D91';
  const textColorLight = '#ffffff';

  // ✅ Función para cargar preguntas, ahora con la lógica de exclusión
 const loadQuestions = async () => {
    if (!isLoaded || !user) {
        return;
    }

    setIsLoading(true);
    try {
        const newQuestions = [];
        const excludedQuestions = [];

        for (let i = 0; i < DAILY_QUESTION_LIMIT; i++) {
            const response: Response = await fetch(`/api/daily-question?userId=${user.id}&exclude=${encodeURIComponent(JSON.stringify(excludedQuestions))}`);
            if (!response.ok) throw new Error('Error al cargar la pregunta.');
            const data = await response.json();

            // Evita agregar preguntas vacías si el límite de preguntas es mayor que las disponibles
            if (data.question) {
                newQuestions.push(data.question);
                excludedQuestions.push(data.question);
            }
        }

        setQuestionsQueue(newQuestions);
        localStorage.setItem('lastGeneratedDate', new Date().toISOString().slice(0, 10));
        localStorage.setItem('questionsQueue', JSON.stringify(newQuestions));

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

      if (lastGeneratedDate !== today || storedQuestions.length === 0) {
        loadQuestions();
      } else {
        setQuestionsQueue(storedQuestions);
      }

      // ✅ Lógica de recuperación al refrescar la página.
      const storedCurrentQuestion = localStorage.getItem('currentQuestion');
      const storedCardIndex = localStorage.getItem('currentCardIndex');

      if (storedCurrentQuestion && storedCardIndex !== null) {
        const parsedCardIndex = parseInt(storedCardIndex);
        if (!isNaN(parsedCardIndex) && parsedCardIndex >= 0 && parsedCardIndex < cards.length) {
          setCurrentQuestion(storedCurrentQuestion);
          setCurrentCardComponent(() => cards[parsedCardIndex]);
          // setIsCardVisible(true); // Se elimina para que no se abra automáticamente.
        }
      }
    }
  }, [isLoaded, user]);

  // ✅ Nueva función para solo ocultar la tarjeta sin borrar la persistencia
  const handleHideCard = () => {
    setIsCardVisible(false);
  };

  const handleNextQuestion = () => {
    const [nextQuestion, ...remainingQuestions] = questionsQueue;
    setQuestionsQueue(remainingQuestions);
    localStorage.setItem('questionsQueue', JSON.stringify(remainingQuestions));

    // ✅ Limpiar el estado anterior en localStorage antes de la siguiente pregunta
    localStorage.removeItem('currentQuestion');
    localStorage.removeItem('currentCardIndex');

    if (remainingQuestions.length > 0) {
      const newCurrentQuestion = remainingQuestions[0];
      setCurrentQuestion(newCurrentQuestion);
      // ✅ Selecciona una nueva tarjeta y guárdala
      const newCardIndex = Math.floor(Math.random() * cards.length);
      const cardToRender = cards[newCardIndex];
      setCurrentCardComponent(() => cardToRender);

      // ✅ Almacena la nueva pregunta y el índice de la tarjeta
      localStorage.setItem('currentQuestion', newCurrentQuestion);
      localStorage.setItem('currentCardIndex', newCardIndex.toString());
    } else {
      setIsCardVisible(false);
      setCurrentQuestion(null);
      setCurrentCardComponent(null);
    }
  };

  const handleButtonClick = () => {
    if (isCardVisible) {
      handleHideCard(); // ✅ Usar la nueva función para ocultar
    } else {
      if (questionsQueue.length === 0) {
        alert('¡Has completado todas las preguntas de hoy! Vuelve mañana para más.');
        return;
      }

      // ✅ Aquí está la clave: Si no hay una pregunta actual en el estado (significa que es la primera vez que se abre),
      // se toma la primera de la cola. Si el estado ya está poblado (por el useEffect), se mantiene.
      if (!currentQuestion) {
        const [firstQuestion] = questionsQueue;
        setCurrentQuestion(firstQuestion);
        const cardToRender = cards[Math.floor(Math.random() * cards.length)];
        const cardIndex = cards.indexOf(cardToRender);
        setCurrentCardComponent(() => cardToRender);
        localStorage.setItem('currentCardIndex', cardIndex.toString());
        localStorage.setItem('currentQuestion', firstQuestion);
      }

      setIsCardVisible(true);
    }
  };

  // ✅ Usa la tarjeta almacenada en el estado, no una nueva aleatoria en cada renderizado
  const CardComponent = currentCardComponent || (() => null);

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
                <CardComponent onClose={handleHideCard} onSkip={handleNextQuestion} question={currentQuestion} questionsLeft={questionsLeft} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}