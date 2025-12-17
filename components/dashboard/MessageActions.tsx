import React, { useState, useEffect } from 'react';
import { ThumbsUp, ThumbsDown, Copy, Plus, Check } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { motion, AnimatePresence } from 'framer-motion';
import type { CSSProperties } from 'react';

// La interfaz no requiere el userId porque el componente padre es el que debe gestionarlo
// y pasarlo a la función onSaveToBrain.
interface MessageActionsProps {
  messageContent: string;
  onRegenerate: (content: string) => void;
  onShare: (content: string) => void;
  messageId: number;
  currentUserFeedback?: 'like' | 'dislike' | null;
  onSendFeedback?: (id: number, feedback: 'like' | 'dislike' | null) => void;
  onSaveToBrain: (content: string, id: number) => void; // Esta función es la que llama al endpoint POST /api/brain
}

const MessageActions: React.FC<MessageActionsProps> = ({
  messageContent,
  messageId,
  currentUserFeedback,
  onSendFeedback,
  onSaveToBrain,
}) => {
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [saveAnimated, setSaveAnimated] = useState(false);
  const SAVE_ANIMATION_DURATION = 2000;

  // Efecto para resetear el estado de la animación de guardado
  useEffect(() => {
    if (saveAnimated) {
      const timer = setTimeout(() => setSaveAnimated(false), SAVE_ANIMATION_DURATION);
      return () => clearTimeout(timer);
    }
  }, [saveAnimated]);

  const handleCopy = () => {
    navigator.clipboard.writeText(messageContent).catch(err => {
      console.error('Error al copiar el texto:', err);
    });
  };

  const handleSendFeedback = (feedback: 'like' | 'dislike' | null) => {
    if (onSendFeedback) {
      const newFeedback = currentUserFeedback === feedback ? null : feedback;
      onSendFeedback(messageId, newFeedback);
    }
  };

  // Esta es la función clave: Llama a la prop onSaveToBrain, que en el padre
  // debe incluir el fetch POST a /api/brain con storeKey: 'blue'.
  const handleSave = () => {
    onSaveToBrain(messageContent, messageId);
    setSaveAnimated(true);
  };

  const buttonBaseStyle: CSSProperties = {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    width: '32px',
    height: '32px',
    padding: '0',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 0.2s ease, color 0.2s ease',
    userSelect: 'none',
    flexShrink: 0,
    color: darkMode ? '#A0A0A0' : '#6B7280',
  };

  const getActiveStyle = (isActive: boolean): CSSProperties => ({
    ...buttonBaseStyle,
    color: isActive ? '#8B5CF6' : (darkMode ? '#A0A0A0' : '#6B7280'),
    backgroundColor: isActive ? (darkMode ? 'rgba(139, 92, 246, 0.2)' : 'rgba(139, 92, 246, 0.1)') : 'transparent',
    borderRadius: '50%',
  });

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        delayChildren: 0.1,
        staggerChildren: 0.08,
      },
    },
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1,
      transition: {
        stiffness: 260,
        damping: 20,
      },
    },
    hover: { scale: 1.2 },
    tap: { scale: 0.95 },
  };

  const saveVariants = {
    initial: {
      scale: 1,
      backgroundColor: 'transparent',
      color: darkMode ? '#A0A0A0' : '#6B7280'
    },
    saved: {
      scale: 1.2,
      backgroundColor: '#4CAF50',
      color: '#fff',
      transition: {
        stiffness: 400,
        damping: 17
      }
    }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      style={{
        display: 'flex',
        gap: '0.3rem',
        marginTop: '0.5rem',
        alignSelf: 'flex-start',
        paddingLeft: '0rem',
      }}
    >
      {/* Botones Like/Dislike */}
      {onSendFeedback && (
        <>
          <motion.button
            type="button"
            title={t('chatActions.likeButton') || "Me gusta"}
            onClick={() => handleSendFeedback('like')}
            variants={itemVariants}
            whileHover="hover"
            whileTap="tap"
            animate={currentUserFeedback === 'like' ? 'hover' : 'visible'}
            style={{
              ...getActiveStyle(currentUserFeedback === 'like'),
            }}
            onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
            onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = getActiveStyle(currentUserFeedback === 'like').backgroundColor; }}
          >
            <ThumbsUp size={16} />
          </motion.button>
          <motion.button
            type="button"
            title={t('chatActions.dislikeButton') || "No me gusta"}
            onClick={() => handleSendFeedback('dislike')}
            variants={itemVariants}
            whileHover="hover"
            whileTap="tap"
            animate={currentUserFeedback === 'dislike' ? 'hover' : 'visible'}
            style={{
              ...getActiveStyle(currentUserFeedback === 'dislike'),
            }}
            onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
            onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = getActiveStyle(currentUserFeedback === 'dislike').backgroundColor; }}
          >
            <ThumbsDown size={16} />
          </motion.button>
        </>
      )}

      {/* Botón Guardar en Brain (Plus/Check) */}
      <motion.button
        type="button"
        title={t('chatActions.saveToBrainButton') || "Guardar en Brain"}
        onClick={handleSave}
        variants={itemVariants}
        whileHover="hover"
        whileTap="tap"
        animate={saveAnimated ? "saved" : "visible"}
        style={{
          ...buttonBaseStyle,
        }}
        onMouseEnter={e => {
          if (!saveAnimated) (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
        }}
        onMouseLeave={e => {
          if (!saveAnimated) (e.currentTarget.style as any).backgroundColor = 'transparent';
        }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={saveAnimated ? "check" : "plus"}
            initial={{ opacity: 0, scale: 0.5, rotate: 180 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.5, rotate: -180 }}
            transition={{ duration: 0.3 }}
          >
            {saveAnimated ? <Check size={16} /> : <Plus size={16} />}
          </motion.div>
        </AnimatePresence>
      </motion.button>

      {/* Botón Copiar */}
      <motion.button
        type="button"
        title={t('chatActions.copyButton') || "Copiar mensaje"}
        onClick={handleCopy}
        variants={itemVariants}
        whileHover="hover"
        whileTap="tap"
        style={{
          ...buttonBaseStyle,
        }}
        onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
        onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = 'transparent'; }}
      >
        <Copy size={16} />
      </motion.button>
    </motion.div>
  );
};

export default MessageActions;