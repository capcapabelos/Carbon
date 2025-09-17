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

// Define a type for the props that each card component should accept.
type CardComponentProps = {
    onClose: () => void;
    onSkip: () => Promise<void>;
    question: any; // Use a more specific type if possible, e.g., 'QuestionType'
    questionsLeft: number;
};

// Define a type for the card components themselves.
type CardComponentType = React.ComponentType<CardComponentProps>;

const cards: CardComponentType[] = [Card1, Card2, Card3, Card4, Card5, Card6];
const API_URL = '/api/daily-question';

export default function FloatingButtom() {
    const { darkMode } = useDarkMode();
    const { user, isLoaded } = useUser();
    const [questionsLeft, setQuestionsLeft] = useState(0);
    const [questionsStack, setQuestionsStack] = useState<string[]>([]);
    const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
    const [isCardVisible, setIsCardVisible] = useState(false);
    
    // Explicitly type the state variable to ensure it's a component that accepts our props.
    const [currentCardComponent, setCurrentCardComponent] = useState<CardComponentType | null>(null);

    const primaryPurple = '#5C2D91';
    const textColorLight = '#ffffff';

    const fetchQuestion = useCallback(async () => {
        if (!isLoaded || !user) {
            return;
        }

        let url = `${API_URL}?userId=${user.id}`;
        
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error('Error al cargar la pregunta.');
            
            const data = await response.json();

            if (data.questions && data.questions.length > 0) {
                // Lógica de persistencia con localStorage
                const savedQuestion = localStorage.getItem('currentQuestion');
                const savedCardIndex = localStorage.getItem('currentCardIndex');
                
                let questionToSet = data.questions[0];
                let cardIndexToSet = Math.floor(Math.random() * cards.length);
                let remainingCount = data.questions.length - 1;

                if (savedQuestion && data.questions.includes(savedQuestion) && savedCardIndex !== null) {
                    // Si la pregunta guardada existe en la pila, la usamos y recuperamos el índice de la tarjeta
                    questionToSet = savedQuestion;
                    cardIndexToSet = parseInt(savedCardIndex, 10);
                    const questionIndex = data.questions.indexOf(savedQuestion);
                    // Asegurarse de que el stack comience desde la pregunta guardada
                    setQuestionsStack(data.questions.slice(questionIndex));
                    remainingCount = data.questions.length - 1 - questionIndex;
                } else {
                    // Si no hay datos guardados o la pregunta ya no está, usamos la primera de la pila y generamos un nuevo índice
                    localStorage.setItem('currentQuestion', questionToSet);
                    localStorage.setItem('currentCardIndex', cardIndexToSet.toString());
                    setQuestionsStack(data.questions);
                }

                setCurrentQuestion(questionToSet);
                setCurrentCardComponent(() => cards[cardIndexToSet]);
                setQuestionsLeft(remainingCount);

            } else {
                setQuestionsStack([]);
                setCurrentQuestion(null);
                setQuestionsLeft(0);
                setIsCardVisible(false);
                // Limpiar localStorage si no hay preguntas pendientes
                localStorage.removeItem('currentQuestion');
                localStorage.removeItem('currentCardIndex');
            }
        } catch (error) {
            console.error('Failed to fetch daily question:', error);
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
        // Al pasar a la siguiente pregunta, eliminamos los datos de la pregunta actual del localStorage
        localStorage.removeItem('currentQuestion');
        localStorage.removeItem('currentCardIndex');

        const remainingQuestions = questionsStack.slice(1);
        setQuestionsStack(remainingQuestions);
        setQuestionsLeft(remainingQuestions.length);
        
        if (remainingQuestions.length > 0) {
            setCurrentQuestion(remainingQuestions[0]);
            const newCardIndex = Math.floor(Math.random() * cards.length);
            setCurrentCardComponent(() => cards[newCardIndex]);
            
            // Guardamos la nueva pregunta y el nuevo índice en localStorage
            localStorage.setItem('currentQuestion', remainingQuestions[0]);
            localStorage.setItem('currentCardIndex', newCardIndex.toString());
        } else {
            setCurrentQuestion(null);
            setIsCardVisible(false);
        }
    };

    const handleButtonClick = () => {
        if (isCardVisible) {
            handleHideCard();
        } else {
            if (questionsLeft === 0 && !currentQuestion && questionsStack.length === 0) {
                alert('¡Has completado todas las preguntas de hoy!');
                return;
            }
            setIsCardVisible(true); 
        }
    };
    
    const CardComponent = currentCardComponent || (() => null);
    
    const allQuestionsAnswered = questionsLeft === 0 && !currentQuestion && questionsStack.length === 0;
    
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
                    cursor: allQuestionsAnswered ? 'not-allowed' : 'pointer',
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
                disabled={allQuestionsAnswered}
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
                               <CardComponent 
                                    onClose={handleHideCard} 
                                    onSkip={handleNextQuestion} 
                                    question={currentQuestion} 
                                    questionsLeft={questionsLeft} 
                                />
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            )}
        </>
    );
}