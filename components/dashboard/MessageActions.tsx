// src/components/dashboard/MessageActions.tsx
import React, { useState, useEffect } from 'react';
import { ThumbsUp, ThumbsDown, RefreshCcw, Copy, Plus, Check } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext'; // Asumo esta ruta ahora, ajusta si es diferente

interface MessageActionsProps {
  messageContent: string;
  onRegenerate: (content: string) => void;
  onShare: (content: string) => void;
  // onCopy: (content: string) => void; // Eliminado: onCopy ya no necesita ser una prop si la lógica está aquí
  messageId: number;
  currentUserFeedback?: 'like' | 'dislike' | null;
  onSendFeedback?: (id: number, feedback: 'like' | 'dislike' | null) => void;
  // Propiedades para el botón "Guardar en Brain"
  onSaveToBrain: (content: string, id: number) => void;
  // isMessageSaved: boolean; // Eliminado: el estado de animación se gestiona internamente
}

const MessageActions: React.FC<MessageActionsProps> = ({
  messageContent,
  onRegenerate,
  onShare,
  // onCopy, // Ya no se usa como prop aquí
  messageId,
  currentUserFeedback,
  onSendFeedback,
  onSaveToBrain, // Recibir la función para guardar
}) => {
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [copyAnimated, setCopyAnimated] = useState(false);
  const [likeAnimated, setLikeAnimated] = useState(false);
  const [dislikeAnimated, setDislikeAnimated] = useState(false);
  const [saveAnimated, setSaveAnimated] = useState(false); // ⭐ NUEVO: Estado para animación de Guardar en Brain ⭐

  // Efecto para resetear las animaciones después de un tiempo
  useEffect(() => {
    if (copyAnimated) {
      const timer = setTimeout(() => setCopyAnimated(false), 800);
      return () => clearTimeout(timer);
    }
  }, [copyAnimated]);

  useEffect(() => {
    if (likeAnimated) {
      const timer = setTimeout(() => setLikeAnimated(false), 800);
      return () => clearTimeout(timer);
    }
  }, [likeAnimated]);

  useEffect(() => {
    if (dislikeAnimated) {
      const timer = setTimeout(() => setDislikeAnimated(false), 800);
      return () => clearTimeout(timer);
    }
  }, [dislikeAnimated]);

  // ⭐ NUEVO: Efecto para resetear animación de Guardar en Brain ⭐
  useEffect(() => {
    if (saveAnimated) {
      const timer = setTimeout(() => setSaveAnimated(false), 800); // 800ms para la animación Check -> Plus
      return () => clearTimeout(timer);
    }
  }, [saveAnimated]);


  const handleCopy = () => {
    navigator.clipboard.writeText(messageContent).then(() => {
      setCopyAnimated(true); // Activar animación al copiar
      // No alert here
      // onCopy(messageContent); // No llamar a esta prop si ya no es necesaria
    }).catch(err => {
      console.error('Error al copiar el texto:', err);
      // Podrías tener un toast o un feedback sutil si falla
    });
  };

  const handleSendFeedback = (feedback: 'like' | 'dislike' | null) => {
    if (onSendFeedback) {
      // Alternar feedback: si ya es el mismo, se desactiva (null)
      const newFeedback = currentUserFeedback === feedback ? null : feedback;
      onSendFeedback(messageId, newFeedback);
    }
    // Activar animación solo si se pulsa un botón y no se desactiva (es decir, newFeedback no es null)
    if (feedback === 'like' && currentUserFeedback !== 'like') {
      setLikeAnimated(true);
      setDislikeAnimated(false); // Asegurarse de que el otro no se anime
    } else if (feedback === 'dislike' && currentUserFeedback !== 'dislike') {
      setDislikeAnimated(true);
      setLikeAnimated(false); // Asegurarse de que el otro no se anime
    }
  };

  // ⭐ NUEVO: Manejador para el botón Guardar en Brain ⭐
  const handleSave = () => {
    onSaveToBrain(messageContent, messageId);
    setSaveAnimated(true); // Activar animación al guardar
  };


  const buttonStyle = {
    background: 'none',
    border: 'none',
    color: darkMode ? '#A0A0A0' : '#6B7280',
    cursor: 'pointer',
    padding: '0.4rem',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 0.2s ease, color 0.2s ease, transform 0.2s ease', // Añadir transform a la transición
    userSelect: 'none',
    flexShrink: 0,
  };

  const activeButtonStyle = (isActive: boolean) => ({
    ...buttonStyle,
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
              ...activeButtonStyle(currentUserFeedback === 'like'),
              transform: likeAnimated ? 'scale(1.2)' : 'scale(1)', // Animación de escala
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = activeButtonStyle(currentUserFeedback === 'like').backgroundColor}
          >
            <ThumbsUp size={16} />
          </button>
          <button
            type="button"
            title={t('chatActions.dislikeButton') || "No me gusta"}
            onClick={() => handleSendFeedback('dislike')}
            style={{
              ...activeButtonStyle(currentUserFeedback === 'dislike'),
              transform: dislikeAnimated ? 'scale(1.2)' : 'scale(1)', // Animación de escala
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = activeButtonStyle(currentUserFeedback === 'dislike').backgroundColor}
          >
            <ThumbsDown size={16} />
          </button>
        </>
      )}

      {/* Botón Guardar en Brain (Plus/Check) */}
      <button
        type="button"
        title={t('chatActions.saveToBrainButton') || "Guardar en Brain"}
        onClick={handleSave} // Llama al nuevo manejador local
        style={{
          ...buttonStyle,
          backgroundColor: saveAnimated ? '#4CAF50' : 'transparent', // Color verde si está guardado/animado
          color: saveAnimated ? '#fff' : (darkMode ? '#A0A0A0' : '#6B7280'), // Color blanco si está animado, sino gris
          transform: saveAnimated ? 'scale(1.2)' : 'scale(1)', // Animación de escala
        }}
        onMouseEnter={e => {
          if (!saveAnimated) e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
        }}
        onMouseLeave={e => {
          if (!saveAnimated) e.currentTarget.style.backgroundColor = 'transparent';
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
          ...buttonStyle,
          transform: copyAnimated ? 'scale(1.2)' : 'scale(1)', // Animación de escala
        }}
        onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
        onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
      >
        <Copy size={16} />
      </button>

      {/* Botón Rehacer (Regenerar) */}
      <button
        type="button"
        title={t('chatActions.regenerateButton') || "Regenerar respuesta"}
        onClick={() => onRegenerate(messageContent)}
        style={buttonStyle}
        onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
        onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
      >
        <RefreshCcw size={16} />
      </button>
    </div>
  );
};

export default MessageActions;