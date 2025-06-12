'use client';

import { useEffect, useState, forwardRef, useImperativeHandle } from 'react';
import { FileText, Link, File, Trash2, Loader2, LightbulbOff } from 'lucide-react';
import { BrainItem } from '@/lib/db/schema';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

import {
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';

import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import { CSS } from '@dnd-kit/utilities';
import { motion, AnimatePresence } from 'framer-motion';

// DEFINICIÓN DE filterOptions MOVIDA FUERA DEL COMPONENTE para accesibilidad
const filterOptions = ['all', 'text', 'link', 'file'] as const;
type FilterType = (typeof filterOptions)[number];

// Define colors for better synergy (ensure these are imported or consistent with parent)
const primaryPurple = '#5C2D91';
const primaryBlue = '#1E88E5';
const textColorLight = '#ffffff';
const textColorDark = '#222222';
const subtleGrayLight = '#E0E0E0';
const subtleGrayDark = '#444444';
const textMutedLight = '#888888';
const textMutedDark = '#AAAAAA';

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

  const sensors = useSensors(useSensor(MouseSensor), useSensor(TouchSensor));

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
      // Podrías añadir un estado de error en la UI aquí si lo necesitas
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
    // Captura el estado actual de los ítems para una posible reversión optimista
    const originalItems = items;
    // Optimistic UI update: Elimina el ítem de la UI inmediatamente
    setItems(prev => prev.filter(i => i.id !== id));
    // Notifica que un ítem ha sido eliminado (ej. para actualizar un contador)
    if (onItemDeleted) onItemDeleted();

    try {
      const res = await fetch(`/api/brain/${id}`, { method: 'DELETE' });

      if (!res.ok) {
        // Si la solicitud falla, revertir la UI a su estado original
        console.error('❌ Error al eliminar el ítem con status:', res.status);
        setItems(originalItems); // Revertir a la instantánea original
        // Podrías también re-llamar a onItemDeleted si este callback solo debe ocurrir en éxito.
        // Pero dado que se pide que 'verifique que se esté haciendo bien el fetch al eliminar',
        // y el patrón es optimista, la reversión es clave.
        alert('Hubo un error al eliminar el elemento. Por favor, inténtalo de nuevo.'); // Notificación al usuario
      } else {
        console.log('✅ Ítem eliminado correctamente del backend:', id);
        // No necesitamos hacer nada más aquí, ya que la UI se actualizó optimísticamente
      }
    } catch (error) {
      console.error('❌ Error en la red o desconocido al eliminar el ítem:', error);
      setItems(originalItems); // Revertir la UI en caso de error de red
      alert('Error de conexión al eliminar el elemento. Por favor, revisa tu conexión.'); // Notificación al usuario
    }
  };


  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = items.findIndex(item => item.id === active.id);
    const newIndex = items.findIndex(item => item.id === over.id);

    // Captura los ítems originales antes de la reordenación optimista
    const originalItems = items;
    const reordered = arrayMove(items, oldIndex, newIndex);
    setItems(reordered); // Actualiza la UI optimísticamente

    const payload = reordered.map((item, index) => ({
      id: item.id,
      position: index,
    }));

    try {
      const response = await fetch('/api/brain/reorder', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: payload }),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      await response.json(); // Consumir la respuesta
      console.log('✅ Reordenación exitosa.');
    } catch (error) {
      console.error('❌ Falló la reordenación de ítems:', error);
      setItems(originalItems); // Revertir la UI si la reordenación falla en el backend
      alert('Hubo un error al reordenar los elementos. Por favor, inténtalo de nuevo.'); // Notificación al usuario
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
          // Custom scrollbar properties passed via inline style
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
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={filteredItems.map(i => i.id)} strategy={verticalListSortingStrategy}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <AnimatePresence>
                  {filteredItems.map(item => (
                    <SortableItem key={item.id} item={item} onDelete={handleDelete} darkMode={darkMode} />
                  ))}
                </AnimatePresence>
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </>
  );
});

export default KnowledgeList;

function SortableItem({ item, onDelete, darkMode }: { item: BrainItem; onDelete: (id: string) => void; darkMode: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: item.id });

  const itemBackgroundColor = darkMode ? '#3A3A3C' : '#fcfcfc';
  const itemTextColor = darkMode ? '#E0E0E0' : '#333333';
  const iconColor = darkMode ? '#B0B0B0' : '#666666';

  return (
    <motion.div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        padding: '1.2rem 1.5rem',
        borderRadius: '1.25rem',
        background: itemBackgroundColor,
        color: itemTextColor,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        cursor: 'default',
        boxShadow: darkMode ? '0 2px 10px rgba(0,0,0,0.3)' : '0 2px 10px rgba(0,0,0,0.05)',
        border: darkMode ? '1px solid rgba(255,255,255,0.05)' : '1px solid #EDEDED',
        position: 'relative',
      }}
      {...attributes}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      layout
      whileHover={{
        boxShadow: darkMode ? '0 4px 12px rgba(0,0,0,0.4)' : '0 4px 12px rgba(0,0,0,0.08)',
        scale: 1.005,
      }}
    >
      {/* Visual drag handle dots */}
      <div
        style={{
          position: 'absolute',
          left: '0.75rem',
          top: '50%',
          transform: 'translateY(-50%)',
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
          opacity: 0.4,
          cursor: 'grab',
        }}
        {...listeners}
      >
        <span style={{ width: '4px', height: '4px', borderRadius: '50%', background: iconColor }}></span>
        <span style={{ width: '4px', height: '4px', borderRadius: '50%', background: iconColor }}></span>
        <span style={{ width: '4px', height: '4px', borderRadius: '50%', background: iconColor }}></span>
      </div>

      <div
        style={{
          display: 'flex',
          gap: '1rem',
          alignItems: 'center',
          marginLeft: '1.5rem', // Offset para el handle de arrastre
          flexGrow: 1, // Permite que este div ocupe el espacio disponible
          minWidth: 0, // CRUCIAL para que el ellipsis funcione correctamente dentro de un flex item
        }}
      >
        {item.type === 'text' && <FileText size={20} color={iconColor} />}
        {item.type === 'link' && <Link size={20} color={iconColor} />}
        {item.type === 'file' && <File size={20} color={iconColor} />}
        <span
          title={item.title || item.content}
          style={{
            fontSize: '1rem',
            maxWidth: '100%', // El span ahora puede usar el 100% del espacio disponible de su padre (que es flexGrow:1)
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

      {/* Botón de eliminar */}
      <button
        onClick={() => {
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
          color: darkMode ? '#A0A0A0' : '#888888',
          transition: 'color 0.2s ease, transform 0.2s ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.color = '#EF4444';
          e.currentTarget.style.transform = 'scale(1.1)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.color = darkMode ? '#A0A0A0' : '#888888';
          e.currentTarget.style.transform = 'scale(1)';
        }}
      >
        <Trash2 size={18} />
      </button>
    </motion.div>
  );
}