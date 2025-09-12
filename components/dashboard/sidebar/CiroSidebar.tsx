'use client';

import { useState } from 'react';
import Link from 'next/link';
import ImageNext from 'next/image';
import { Trash2, Menu, Sparkles, X, ArrowLeft } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import CiroImage from '@/public/avatars/azulcortado.png';

interface CiroSidebarProps {
    assistantName: string;
    chatSessions: any[]; // Modificado: Ahora recibe 'chatSessions'
    handleNewChat: () => void;
    loadChatSession: (sessionId: string) => void; // Nueva prop para cargar sesiones
    onDeleteSession: (sessionId: string) => void; // Nueva prop para eliminar sesiones
    isSessionLoading: boolean; // Nueva prop para el estado de carga
    isMobile: boolean;
    showMobileSidebar: boolean;
    setShowMobileSidebar: (show: boolean) => void;
    isLoaded: boolean;
    user: any;
}

const CiroSidebar: React.FC<CiroSidebarProps> = ({
    assistantName,
    chatSessions, // Modificado: Usamos 'chatSessions' en lugar de 'historyItems'
    handleNewChat,
    loadChatSession, // Nueva prop
    onDeleteSession, // Nueva prop
    isSessionLoading, // Nueva prop
    isMobile,
    showMobileSidebar,
    setShowMobileSidebar,
    isLoaded,
    user,
}) => {
    const { darkMode } = useDarkMode();
    const { t } = useLanguage();

    const [isHoveringProTools, setIsHoveringProTools] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);

    // Colores y gradientes para Ciro
    const primaryColor = '#3B82F6';
    const sidebarBg = darkMode ? '#171717' : '#F9FAFB';
    const textColor = darkMode ? '#E0E0E0' : '#374151';
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const highlightColor = darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';

    if (!isLoaded || !user) {
        return null;
    }

    const sidebarWidth = isExpanded ? '300px' : '64px';
    const sidebarPadding = isExpanded ? '2rem 1.5rem' : '1.5rem 1rem';

    return (
        <aside
            style={{
                width: sidebarWidth,
                minWidth: sidebarWidth,
                height: '100vh',
                position: isMobile ? 'fixed' : 'relative',
                top: 0,
                left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
                background: sidebarBg,
                padding: sidebarPadding,
                display: 'flex',
                flexDirection: 'column',
                borderRight: isMobile ? 'none' : `1px solid ${borderColor}`,
                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                zIndex: 100,
                boxShadow: isMobile ? '0 0 20px rgba(0,0,0,0.3)' : 'none',
                flexShrink: 0,
                overflowY: isExpanded ? 'auto' : 'hidden',
            }}
        >
            {/* Botón de menú para abrir/cerrar */}
            {!isMobile && (
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
                    <button
                        onClick={() => setIsExpanded(!isExpanded)}
                        style={{
                            background: 'none',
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
                        {isExpanded ? <X size={24} /> : <Menu size={24} />}
                    </button>
                </div>
            )}

            {/* Contenido principal, solo visible si está expandido */}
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
                            marginBottom: '1rem',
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
                        <div
                            style={{
                                content: '""',
                                position: 'absolute',
                                bottom: 0,
                                left: 0,
                                width: '100%',
                                height: '1px',
                                background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(0,31,84,0) 0%, rgba(0,74,173,0.6) 25%, rgba(46,139,255,0.9) 50%, rgba(0,74,173,0.6) 75%, rgba(0,31,84,0) 100%)`,
                                filter: 'blur(0.5px)',
                                pointerEvents: 'none',
                            }}
                        />
                    </div>
                    
                    <h2 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '0.5rem' }}>{assistantName}</h2>
                    <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5 }}>{t('Analista de Datos y Rentabilidad')}</p>

                    {/* Botón de "Nuevo chat" */}
                    <button
                        onClick={handleNewChat}
                        style={{
                            marginTop: '2rem',
                            marginBottom: '1rem',
                            padding: '0.8rem 1.25rem',
                            background: darkMode ? 'rgba(255,255,255,0.1)' : '#fff',
                            color: darkMode ? '#fff' : primaryColor,
                            borderRadius: '0.75rem',
                            border: `1px solid ${darkMode ? '#4a5568' : primaryColor}`,
                            fontWeight: 600,
                            cursor: 'pointer',
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem',
                            transition: 'all 0.2s ease',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 2px 5px rgba(0,0,0,0.05)'; }}
                    >
                        <Sparkles size={18} />
                        {t('New chat') || 'New chat'}
                    </button>
                    
                    <div
                        style={{
                            flex: 1,
                            display: 'flex',
                            flexDirection: 'column',
                            marginTop: '2rem',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h4 style={{ fontSize: '1rem', fontWeight: 700 }}>Ciro Pro Tools</h4>
                            <Link
                                href="/dashboard/ciro/protools"
                                style={{
                                    fontSize: '0.875rem',
                                    textDecoration: isHoveringProTools ? 'underline' : 'none',
                                    cursor: 'pointer',
                                    opacity: isHoveringProTools ? 1 : 0.8,
                                    transition: 'opacity 0.2s ease',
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
                        <div
                            style={{
                                flex: 1,
                                overflowY: 'auto',
                                paddingRight: '0.5rem',
                                scrollbarWidth: 'thin',
                                scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
                            }}
                        >
                            <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.75rem' }}>{t('Conversaciones guardadas')}</h4>
                            <ul style={{ listStyle: 'none', padding: 0 }}>
                                {isSessionLoading ? (
                                    <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                                        Cargando historial...
                                    </p>
                                ) : (
                                    chatSessions.length > 0 ? (
                                        chatSessions.map((item) => (
                                            <li key={item.id} style={{ marginBottom: '0.75rem', position: 'relative' }}>
                                                <button
                                                    onClick={() => loadChatSession(item.id)}
                                                    style={{
                                                        display: 'block',
                                                        width: '100%',
                                                        textAlign: 'left',
                                                        padding: '0.6rem 0.75rem',
                                                        paddingRight: '3rem',
                                                        background: 'none',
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
                                                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                                                >
                                                    {item.summary}
                                                </button>
                                                <button
                                                    onClick={() => onDeleteSession(item.id)}
                                                    style={{
                                                        position: 'absolute',
                                                        right: '1rem',
                                                        top: '50%',
                                                        transform: 'translateY(-50%)',
                                                        background: 'none',
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        color: darkMode ? '#A0A0A0' : '#6B7280',
                                                        transition: 'color 0.2s ease',
                                                        zIndex: 10,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                    }}
                                                    onMouseEnter={(e) => { e.currentTarget.style.color = '#ff6b6b'; }}
                                                    onMouseLeave={(e) => { e.currentTarget.style.color = darkMode ? '#A0A0A0' : '#6B7280'; }}
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </li>
                                        ))
                                    ) : (
                                        <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                                            {t('No hay conversaciones guardadas.') || 'No chat history.'}
                                        </p>
                                    )
                                )}
                            </ul>
                        </div>
                    </div>
                </>
            )}
            {/* Contenido contraído */}
            {!isExpanded && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <ImageNext src={CiroImage} alt="Ciro Avatar" width={32} height={32} style={{ filter: 'grayscale(1)', opacity: 0.7 }} />
                    <span style={{ fontSize: '0.75rem', marginTop: '0.5rem', opacity: 0.5, writingMode: 'vertical-lr', textOrientation: 'mixed', transform: 'rotate(180deg)' }}>Ciro</span>
                </div>
            )}
        </aside>
    );
};

export default CiroSidebar;