// src/components/dashboard/MessageActions.tsx
import React, { useState, useEffect } from 'react';
import { ThumbsUp, ThumbsDown, RefreshCcw, Copy, Plus, Check } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext'; // Ajusta esta ruta si es diferente en tu proyecto
import type { CSSProperties } from 'react';


interface MessageActionsProps {
  messageContent: string;
  onRegenerate: (content: string) => void;
  onShare: (content: string) => void;
  messageId: number;
  currentUserFeedback?: 'like' | 'dislike' | null;
  onSendFeedback?: (id: number, feedback: 'like' | 'dislike' | null) => void;
  onSaveToBrain: (content: string, id: number) => void;
}

const MessageActions: React.FC<MessageActionsProps> = ({
  messageContent,
  onRegenerate,
  onShare,
  messageId,
  currentUserFeedback,
  onSendFeedback,
  onSaveToBrain,
}) => {
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [copyAnimated, setCopyAnimated] = useState(false);
  const [likeAnimated, setLikeAnimated] = useState(false);
  const [dislikeAnimated, setDislikeAnimated] = useState(false);
  const [saveAnimated, setSaveAnimated] = useState(false);

  const ANIMATION_DURATION = 300; // ms para like/dislike/copy

  // ⭐ MODIFICACIÓN AQUÍ: Duración más larga para la animación de "Guardar" ⭐
  const SAVE_ANIMATION_DURATION = 2000; // 2000ms = 2 segundos para el tick -> +

  useEffect(() => {
    if (copyAnimated) {
      const timer = setTimeout(() => setCopyAnimated(false), ANIMATION_DURATION);
      return () => clearTimeout(timer);
    }
  }, [copyAnimated]);

  useEffect(() => {
    if (likeAnimated) {
      const timer = setTimeout(() => setLikeAnimated(false), ANIMATION_DURATION);
      return () => clearTimeout(timer);
    }
  }, [likeAnimated]);

  useEffect(() => {
    if (dislikeAnimated) {
      const timer = setTimeout(() => setDislikeAnimated(false), ANIMATION_DURATION);
      return () => clearTimeout(timer);
    }
  }, [dislikeAnimated]);

  useEffect(() => {
    if (saveAnimated) {
      // ⭐ MODIFICACIÓN AQUÍ: Usar la nueva duración para Guardar ⭐
      const timer = setTimeout(() => setSaveAnimated(false), SAVE_ANIMATION_DURATION);
      return () => clearTimeout(timer);
    }
  }, [saveAnimated]);


  const handleCopy = () => {
    navigator.clipboard.writeText(messageContent).then(() => {
      setCopyAnimated(true);
    }).catch(err => {
      console.error('Error al copiar el texto:', err);
    });
  };

  const handleSendFeedback = (feedback: 'like' | 'dislike' | null) => {
    if (onSendFeedback) {
      const newFeedback = currentUserFeedback === feedback ? null : feedback;
      onSendFeedback(messageId, newFeedback);
    }
    if (feedback === 'like' && currentUserFeedback !== 'like') {
      setLikeAnimated(true);
      setDislikeAnimated(false);
    } else if (feedback === 'dislike' && currentUserFeedback !== 'dislike') {
      setDislikeAnimated(true);
      setLikeAnimated(false);
    }
  };

  const handleSave = () => {
    onSaveToBrain(messageContent, messageId);
    setSaveAnimated(true);
  };

  const buttonBaseStyle: CSSProperties = {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '0.4rem',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: `background-color ${ANIMATION_DURATION / 1000}s ease, color ${ANIMATION_DURATION / 1000}s ease, transform ${ANIMATION_DURATION / 1000}s cubic-bezier(0.68, -0.55, 0.27, 1.55)`,
    userSelect: 'none',
    flexShrink: 0,
    color: darkMode ? '#A0A0A0' : '#6B7280',
  };

  // ⭐ MODIFICACIÓN AQUÍ: Estilo de transición específico para el botón de Guardar ⭐
  const saveButtonStyle: CSSProperties = {
    ...buttonBaseStyle,
    transition: `background-color ${ANIMATION_DURATION / 1000}s ease, color ${ANIMATION_DURATION / 1000}s ease, transform ${ANIMATION_DURATION / 1000}s cubic-bezier(0.68, -0.55, 0.27, 1.55), background-color ${SAVE_ANIMATION_DURATION / 1000}s ease-out`, // Transición de color de fondo más suave al volver
  }

  const getActiveStyle = (isActive: boolean): CSSProperties => ({
    ...buttonBaseStyle,
    color: isActive ? '#8B5CF6' : (darkMode ? '#A0A0A0' : '#6B7280'),
    backgroundColor: isActive ? (darkMode ? 'rgba(139, 92, 246, 0.2)' : 'rgba(139, 92, 246, 0.1)') : 'transparent',
  });

  return (
    <div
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
          <button
            type="button"
            title={t('chatActions.likeButton') || "Me gusta"}
            onClick={() => handleSendFeedback('like')}
            style={{
              ...getActiveStyle(currentUserFeedback === 'like'),
              transform: likeAnimated ? 'scale(1.2)' : 'scale(1)',
            }}
            onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
            onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = getActiveStyle(currentUserFeedback === 'like').backgroundColor; }}
          >
            <ThumbsUp size={16} />
          </button>
          <button
            type="button"
            title={t('chatActions.dislikeButton') || "No me gusta"}
            onClick={() => handleSendFeedback('dislike')}
            style={{
              ...getActiveStyle(currentUserFeedback === 'dislike'),
              transform: dislikeAnimated ? 'scale(1.2)' : 'scale(1)',
            }}
            onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
            onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = getActiveStyle(currentUserFeedback === 'dislike').backgroundColor; }}
          >
            <ThumbsDown size={16} />
          </button>
        </>
      )}

      {/* Botón Guardar en Brain (Plus/Check) */}
      <button
        type="button"
        title={t('chatActions.saveToBrainButton') || "Guardar en Brain"}
        onClick={handleSave}
        style={{
          ...saveButtonStyle, // ⭐ MODIFICACIÓN AQUÍ: Usar saveButtonStyle ⭐
          backgroundColor: saveAnimated ? '#4CAF50' : 'transparent',
          color: saveAnimated ? '#fff' : (darkMode ? '#A0A0A0' : '#6B7280'),
          transform: saveAnimated ? 'scale(1.2)' : 'scale(1)',
        }}
        onMouseEnter={e => {
          if (!saveAnimated) (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
        }}
        onMouseLeave={e => {
          if (!saveAnimated) (e.currentTarget.style as any).backgroundColor = 'transparent';
        }}
      >
        {saveAnimated ? <Check size={16} /> : <Plus size={16} />}
      </button>

      {/* Botón Copiar */}
      <button
        type="button"
        title={t('chatActions.copyButton') || "Copiar mensaje"}
        onClick={handleCopy}
        style={{
          ...buttonBaseStyle,
          transform: copyAnimated ? 'scale(1.2)' : 'scale(1)',
        }}
        onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
        onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = 'transparent'; }}
      >
        <Copy size={16} />
      </button>

      {/* Botón Rehacer (Regenerar) */}
      <button
        type="button"
        title={t('chatActions.regenerateButton') || "Regenerar respuesta"}
        onClick={() => onRegenerate(messageContent)}
        style={buttonBaseStyle}
        onMouseEnter={e => { (e.currentTarget.style as any).backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
        onMouseLeave={e => { (e.currentTarget.style as any).backgroundColor = 'transparent'; }}
      >
        <RefreshCcw size={16} />
      </button>
    </div>
  );
};

export default MessageActions;