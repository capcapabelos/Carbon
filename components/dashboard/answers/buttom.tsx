'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect, useCallback } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useRouter } from 'next/navigation'; // Hook para la redirección
import styles from '@/styles/modals/GenericModal.module.css';
import { useUser } from '@clerk/nextjs';

// Importación de tarjetas de auditoría
import Card1 from './Card1';
import Card2 from './Card2';
import Card3 from './Card3';
import Card4 from './Card4';
import Card5 from './Card5';
import Card6 from './Card6';

type CardComponentProps = {
    onClose: () => void;
    onSkip: () => Promise<void>;
    question: string;
    questionsLeft: number;
};

type CardComponentType = React.ComponentType<CardComponentProps>;

const cards: CardComponentType[] = [Card1, Card2, Card3, Card4, Card5, Card6];
const API_URL = '/api/daily-question';

export default function FloatingButton() {
    const { darkMode } = useDarkMode();
    const { user, isLoaded } = useUser();
    const router = useRouter(); // Inicializamos el router
    
    const [questionsLeft, setQuestionsLeft] = useState(0);
    const [questionsStack, setQuestionsStack] = useState<string[]>([]);
    const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
    const [isCardVisible, setIsCardVisible] = useState(false);
    const [isInCooldown, setIsInCooldown] = useState(false); // Estado para cooldown visual
    const [currentCardComponent, setCurrentCardComponent] = useState<CardComponentType | null>(null);

    const primaryPurple = '#5C2D91';
    const textColorLight = '#ffffff';

    const fetchQuestions = useCallback(async () => {
        if (!isLoaded || !user) return;

        try {
            const response = await fetch(`${API_URL}?userId=${user.id}`);
            if (!response.ok) throw new Error('Error al cargar la pregunta.');
            
            const data = await response.json();

            // Seteamos si está en cooldown basado en la respuesta stackable del backend
            setIsInCooldown(!!data.cooldown);

            if (data.questions && data.questions.length > 0) {
                const savedQuestion = localStorage.getItem('currentQuestion');
                const savedCardIndex = localStorage.getItem('currentCardIndex');
                
                let questionToSet = data.questions[0];
                let cardIndexToSet = Math.floor(Math.random() * cards.length);
                let stackToSet = data.questions;

                if (savedQuestion && data.questions.includes(savedQuestion) && savedCardIndex !== null) {
                    questionToSet = savedQuestion;
                    cardIndexToSet = parseInt(savedCardIndex, 10);
                    const questionIndex = data.questions.indexOf(savedQuestion);
                    stackToSet = data.questions.slice(questionIndex);
                } else {
                    localStorage.setItem('currentQuestion', questionToSet);
                    localStorage.setItem('currentCardIndex', cardIndexToSet.toString());
                }

                setQuestionsStack(stackToSet);
                setCurrentQuestion(questionToSet);
                setCurrentCardComponent(() => cards[cardIndexToSet]);
                setQuestionsLeft(data.questions.length);
            } else {
                setQuestionsStack([]);
                setCurrentQuestion(null);
                setQuestionsLeft(0);
                setIsCardVisible(false);
                localStorage.removeItem('currentQuestion');
                localStorage.removeItem('currentCardIndex');
            }
        } catch (error) {
            console.error('Failed to fetch daily questions:', error);
        }
    }, [isLoaded, user]);

    useEffect(() => {
        fetchQuestions();
    }, [fetchQuestions]);

    const handleHideCard = () => setIsCardVisible(false);

    const handleNextQuestion = async (isSkip: boolean = false) => {
        if (!user) return;

        if (isSkip && currentQuestion) {
            try {
                await fetch(`${API_URL}/skip`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId: user.id, question: currentQuestion }),
                });
            } catch (error) {
                console.error('❌ Error al notificar skip:', error);
            }
        }

        localStorage.removeItem('currentQuestion');
        localStorage.removeItem('currentCardIndex');

        const remainingQuestions = questionsStack.slice(1);
        setQuestionsStack(remainingQuestions);
        setQuestionsLeft(remainingQuestions.length);
        
        if (remainingQuestions.length > 0) {
            const nextQ = remainingQuestions[0];
            const newIndex = Math.floor(Math.random() * cards.length);
            setCurrentQuestion(nextQ);
            setCurrentCardComponent(() => cards[newIndex]);
            localStorage.setItem('currentQuestion', nextQ);
            localStorage.setItem('currentCardIndex', newIndex.toString());
        } else {
            setCurrentQuestion(null);
            setIsCardVisible(false);
            fetchQuestions(); // Actualizar estado para activar cooldown si ya no hay más
        }
    };

    const handleButtonClick = () => {
        if (isCardVisible) {
            handleHideCard();
        } else if (questionsLeft > 0) {
            setIsCardVisible(true); 
        } else {
            // REDIRECCIÓN: Si no hay preguntas, enviamos a la página de status
            router.push('/dashboard/daily-status');
        }
    };
    
    const CardComponent = currentCardComponent || (() => null);
    
    return (
        <>
            <motion.button
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                style={{
                    position: 'fixed',
                    bottom: '2rem',
                    right: '2rem',
                    background: isInCooldown ? '#2a2a2a' : primaryPurple,
                    color: textColorLight,
                    borderRadius: '50%',
                    border: isInCooldown ? '1px solid #444' : 'none',
                    width: '60px',
                    height: '60px',
                    cursor: 'pointer',
                    boxShadow: isInCooldown ? 'none' : '0 8px 25px rgba(0,0,0,0.4)',
                    zIndex: 100,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.5rem',
                }}
                onClick={handleButtonClick}
            >
                <AnimatePresence mode="wait">
                    <motion.span
                        key={isCardVisible ? "close" : (isInCooldown ? "cooldown" : "open")}
                        initial={{ rotate: -90, opacity: 0 }}
                        animate={{ rotate: 0, opacity: 1 }}
                        exit={{ rotate: 90, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                    >
                        {isCardVisible ? '×' : (isInCooldown ? '✅' : '+')}
                    </motion.span>
                </AnimatePresence>

                {questionsLeft > 0 && !isCardVisible && (
                    <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        style={{
                            position: 'absolute',
                            top: '-5px',
                            left: '-5px',
                            background: '#FF5722',
                            color: '#fff',
                            borderRadius: '50%',
                            width: '24px',
                            height: '24px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '0.75rem',
                            fontWeight: 'bold',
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
                                initial={{ opacity: 0, y: 50 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -50 }}
                                transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                            >
                                <CardComponent 
                                    onClose={handleHideCard} 
                                    onSkip={() => handleNextQuestion(true)} 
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