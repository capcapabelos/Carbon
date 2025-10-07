'use client';

import { useState, useEffect, useRef, useCallback } from 'react'; 
import Link from 'next/link';
import ImageNext from 'next/image';
import { Menu, Sparkles, X, ArrowLeft, MoreVertical, Trash2, Pin, PinOff } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { useDarkMode } from '@/context/DarkModeContext';
// Asumiendo que el contexto de idioma también es real
const useLanguage = () => ({ t: (key: string) => key }); 
import CiroImage from '@/public/avatars/azulcortado.png';

// Interfaz para la sesión de chat
interface ChatSession {
    id: string;
    summary: string;
    isPinned: boolean;
    // ... otras propiedades
}

interface CiroSidebarProps {
    assistantName: string;
    chatSessions: ChatSession[];
    handleNewChat: () => void;
    loadChatSession: (sessionId: string) => void;
    onDeleteSession: (sessionId: string) => void;
    onPinSession?: (sessionId: string, currentPinnedState: boolean) => void;
    isSessionLoading: boolean;
    isMobile: boolean;
    showMobileSidebar: boolean;
    setShowMobileSidebar: (show: boolean) => void;
    isLoaded: boolean;
    user: any;
}

const CiroSidebar: React.FC<CiroSidebarProps> = ({
    assistantName,
    chatSessions,
    handleNewChat,
    loadChatSession,
    onDeleteSession,
    onPinSession,
    isSessionLoading,
    isMobile,
    showMobileSidebar,
    setShowMobileSidebar,
    isLoaded,
    user,
}) => {
    // ⭐ LÓGICA DE CARGA INCREMENTAL (INFINITE SCROLL) ⭐
    const INITIAL_LOAD_COUNT = 10;
    const LOAD_INCREMENT = 10;

    const [visibleCount, setVisibleCount] = useState(INITIAL_LOAD_COUNT);
    // Referencia al contenedor de la lista de conversaciones
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    // Uso de contextos
    const { darkMode } = useDarkMode(); 
    const { t } = useLanguage(); 

    const [isHoveringProTools, setIsHoveringProTools] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false); 

    const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
    const [hoveredSessionId, setHoveredSessionId] = useState<string | null>(null);

    // Lógica de Volteo de Menú
    const [isMenuFlipped, setIsMenuFlipped] = useState(false);
    const menuRef = useRef<HTMLLIElement>(null); 

    // Ordenar y limitar las sesiones visibles
    const sortedSessions = chatSessions.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
    const visibleSessions = sortedSessions.slice(0, visibleCount);

    // Callback para cargar más sesiones
    const loadMoreSessions = useCallback(() => {
        // Solo cargar si no estamos en el final de la lista
        if (visibleCount < chatSessions.length) {
            setVisibleCount(prevCount => Math.min(prevCount + LOAD_INCREMENT, chatSessions.length));
        }
    }, [visibleCount, chatSessions.length]);


    // Manejador del evento de scroll optimizado
    const handleScroll = useCallback(() => {
        const container = scrollContainerRef.current;
        // Solo verificamos si la barra está expandida, ya que de lo contrario las dimensiones son incorrectas.
        if (container && isExpanded) { 
            // Umbral de 50px de distancia antes de llegar al final para empezar a cargar
            const scrollThreshold = 50; 
            
            // Condición: La posición actual del scroll + la altura visible es mayor o igual que la altura total - el umbral.
            if (container.scrollHeight - container.scrollTop <= container.clientHeight + scrollThreshold) {
                loadMoreSessions();
            }
        }
    }, [loadMoreSessions, isExpanded]); // <<-- IMPORTANTE: Añadir isExpanded aquí

    // Hook para adjuntar y limpiar el listener de scroll
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (container) {
            // Se adjunta el listener directamente al div de la lista
            container.addEventListener('scroll', handleScroll);
            return () => container.removeEventListener('scroll', handleScroll);
        }
    }, [handleScroll]); // La dependencia handleScroll incluye a isExpanded

    // **⭐ CORRECCIÓN CLAVE: Reevaluar el scroll al expandir el sidebar ⭐**
    useEffect(() => {
        // Al expandirse, restablecer el contador de visibilidad
        // (Aunque esto ya lo maneja el otro useEffect con chatSessions.length)
        // setVisibleCount(INITIAL_LOAD_COUNT); 
        
        // Lo más importante: Si la barra se acaba de expandir, forzamos un chequeo
        // de scroll después de que el DOM tenga las dimensiones correctas.
        if (isExpanded) {
            const recheckTimeout = setTimeout(() => {
                handleScroll();
            }, 50); // Pequeño retraso para que el DOM se recalcule
            
            return () => clearTimeout(recheckTimeout);
        }
    }, [isExpanded, handleScroll]);

    // Reiniciar el contador de visibilidad cuando las sesiones de chat cambian
    useEffect(() => {
        setVisibleCount(INITIAL_LOAD_COUNT);
    }, [chatSessions.length]);
    // ⭐ FIN: LÓGICA DE CARGA INCREMENTAL ⭐


    // Lógica de Colores
    const primaryColor = '#3B82F6';
    const sidebarBackgroundColor = darkMode ? '#171717' : '#F9FAFB';
    const textColor = darkMode ? '#E0E0E0' : '#374151';
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const highlightColor = darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';
    const newChatBtnHoverBg = darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.05)';
    const menuBg = darkMode ? '#262626' : '#FFFFFF';
    const menuShadow = darkMode ? '0 4px 12px rgba(0,0,0,0.5)' : '0 4px 12px rgba(0,0,0,0.2)';
    const dangerColor = '#ff6b6b';
    const scrollbarThumbColor = darkMode ? '#4A4A4A' : '#C4C4C4';

    if (!isLoaded || !user) {
        return null;
    }

    const sidebarWidth = isExpanded ? '300px' : '64px';
    const sidebarPadding = isExpanded ? '2rem 1.5rem' : '1.5rem 1rem';

    // Función para manejar el clic fuera del menú
    const handleOutsideClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement;
        if (menuRef.current?.contains(target) || target.closest('.menu-trigger-btn')) return; 
        setActiveMenuId(null);
    };

    // Lógica de Montaje y Detección de Desbordamiento (Volteo de menú)
    useEffect(() => { 
        let scrollListener: (() => void) | null = null;
        let clickListener: ((e: MouseEvent) => void) | null = null;

        const checkOverflow = () => {
            if (activeMenuId && menuRef.current) {
                const liElement = menuRef.current;
                const liRect = liElement.getBoundingClientRect();
                
                const estimatedMenuHeight = 150; 
                const margin = 10; 

                const willOverflow = (liRect.bottom + estimatedMenuHeight + margin) > window.innerHeight;

                setIsMenuFlipped(willOverflow);
            }
        };

        if (activeMenuId !== null) {
            clickListener = handleOutsideClick;
            document.addEventListener('click', clickListener, true);
            
            const timeout = setTimeout(checkOverflow, 0); 

            scrollListener = checkOverflow;
            window.addEventListener('scroll', scrollListener, true); 
            
            return () => {
                clearTimeout(timeout);
                if (clickListener) document.removeEventListener('click', clickListener, true);
                if (scrollListener) window.removeEventListener('scroll', scrollListener, true);
            };
        } else {
            setIsMenuFlipped(false); 
        }
    }, [activeMenuId]);

    // Función de acción unificada (para ser llamada desde el menú)
    const handleMenuAction = (sessionId: string, action: 'pin' | 'delete', isPinned: boolean) => {
        setActiveMenuId(null);

        if (action === 'delete') {
            onDeleteSession(sessionId);
        } else if (action === 'pin') {
            onPinSession && onPinSession(sessionId, isPinned);
        }
    }

    return (
        <aside
            style={{
                width: sidebarWidth,
                minWidth: sidebarWidth,
                height: '100dvh',
                position: isMobile ? 'fixed' : 'relative',
                top: 0,
                left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
                backgroundColor: sidebarBackgroundColor, 
                padding: sidebarPadding,
                display: 'flex',
                flexDirection: 'column',
                borderRight: isMobile ? 'none' : `1px solid ${borderColor}`,
                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                zIndex: 100,
                boxShadow: isMobile ? '0 0 20px rgba(0,0,0,0.3)' : 'none',
                flexShrink: 0,
                color: textColor,
            }}
        >
            {/* Bloque que contiene el botón de menú para abrir/cerrar (MODIFICADO) */}
            {!isMobile && (
                <div style={{ 
                    display: 'flex', 
                    justifyContent: isExpanded ? 'flex-end' : 'center', 
                    marginBottom: '2rem' 
                }}>
                    <button
                        onClick={() => setIsExpanded(!isExpanded)}
                        style={{
                            backgroundColor: 'transparent',
                            border: 'none',
                            color: textColor,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0.5rem',
                            borderRadius: '50%',
                            transition: 'background-color 0.2s ease',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = highlightColor; }}
                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                    >
                        {/* 🎯 AQUÍ ESTÁ EL CAMBIO DE LA FLECHA IZQUIERDA */}
                        {isExpanded ? <ArrowLeft size={24} /> : <Menu size={24} />} 
                    </button>
                </div>
            )}

            {isMobile && showMobileSidebar && (
                <button
                    onClick={() => setShowMobileSidebar(false)}
                    style={{
                        position: 'absolute',
                        top: '1.5rem',
                        right: '1.5rem',
                        backgroundColor: 'transparent',
                        border: 'none',
                        color: textColor,
                        cursor: 'pointer',
                        padding: '0.5rem',
                        borderRadius: '50%',
                        zIndex: 101,
                    }}
                >
                    <ArrowLeft size={24} />
                </button>
            )}

            {isExpanded && (
                <>
                    {/* Imagen de Ciro y el efecto de línea de corte */}
                    <div
                        style={{
                            position: 'relative',
                            width: '100%',
                            height: '180px',
                            display: 'flex',
                            justifyContent: 'center',
                            alignItems: 'flex-end',
                            marginBottom: '1.5rem',
                        }}
                    >
                        <ImageNext
                            src={CiroImage}
                            alt="Ciro Avatar"
                            width={220}
                            height={180}
                            style={{
                                display: 'block',
                                width: 'auto',
                                height: '100%',
                                objectFit: 'contain',
                                objectPosition: 'center bottom',
                            }}
                        />
                        {/* Efecto de brillo inferior */}
                        <div
                            style={{
                                content: '""',
                                position: 'absolute',
                                bottom: 0,
                                left: 0,
                                width: '100%',
                                height: '1px',
                                background: darkMode ? 
                                    `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : 
                                    `linear-gradient(to right, rgba(0,31,84,0) 0%, rgba(0,74,173,0.6) 25%, rgba(46,139,255,0.9) 50%, rgba(0,74,173,0.6) 75%, rgba(0,31,84,0) 100%)`,
                                filter: 'blur(0.5px)',
                                pointerEvents: 'none',
                            }}
                        />
                    </div>

                    <h2 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '0.25rem' }}>{assistantName}</h2>
                    <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, marginBottom: '2rem', color: textColor }}>{t('Analista de Datos y Rentabilidad')}</p>

                    <button
                        onClick={handleNewChat}
                        style={{
                            padding: '0.8rem 1.25rem',
                            backgroundColor: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
                            color: darkMode ? '#fff' : textColor,
                            borderRadius: '0.75rem',
                            border: 'none',
                            fontWeight: 600,
                            cursor: 'pointer',
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem',
                            transition: 'all 0.2s ease',
                            boxShadow: '0 2px 5px rgba(0,0,0,0.05)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                        }}
                        onMouseEnter={(e) => {
                            e.currentTarget.style.backgroundColor = newChatBtnHoverBg;
                            e.currentTarget.style.transform = 'translateY(-2px)';
                            e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
                        }}
                        onMouseLeave={(e) => {
                            e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';
                            e.currentTarget.style.transform = 'translateY(0)';
                            e.currentTarget.style.boxShadow = '0 2px 5px rgba(0,0,0,0.05)';
                        }}
                    >
                        <Sparkles size={18} />
                        {t('New chat') || 'New chat'}
                    </button>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2rem', marginBottom: '1rem', color: textColor }}>
                        <h4 style={{ fontSize: '1rem', fontWeight: 700 }}>Ciro Pro Tools</h4>
                        <Link
                            href="/dashboard/ciro/protools"
                            style={{
                                fontSize: '0.875rem',
                                textDecoration: isHoveringProTools ? 'underline' : 'none',
                                cursor: 'pointer',
                                opacity: isHoveringProTools ? 1 : 0.8,
                                transition: 'opacity 0.2s ease',
                                color: textColor,
                            }}
                            onMouseEnter={() => setIsHoveringProTools(true)}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.textDecoration = 'none';
                                setIsHoveringProTools(false);
                            }}
                        >
                            Ver Todo
                        </Link>
                    </div>

                    {/* ⭐ CONTENEDOR DE CONVERSACIONES CON LOGICA DE SCROLL Y CARGA INCREMENTAL ⭐ */}
                    <div
                        ref={scrollContainerRef} // ASIGNAMOS LA REFERENCIA
                        style={{
                            flex: 1,
                            overflowY: 'auto',
                            paddingRight: '0.5rem',
                            scrollbarWidth: 'thin',
                            scrollbarColor: `${scrollbarThumbColor} transparent`,
                        }}
                    >
                        <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.75rem' }}>{t('Conversaciones guardadas')} ({chatSessions.length})</h4>
                        <ul style={{ listStyle: 'none', padding: 0 }}>
                            {isSessionLoading ? (
                                <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                                    Cargando historial...
                                </p>
                            ) : (
                                visibleSessions.length > 0 ? (
                                    visibleSessions
                                        .map((item) => {
                                            const isMenuOpen = activeMenuId === item.id;
                                            const isHovered = hoveredSessionId === item.id;
                                            const showPin = item.isPinned && !isHovered && !isMenuOpen;
                                            const showMenu = !item.isPinned || isHovered || isMenuOpen;
                                            const itemBackgroundColor = isHovered || isMenuOpen
                                                ? highlightColor
                                                : (item.isPinned ? highlightColor : 'transparent');

                                            return (
                                                <li
                                                    key={item.id}
                                                    style={{ marginBottom: '0.75rem', position: 'relative' }}
                                                    onMouseEnter={() => setHoveredSessionId(item.id)}
                                                    onMouseLeave={() => setHoveredSessionId(null)}
                                                    ref={isMenuOpen ? menuRef : null}
                                                >
                                                    <button
                                                        onClick={() => loadChatSession(item.id)}
                                                        style={{
                                                            display: 'block',
                                                            width: '100%',
                                                            textAlign: 'left',
                                                            padding: '0.6rem 0.75rem',
                                                            paddingRight: '3.5rem',
                                                            backgroundColor: itemBackgroundColor,
                                                            border: 'none',
                                                            borderRadius: '0.5rem',
                                                            fontSize: '0.875rem',
                                                            cursor: 'pointer',
                                                            whiteSpace: 'nowrap',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            transition: 'background-color 0.2s ease',
                                                            color: textColor,
                                                        }}
                                                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = highlightColor; }}
                                                        onMouseLeave={(e) => {
                                                            if (!isMenuOpen) {
                                                                e.currentTarget.style.backgroundColor = item.isPinned ? highlightColor : 'transparent';
                                                            }
                                                        }}
                                                    >
                                                        {item.summary}
                                                    </button>

                                                    <div
                                                        style={{
                                                            position: 'absolute',
                                                            right: '1rem',
                                                            top: '50%',
                                                            transform: 'translateY(-50%)',
                                                            zIndex: 11,
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            transition: 'opacity 0.2s ease',
                                                        }}
                                                    >

                                                        {showPin && (
                                                            <Pin
                                                                size={18}
                                                                style={{
                                                                    color: primaryColor,
                                                                    transform: 'rotate(45deg)',
                                                                    pointerEvents: 'none',
                                                                }}
                                                            />
                                                        )}

                                                        {showMenu && (
                                                            <button
                                                                className="menu-trigger-btn"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setActiveMenuId(isMenuOpen ? null : item.id);
                                                                }}
                                                                aria-label="Opciones de conversación"
                                                                style={{
                                                                    backgroundColor: isMenuOpen ? highlightColor : 'transparent',
                                                                    border: 'none',
                                                                    cursor: 'pointer',
                                                                    color: isMenuOpen ? textColor : (darkMode ? '#A0A0A0' : '#6B7280'),
                                                                    transition: 'color 0.2s ease, background-color 0.2s ease',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    padding: '0.3rem',
                                                                    borderRadius: '50%',
                                                                }}
                                                                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = highlightColor; }}
                                                                onMouseLeave={(e) => { if (!isMenuOpen) e.currentTarget.style.backgroundColor = 'transparent'; }}
                                                            >
                                                                <MoreVertical size={18} />
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Menú Modal Flotante */}
                                                    <AnimatePresence>
                                                        {isMenuOpen && (
                                                            <motion.div
                                                                className="chat-options-menu"
                                                                initial={{ opacity: 0, scale: 0.9, x: 5 }}
                                                                animate={{ opacity: 1, scale: 1, x: 0 }}
                                                                exit={{ opacity: 0, scale: 0.9, x: 5 }}
                                                                transition={{ duration: 0.15 }}
                                                                style={{
                                                                    position: 'absolute',
                                                                    [isMenuFlipped ? 'bottom' : 'top']: '100%',
                                                                    right: '0',
                                                                    [isMenuFlipped ? 'marginBottom' : 'marginTop']: '0.25rem',
                                                                    backgroundColor: menuBg,
                                                                    borderRadius: '0.5rem',
                                                                    boxShadow: menuShadow,
                                                                    padding: '0.5rem 0',
                                                                    minWidth: '150px',
                                                                    zIndex: 20,
                                                                    color: textColor,
                                                                }}
                                                            >
                                                                {/* Opción Fijar/Desfijar */}
                                                                <button
                                                                    onClick={() => handleMenuAction(item.id, 'pin', item.isPinned)}
                                                                    style={{
                                                                        width: '100%',
                                                                        textAlign: 'left',
                                                                        padding: '0.5rem 1rem',
                                                                        backgroundColor: 'transparent',
                                                                        border: 'none',
                                                                        color: textColor,
                                                                        cursor: 'pointer',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.75rem',
                                                                        fontSize: '0.875rem',
                                                                    }}
                                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = highlightColor}
                                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                                                >
                                                                    {item.isPinned ?
                                                                        <PinOff size={16} style={{ color: dangerColor }} /> :
                                                                        <Pin size={16} style={{ color: primaryColor }} />
                                                                    }
                                                                    {item.isPinned ? t('Desfijar') : t('Fijar')}
                                                                </button>

                                                                {/* Opción Eliminar */}
                                                                <button
                                                                    onClick={() => handleMenuAction(item.id, 'delete', item.isPinned)}
                                                                    style={{
                                                                        width: '100%',
                                                                        textAlign: 'left',
                                                                        padding: '0.5rem 1rem',
                                                                        backgroundColor: 'transparent',
                                                                        border: 'none',
                                                                        color: dangerColor,
                                                                        cursor: 'pointer',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.75rem',
                                                                        fontSize: '0.875rem',
                                                                    }}
                                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = highlightColor}
                                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                                                >
                                                                    <Trash2 size={16} />
                                                                    {t('Eliminar')}
                                                                </button>
                                                            </motion.div>
                                                        )}
                                                    </AnimatePresence>
                                                </li>
                                            );
                                        })
                                ) : (
                                    <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                                        {t('No hay conversaciones guardadas.') || 'No chat history.'}
                                    </p>
                                )
                            )}
                            {/* Indicador de carga adicional (si hay más sesiones por cargar) */}
                            {visibleCount < chatSessions.length && !isSessionLoading && (
                                <li style={{ textAlign: 'center', margin: '1rem 0', fontSize: '0.8rem', opacity: 0.7, color: textColor }}>
                                    Cargando más sesiones...
                                </li>
                            )}
                        </ul>
                    </div>
                    {/* ⭐ FIN: LÓGICA DE CARGA INCREMENTAL ⭐ */}
                </>
            )}
            {/* Contenido contraído */}
            {!isExpanded && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <ImageNext src={CiroImage} alt="Ciro Avatar" width={32} height={32} style={{ filter: 'grayscale(1)', opacity: 0.7 }} />
                    <span style={{ fontSize: '0.75rem', marginTop: '0.5rem', opacity: 0.5, writingMode: 'vertical-lr', textOrientation: 'mixed', transform: 'rotate(180deg)', color: textColor }}>Ciro</span>
                </div>
            )}
        </aside>
    );
};

export default CiroSidebar;