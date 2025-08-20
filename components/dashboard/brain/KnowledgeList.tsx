'use client';

import { useEffect, useState, forwardRef, useImperativeHandle } from 'react';
import { FileText, Link, File, Trash2, Loader2, LightbulbOff, X } from 'lucide-react';
import { BrainItem } from '@/lib/db/schema';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

import { motion, AnimatePresence } from 'framer-motion';

// Definición de colores movida fuera del componente para accesibilidad global
const primaryPurple = '#5C2D91';
const primaryBlue = '#1E88E5';
const textColorLight = '#ffffff';
const textColorDark = '#222222';
const subtleGrayLight = '#E0E0E0';
const subtleGrayDark = '#444444';
const textMutedLight = '#888888';
const textMutedDark = '#AAAAAA';

// Componente Pop-up
function ItemPopup({ isOpen, onClose, item, darkMode, onSave }: { isOpen: boolean; onClose: () => void; item: BrainItem | null; darkMode: boolean; onSave: (updatedItem: BrainItem) => Promise<void> }) {
    if (!isOpen || !item) return null;

    const [localTitle, setLocalTitle] = useState(item.title || '');
    const [localContent, setLocalContent] = useState(item.content || '');
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (item) {
            setLocalTitle(item.title || '');
            setLocalContent(item.content || '');
        }
    }, [item]);

    const handleSave = async () => {
        setIsSaving(true);
        const updatedItem = { ...item, title: localTitle, content: localContent };
        try {
            await onSave(updatedItem);
            onClose();
        } catch (error) {
            console.error('Error al guardar el ítem:', error);
            alert('Hubo un error al guardar los cambios. Inténtalo de nuevo.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.7)',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                zIndex: 1000,
                padding: '1rem',
            }}
            onClick={onClose}
        >
            <motion.div
                initial={{ scale: 0.9, y: 50, opacity: 0 }}
                animate={{ scale: 1, y: 0, opacity: 1 }}
                exit={{ scale: 0.9, y: 50, opacity: 0 }}
                transition={{ type: 'spring', damping: 20, stiffness: 300 }}
                style={{
                    background: darkMode ? '#1A1A1A' : '#ffffff',
                    color: darkMode ? '#E0E0E0' : '#333333',
                    padding: '2rem',
                    borderRadius: '1rem',
                    boxShadow: darkMode ? '0 8px 30px rgba(0,0,0,0.6)' : '0 8px 30px rgba(0,0,0,0.2)',
                    maxWidth: '600px',
                    width: '100%',
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    maxHeight: '80vh',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    onClick={onClose}
                    style={{
                        position: 'absolute',
                        top: '1rem',
                        right: '1rem',
                        background: 'none',
                        border: 'none',
                        color: darkMode ? '#888' : '#aaa',
                        cursor: 'pointer',
                        transition: 'color 0.2s ease',
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.color = darkMode ? '#fff' : '#000'}
                    onMouseLeave={(e) => e.currentTarget.style.color = darkMode ? '#888' : '#aaa'}
                >
                    <X size={24} />
                </button>
                <h3 style={{ fontSize: '1.5rem', fontWeight: 600, marginBottom: '1rem', wordWrap: 'break-word' }}>
                    {item.type === 'link' && (
                        <span style={{ marginRight: '0.5rem', color: darkMode ? '#E0E0E0' : '#666666' }}>🔗</span>
                    )}
                    <input
                        type="text"
                        value={localTitle}
                        onChange={(e) => setLocalTitle(e.target.value)}
                        style={{
                            width: '100%',
                            background: 'transparent',
                            border: `1px solid ${darkMode ? '#333' : '#eee'}`,
                            borderRadius: '0.5rem',
                            padding: '0.5rem',
                            color: darkMode ? '#E0E0E0' : '#333333',
                        }}
                    />
                </h3>
                <div style={{ flexGrow: 1, overflowY: 'auto', paddingRight: '1rem', wordWrap: 'break-word', whiteSpace: 'pre-wrap' }}>
                    <textarea
                        value={localContent}
                        onChange={(e) => setLocalContent(e.target.value)}
                        style={{
                            width: '100%',
                            height: '100%',
                            minHeight: '200px',
                            background: 'transparent',
                            border: `1px solid ${darkMode ? '#333' : '#eee'}`,
                            borderRadius: '0.5rem',
                            padding: '0.5rem',
                            color: darkMode ? '#E0E0E0' : '#333333',
                            resize: 'vertical',
                        }}
                    />
                </div>
                <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                    <button
                        onClick={handleSave}
                        disabled={isSaving}
                        style={{
                            padding: '0.75rem 1.5rem',
                            borderRadius: '9999px',
                            background: darkMode ? '#8B5CF6' : '#5C2D91',
                            color: '#ffffff',
                            border: 'none',
                            cursor: 'pointer',
                            fontWeight: 600,
                            opacity: isSaving ? 0.7 : 1,
                            transition: 'opacity 0.2s',
                        }}
                    >
                        {isSaving ? 'Guardando...' : 'Guardar cambios'}
                    </button>
                </div>
            </motion.div>
        </motion.div>
    );
}

// DEFINICIÓN DE filterOptions movida fuera del componente para accesibilidad
const filterOptions = ['all', 'text', 'link', 'file'] as const;
type FilterType = (typeof filterOptions)[number];


const KnowledgeList = forwardRef(function KnowledgeList(
    {
        storeKey,
        userId,
        onItemDeleted,
    }: {
        storeKey: 'purple' | 'blue';
        userId: string;
        onItemDeleted?: () => void;
    },
    ref
) {
    const { darkMode } = useDarkMode();
    const { t } = useLanguage();

    const [items, setItems] = useState<BrainItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<FilterType>('all');
    const [selectedItem, setSelectedItem] = useState<BrainItem | null>(null);
    const [isPopupOpen, setIsPopupOpen] = useState(false);

    const fetchData = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/brain?storeKey=${storeKey}&userId=${userId}`);
            if (!res.ok) {
                throw new Error(`HTTP error! status: ${res.status}`);
            }
            const data = await res.json();
            if (data.items) {
                const ordered = [...data.items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
                setItems(ordered);
            } else {
                setItems([]);
            }
        } catch (error) {
            console.error('Error fetching knowledge items:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, [storeKey, userId]);

    useImperativeHandle(ref, () => ({
        refetch: fetchData,
    }));

    const handleDelete = async (id: string) => {
        const originalItems = items;
        setItems(prev => prev.filter(i => i.id !== id));
        try {
            const res = await fetch(`/api/brain/${id}`, { method: 'DELETE' });
            if (!res.ok) {
                console.error('❌ Error al eliminar el ítem con status:', res.status);
                setItems(originalItems);
                alert('Hubo un error al eliminar el elemento. Por favor, inténtalo de nuevo.');
            } else {
                console.log('✅ Ítem eliminado correctamente del backend:', id);
                await fetchData();
                if (onItemDeleted) onItemDeleted();
            }
        } catch (error) {
            console.error('❌ Error en la red o desconocido al eliminar el ítem:', error);
            setItems(originalItems);
            alert('Error de conexión al eliminar el elemento. Por favor, revisa tu conexión.');
        }
    };

    const handleItemClick = (item: BrainItem) => {
        setSelectedItem(item);
        setIsPopupOpen(true);
    };

    const handleSaveItem = async (updatedItem: BrainItem) => {
        const { id, title, content } = updatedItem;
        const originalItems = items;
        setItems(prevItems => prevItems.map(item => item.id === id ? updatedItem : item));

        try {
            const res = await fetch(`/api/brain/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title, content }),
            });

            if (!res.ok) {
                console.error('❌ Error al actualizar el ítem con status:', res.status);
                setItems(originalItems);
                throw new Error('No se pudo guardar la información.');
            }

            console.log('✅ Ítem actualizado correctamente en el backend:', id);
        } catch (error) {
            console.error('❌ Error al guardar en la red:', error);
            setItems(originalItems);
            throw error;
        }
    };

    const filteredItems = filter === 'all' ? items : items.filter(i => i.type === filter);

    return (
        <>
            {/* Filtros */}
            <div
                style={{
                    display: 'flex',
                    gap: '0.75rem',
                    marginBottom: '1.5rem',
                    justifyContent: 'center',
                    flexWrap: 'wrap',
                }}
            >
                {filterOptions.map(option => (
                    <button
                        key={option}
                        onClick={() => setFilter(option)}
                        style={{
                            padding: '0.6rem 1.2rem',
                            borderRadius: '9999px',
                            border: `1px solid ${darkMode ? (filter === option ? 'transparent' : subtleGrayDark) : (filter === option ? 'transparent' : '#D0D0D0')}`,
                            backgroundColor:
                                filter === option
                                    ? darkMode
                                        ? subtleGrayLight
                                        : primaryPurple
                                    : darkMode
                                        ? '#282828'
                                        : '#ffffff',
                            color:
                                filter === option
                                    ? darkMode
                                        ? textColorDark
                                        : textColorLight
                                    : darkMode
                                        ? textMutedDark
                                        : textMutedLight,
                            fontWeight: 500,
                            cursor: 'pointer',
                            transition: 'all 0.3s ease',
                            boxShadow: filter === option
                                ? (darkMode ? '0 2px 8px rgba(255,255,255,0.08)' : '0 2px 8px rgba(0,0,0,0.08)')
                                : 'none',
                        }}
                        onMouseEnter={(e) => {
                            if (filter !== option) {
                                e.currentTarget.style.opacity = '0.9';
                                e.currentTarget.style.transform = 'scale(1.02)';
                            }
                        }}
                        onMouseLeave={(e) => {
                            if (filter !== option) {
                                e.currentTarget.style.opacity = '1';
                                e.currentTarget.style.transform = 'scale(1)';
                            }
                        }}
                    >
                        {option === 'all' ? t('knowledgeList.filterAll') : t(`knowledgeList.filter${option.charAt(0).toUpperCase() + option.slice(1)}`)}
                    </button>
                ))}
            </div>

            {/* Contenedor elegante y fijo */}
            <div
                style={{
                    borderRadius: '1.75rem',
                    boxShadow: darkMode
                        ? '0 6px 20px rgba(0, 0, 0, 0.4)'
                        : '0 6px 20px rgba(0, 0, 0, 0.06)',
                    background: darkMode ? '#282828' : '#ffffff',
                    padding: '1.5rem',
                    height: '260px',
                    overflowY: 'auto',
                    margin: '0 auto',
                    width: '100%',
                    maxWidth: '860px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                    // @ts-ignore
                    '--scrollbar-thumb-color': darkMode ? '#555' : '#ccc',
                    '--scrollbar-track-color': 'transparent',
                    '--scrollbar-width': '6px',
                    WebkitOverflowScrolling: 'touch',
                }}
            >
                {/* style jsx block for scrollbar styling */}
                <style jsx>{`
                    div::-webkit-scrollbar {
                        width: var(--scrollbar-width);
                    }
                    div::-webkit-scrollbar-track {
                        background: var(--scrollbar-track-color);
                        border-radius: 10px;
                    }
                    div::-webkit-scrollbar-thumb {
                        background-color: var(--scrollbar-thumb-color);
                        border-radius: 10px;
                        border: 2px solid transparent;
                    }
                    div::-webkit-scrollbar-thumb:hover {
                        background-color: ${darkMode ? '#777' : '#999'};
                    }
                `}</style>
                {loading ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: darkMode ? textMutedDark : textMutedLight }}>
                        <Loader2 size={32} className="animate-spin" />
                        <p style={{ textAlign: 'center', marginTop: '1rem' }}>
                            {t('knowledgeList.loading')}
                        </p>
                    </div>
                ) : filteredItems.length === 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: darkMode ? textMutedDark : textMutedLight }}>
                        <LightbulbOff size={32} />
                        <p style={{ textAlign: 'center', marginTop: '1rem' }}>
                            {t('knowledgeList.noKnowledge')}
                        </p>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        <AnimatePresence>
                            {filteredItems.map(item => (
                                <StoreableItem key={item.id} item={item} onDelete={handleDelete} darkMode={darkMode} onClick={handleItemClick} />
                            ))}
                        </AnimatePresence>
                    </div>
                )}
            </div>
            <AnimatePresence>
                {isPopupOpen && (
                    <ItemPopup
                        isOpen={isPopupOpen}
                        onClose={() => setIsPopupOpen(false)}
                        item={selectedItem}
                        darkMode={darkMode}
                        onSave={handleSaveItem}
                    />
                )}
            </AnimatePresence>
        </>
    );
});

export default KnowledgeList;

function StoreableItem({ item, onDelete, darkMode, onClick }: { item: BrainItem; onDelete: (id: string) => void; darkMode: boolean; onClick: (item: BrainItem) => void; }) {
    const itemBackgroundColor = darkMode ? '#3A3A3C' : '#fcfcfc';
    const itemTextColor = darkMode ? '#E0E0E0' : '#333333';
    const iconColor = darkMode ? '#B0B0B0' : '#666666';

    const [isHovered, setIsHovered] = useState(false);

    return (
        <motion.div
            onClick={() => onClick(item)}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            style={{
                padding: '1.2rem 1.5rem',
                borderRadius: '1.25rem',
                background: itemBackgroundColor,
                color: itemTextColor,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                cursor: 'pointer',
                boxShadow: darkMode ? '0 2px 10px rgba(0,0,0,0.3)' : '0 2px 10px rgba(0,0,0,0.05)',
                border: darkMode ? '1px solid rgba(255,255,255,0.05)' : '1px solid #EDEDED',
                position: 'relative',
                width: '100%',
                textAlign: 'left',
            }}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            layout
            whileHover={{
                boxShadow: darkMode ? '0 4px 12px rgba(0,0,0,0.4)' : '0 4px 12px rgba(0,0,0,0.08)',
                scale: 1.005,
            }}
        >
            <div
                style={{
                    display: 'flex',
                    gap: '1rem',
                    alignItems: 'center',
                    flexGrow: 1,
                    minWidth: 0,
                }}
            >
                {item.type === 'text' && <FileText size={20} color={iconColor} />}
                {item.type === 'link' && <Link size={20} color={iconColor} />}
                {item.type === 'file' && <File size={20} color={iconColor} />}
                <span
                    title={item.title || item.content}
                    style={{
                        fontSize: '1rem',
                        maxWidth: '100%',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'inline-block',
                        verticalAlign: 'middle',
                        fontWeight: 500,
                    }}
                >
                    {item.title || item.content}
                </span>
            </div>

            <button
                onClick={(e) => {
                    e.stopPropagation();
                    console.log('🗑️ Delete button clicked:', item.id);
                    onDelete(item.id);
                }}
                style={{
                    cursor: 'pointer',
                    background: 'transparent',
                    border: 'none',
                    padding: '0.4rem',
                    display: 'flex',
                    alignItems: 'center',
                    color: isHovered ? '#EF4444' : (darkMode ? '#A0A0A0' : '#888888'),
                    transition: 'color 0.2s ease, transform 0.2s ease',
                    transform: isHovered ? 'scale(1.1)' : 'scale(1)',
                }}
            >
                <Trash2 size={18} />
            </button>
        </motion.div>
    );
}