//components/dashboard/CollapsibleUserMessage.tsx
"use client";

import { useState, useRef, useEffect } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

interface CollapsibleUserMessageProps {
  content: string;
  isMobile: boolean;
  userBubbleBg: string;
  userBubbleText: string;
}

const CollapsibleUserMessage: React.FC<CollapsibleUserMessageProps> = ({
  content,
  isMobile,
  userBubbleBg,
  userBubbleText,
}) => {
  // 1. Inicializamos isCollapsed como false. Se cambiará a true SÓLO si es demasiado largo.
  const [isCollapsed, setIsCollapsed] = useState(false); 
  const [isTooLong, setIsTooLong] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // Estilos base de la burbuja (sin cambios)
  const bubbleStyle: React.CSSProperties = {
    background: userBubbleBg,
    color: userBubbleText,
    padding: "0.75rem 1rem",
    borderRadius: "1.25rem",
    borderTopLeftRadius: "1.25rem",
    borderTopRightRadius: "0.5rem",
    maxWidth: "100%",
    boxShadow: "0 3px 8px rgba(0,0,0,0.1)",
    position: "relative",
    transition: "all 0.2s ease",
    fontSize: isMobile ? "0.95rem" : "inherit",
    wordBreak: "break-word",
    alignSelf: "flex-end",
    display: "flex",
    flexDirection: "column",
  };

  // Estilo principal para el texto del mensaje
  const messageContentStyle: React.CSSProperties = {
    // Corte a una línea solo si isTooLong es true Y isCollapsed es true
    maxHeight: isTooLong && isCollapsed ? "1.5rem" : "none", 
    WebkitLineClamp: isTooLong && isCollapsed ? 1 : "unset", 
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    textOverflow: "ellipsis",
    display: isTooLong && isCollapsed ? "-webkit-box" : "block",
    whiteSpace: "pre-wrap", 
    position: "relative", 
    // Añade el "hueco" a la derecha solo si está colapsado Y es largo
    paddingRight: isTooLong && isCollapsed ? (isMobile ? "2rem" : "1.5rem") : "0", 
  };
  
  // Estilos para el botón de la flecha
  const arrowButtonStyle: React.CSSProperties = {
      position: 'absolute',
      // Posición de la flecha: se ajusta ligeramente si está colapsada o expandida
      bottom: isCollapsed ? '0.6rem' : '0.4rem', 
      right: '0.6rem',
      backgroundColor: 'transparent',
      border: 'none',
      color: userBubbleText, 
      cursor: 'pointer',
      padding: '0',
      opacity: 0.8,
      zIndex: 10,
      transition: "opacity 0.2s ease",
  }

  // Lógica para determinar si el mensaje es demasiado largo
  useEffect(() => {
    if (contentRef.current) {
      const computedStyle = getComputedStyle(contentRef.current);
      const lineHeight = parseFloat(computedStyle.lineHeight || '16') || 16;
      
      // *** MEDIMOS LA ALTURA REAL PARA DETERMINAR SI ES LARGO ***
      const tempDiv = document.createElement('div');
      tempDiv.style.position = 'absolute';
      tempDiv.style.visibility = 'hidden';
      // Es crucial copiar el ancho y las propiedades de fuente para una medición precisa
      tempDiv.style.width = contentRef.current.clientWidth + 'px';
      tempDiv.style.fontSize = computedStyle.fontSize;
      tempDiv.style.lineHeight = computedStyle.lineHeight;
      tempDiv.style.wordBreak = 'break-word';
      tempDiv.style.whiteSpace = 'pre-wrap';
      tempDiv.textContent = content;
      document.body.appendChild(tempDiv);

      const actualHeight = tempDiv.offsetHeight;
      document.body.removeChild(tempDiv);
      
      // !!! CORRECCIÓN APLICADA AQUÍ !!!
      // La condición se eleva a 2.1 veces la altura de línea.
      // Esto asegura que el mensaje solo se colapse si ocupa más de dos líneas completas.
      const isLong = actualHeight > lineHeight * 2.1;

      setIsTooLong(isLong);
      
      // 2. Si es largo, forzamos el estado inicial a COLPASADO (true). Si es corto, se queda en false.
      if (isLong) {
        setIsCollapsed(true);
      } else {
        setIsCollapsed(false);
      }
    }
  }, [content, isMobile]); 

  const handleToggle = () => {
    setIsCollapsed(!isCollapsed);
  };

  // Solo renderizamos el botón de colapsar si el mensaje es realmente largo
  return (
    <div style={bubbleStyle}>
      <div
        ref={contentRef}
        style={messageContentStyle}
      >
        {content}
      </div>
      
      {isTooLong && ( // 3. El botón SOLO se muestra si es demasiado largo (gracias a la nueva condición).
        <button
          onClick={handleToggle}
          style={arrowButtonStyle}
          title={isCollapsed ? "Ver mensaje completo" : "Colapsar mensaje"}
        >
          {isCollapsed ? (
            <ChevronDown size={isMobile ? 18 : 16} />
          ) : (
            <ChevronUp size={isMobile ? 18 : 16} />
          )}
        </button>
      )}
    </div>
  );
};

export default CollapsibleUserMessage;