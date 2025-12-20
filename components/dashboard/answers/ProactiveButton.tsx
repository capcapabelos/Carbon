'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect, useCallback } from 'react';
import { useUser } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import styles from '@/styles/modals/GenericModal.module.css';

// Importación de asistentes
import ProactiveCardCiro from './ProactiveCardCiro'; 
import ProactiveCardSofia from './ProactiveCardSofia';
import ProactiveCardMara from './ProactiveCardMara';
import ProactiveCardTariq from './ProactiveCardTariq';
import ProactiveCardEcho from './ProactiveCardEcho';
import ProactiveCardThalia from './ProactiveCardThalia';

const API_URL = '/api/daily-question/proactive-ideas';

const assistantCards = [
    ProactiveCardCiro,
    ProactiveCardSofia,
    ProactiveCardMara,
    ProactiveCardTariq,
    ProactiveCardEcho,
    ProactiveCardThalia
];

export default function ProactiveButton() {
    const { user, isLoaded } = useUser();
    const router = useRouter(); 
    
    const [ideasLeft, setIdeasLeft] = useState(0);
    const [ideasStack, setIdeasStack] = useState<string[]>([]);
    const [currentIdea, setCurrentIdea] = useState<string | null>(null);
    const [isCardVisible, setIsCardVisible] = useState(false);
    const [isInCooldown, setIsInCooldown] = useState(false); 
    const [AssistantComponent, setAssistantComponent] = useState<any>(null);

    const primaryAmber = '#FFB300';

    // 1. Cargar ideas y estado de cooldown del servidor
    const fetchIdeas = useCallback(async () => {
        if (!isLoaded || !user) return;

        try {
            const response = await fetch(`${API_URL}?userId=${user.id}`);
            if (!response.ok) throw new Error('Error al cargar las ideas.');
            
            const data = await response.json();
            
            // Sincronizamos el estado de cooldown con lo que dice el Backend
            setIsInCooldown(!!data.cooldown);

            const ideas = data.ideas || [];

            if (ideas.length > 0) {
                const savedIdea = localStorage.getItem('currentProactiveIdea');
                let ideaToSet = ideas[0];
                let stackToSet = ideas;

                if (savedIdea && ideas.includes(savedIdea)) {
                    ideaToSet = savedIdea;
                    const ideaIndex = ideas.indexOf(savedIdea);
                    stackToSet = ideas.slice(ideaIndex);
                } else {
                    localStorage.setItem('currentProactiveIdea', ideaToSet);
                }

                setIdeasStack(stackToSet);
                setCurrentIdea(ideaToSet);
                setIdeasLeft(ideas.length);
                
                const randomIdx = Math.floor(Math.random() * assistantCards.length);
                setAssistantComponent(() => assistantCards[randomIdx]);

            } else {
                setIdeasLeft(0);
                setCurrentIdea(null);
                setIsCardVisible(false);
                localStorage.removeItem('currentProactiveIdea');
            }
        } catch (error) {
            console.error('❌ Error fetching proactive ideas:', error);
        }
    }, [isLoaded, user]);

    useEffect(() => {
        fetchIdeas();
    }, [fetchIdeas]);

    // 2. Manejar el paso a la siguiente idea o cierre
    const handleNextIdea = async (isSkip: boolean = false) => {
        if (!user || !currentIdea) return;

        // NOTIFICAR SIEMPRE AL SERVIDOR (Esto mata el 'pending' y activa el cooldown)
        try {
            await fetch(`${API_URL}/feedback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    userId: user.id, 
                    idea: currentIdea, 
                    rating: isSkip ? 0 : 1 
                }),
            });
        } catch (error) {
            console.error('❌ Error al sincronizar feedback:', error);
        }

        localStorage.removeItem('currentProactiveIdea');

        const remainingIdeas = ideasStack.slice(1);
        setIdeasStack(remainingIdeas);
        setIdeasLeft(remainingIdeas.length);
        
        if (remainingIdeas.length > 0) {
            const nextI = remainingIdeas[0];
            setCurrentIdea(nextI);
            localStorage.setItem('currentProactiveIdea', nextI);
            
            const randomIdx = Math.floor(Math.random() * assistantCards.length);
            setAssistantComponent(() => assistantCards[randomIdx]);
        } else {
            setCurrentIdea(null);
            setIsCardVisible(false);
            // Refrescamos para que el botón se ponga en modo cooldown (gris/reloj)
            fetchIdeas(); 
        }
    };

    const handleButtonClick = () => {
        if (isCardVisible) {
            setIsCardVisible(false);
        } else if (ideasLeft > 0) {
            setIsCardVisible(true); 
        } else {
            // REDIRECCIÓN: Asegúrate de que esta ruta existe en tu carpeta 'app'
            // Debe existir: app/dashboard/daily-status/page.tsx
            router.push('/dashboard/daily-status');
        }
    };
    
    const ActiveCard = AssistantComponent;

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
                    right: '7.5rem',
                    background: isInCooldown ? '#333' : primaryAmber, 
                    color: isInCooldown ? '#999' : '#1A1A1A',
                    borderRadius: '50%',
                    border: isInCooldown ? '1px solid #444' : 'none',
                    width: '60px',
                    height: '60px',
                    cursor: 'pointer',
                    boxShadow: isInCooldown ? 'none' : '0 8px 25px rgba(255, 179, 0, 0.4)',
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
                    >
                        {isCardVisible ? '×' : (isInCooldown ? '⏳' : '💡')}
                    </motion.span>
                </AnimatePresence>

                {ideasLeft > 0 && !isCardVisible && (
                    <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        style={{
                            position: 'absolute',
                            top: '-5px',
                            left: '-5px',
                            background: '#000',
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
                        {ideasLeft}
                    </motion.div>
                )}
            </motion.button>
            
            {isCardVisible && (
                <div className={styles.modalOverlay}>
                    <AnimatePresence mode="wait">
                        {currentIdea && ActiveCard && (
                            <motion.div
                                key={currentIdea}
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.8 }}
                            >
                                <ActiveCard 
                                    onClose={() => setIsCardVisible(false)} 
                                    onSkip={() => handleNextIdea(true)} 
                                    question={currentIdea} 
                                    questionsLeft={ideasLeft} 
                                />
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            )}
        </>
    );
}