'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; 
import { useDarkMode } from '@/context/DarkModeContext';
import {
  MapPin,
  Users,
  Info,
  Clock,
  AlignLeft,
  ChevronDown,
  XCircle,
  Calendar as LucideCalendar,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

// Interfaz para los detalles del evento tal como los devuelve tu API interna
interface ActionDetails {
  event_id: string;
  event_summary: string;
  event_start: string; // Formato ISO 8601
  event_end: string; // Formato ISO 8601
  event_url?: string; // URL para ver el evento en Google Calendar
}

// Interfaz para los argumentos iniciales que el LLM usó para la herramienta
interface InitialArgs {
  summary: string;
  start_time: string;
  end_time: string;
  description?: string;
  location?: string;
  attendees?: string[];
}

// Interfaz de propiedades para el componente CalendarEventModal
interface CalendarEventModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string; // Asegúrate de pasar 't'
}

export default function CalendarEventModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
  t,
}: CalendarEventModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const currentLocale = 'es';

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    // Colores replicados: Morado en Dark Mode, Azul en Light Mode
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5'; 
    // ==========================================


  const [editedSummary, setEditedSummary] = useState(initialArgs?.summary || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');
  const [editedLocation, setEditedLocation] = useState(initialArgs?.location || '');
  
  const [editedAttendees, setEditedAttendees] = useState(initialArgs?.attendees?.join(', ') || ''); 

  const [editedStartTime, setEditedStartTime] = useState(initialArgs?.start_time ? initialArgs.start_time.substring(0, 16) : '');
  const [editedEndTime, setEditedEndTime] = useState(initialArgs?.end_time ? initialArgs.end_time.substring(0, 16) : '');

  useEffect(() => {
    if (initialArgs) {
      setEditedSummary(initialArgs.summary || '');
      setEditedDescription(initialArgs.description || '');
      setEditedLocation(initialArgs.location || '');
      setEditedAttendees(initialArgs.attendees?.join(', ') || '');
      setEditedStartTime(initialArgs.start_time ? initialArgs.start_time.substring(0, 16) : '');
      setEditedEndTime(initialArgs.end_time ? initialArgs.end_time.substring(0, 16) : '');
    }
  }, [initialArgs]);

  const formatDisplayDate = (isoString: string) => {
    try {
      const date = new Date(isoString);
      const options: Intl.DateTimeFormatOptions = {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false, // Formato 24 horas
      };
      return date.toLocaleString(currentLocale, options).replace(',', '');
    } catch (e) {
      console.error("Error al formatear fecha para display:", isoString, e);
      return isoString; // Devuelve el string original si falla
    }
  };


  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      summary: editedSummary,
      // Convertir de YYYY-MM-DDTHH:MM a ISO 8601 completo añadiendo segundos y Z
      start_time: editedStartTime ? `${editedStartTime}:00.000Z` : '',
      end_time: editedEndTime ? `${editedEndTime}:00.000Z` : '',
      description: editedDescription,
      location: editedLocation,
      // Los asistentes se envían como un array vacío ya que el campo fue eliminado del formulario
      attendees: initialArgs?.attendees || [], 
    };
    onConfirm(modifiedArgs);
  };


  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        {/* Botón de cerrar el modal */}
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        {/* 🚨 Encabezado del modal MODIFICADO PARA CENTRADO ELEGANTE Y TAMAÑO MAYOR 🚨 */}
        <div 
            className={styles.modalHeader} 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', // Apilar verticalmente icono y título
                alignItems: 'center', // Centrado horizontal
                justifyContent: 'center', 
                textAlign: 'center',
                paddingBottom: '1rem', // Añadir padding inferior para separación sutil
            }}
        >
          <Image 
            src="/logos/calendar.png" 
            alt={t('calendarIconAltText') || 'Icono de Calendario'} 
            width={48} // 👈 Aumentado a 48px
            height={48} // 👈 Aumentado a 48px
            className={styles.headerIcon} 
            // Para una colocación más elegante, podemos añadir un margen inferior al icono si el CSS original no lo tiene
            style={{ marginBottom: '0.5rem' }} 
          />
          <h2 className={styles.modalTitle}>{t('Crear evento')}</h2>
        </div>

        {/* Sección del formulario con los campos editables */}
        <div className={styles.formSection}>
          {/* Campo para el resumen del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <LucideCalendar size={16} /> {t('Título')} 
            </span>
            <input type="text" value={editedSummary} onChange={(e) => setEditedSummary(e.target.value)} className={styles.inputField} />
          </label>

          {/* Wrapper para los campos de fecha/hora (siempre apilados verticalmente) */}
          <div className={styles.dateTimeFieldsWrapper}>
            {/* Campo de inicio del evento - Vuelve a input type="datetime-local" */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('Fecha de incio')}
              </span>
              <input type="datetime-local" value={editedStartTime} onChange={(e) => setEditedStartTime(e.target.value)} className={styles.inputField} />
            </label>

            {/* Campo de fin del evento - Vuelve a input type="datetime-local" */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('Fecha de fin')}
              </span>
              <input type="datetime-local" value={editedEndTime} onChange={(e) => setEditedEndTime(e.target.value)} className={styles.inputField} />
            </label>
          </div>

          {/* Campo para la ubicación del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MapPin size={16} /> {t('Localización')}
            </span>
            <input type="text" value={editedLocation} onChange={(e) => setEditedLocation(e.target.value)} className={styles.inputField} />
          </label>

          {/* Campo para la descripción del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AlignLeft size={16} /> {t('Descripción')}
            </span>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={3} className={styles.inputField} />
          </label>

          {/* Sección de detalles originales, colapsable */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('Detalles') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p>
                <strong>{t('calendarEventModal.originalSummary')}:</strong> {actionDetails.event_summary}
              </p>
              <p>
                <strong>{t('calendarEventModal.originalStartTime')}:</strong> {formatDisplayDate(actionDetails.event_start)}
              </p>
              <p>
                <strong>{t('calendarEventModal.originalEndTime')}:</strong> {formatDisplayDate(actionDetails.event_end)}
              </p>
              {actionDetails.event_url && (
                <p>
                  <a href={actionDetails.event_url} target="_blank" rel="noopener noreferrer" className={styles.viewInCalendarLink}>
                    {t('common.viewInCalendar')}
                  </a>
                </p>
              )}
            </div>
          </details>
        </div>

        {/* Sección de acciones del modal (botones) MODIFICADA CON ESTILOS INLINE */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', // Apilados verticalmente (como en Card5)
                justifyContent: 'center', 
                gap: '1rem', // Espacio de 1rem entre botones
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            {/* BOTÓN PRIMARIO: CONFIRM (Como SAVE) */}
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: saveButtonColor, // Color primario (Morado/Azul)
                    color: '#ffffff', // Texto siempre blanco
                    border: 'none',
                    borderRadius: '0.5rem', // Esquinas suaves
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                {t('Confirmar')}
            </button>

            {/* BOTÓN SECUNDARIO: CANCEL (Como SKIP) */}
            <button
                onClick={onCancel}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: 'transparent', // Fondo transparente
                    color: textColor, // Color de texto dinámico
                    border: 'none',
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                }}
            >
                {t('Cancelar')}
            </button>
        </div>
      </div>

    </div>
  );
}