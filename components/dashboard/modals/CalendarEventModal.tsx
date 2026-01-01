'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Image from 'next/image'; 
import { useDarkMode } from '@/context/DarkModeContext';
import AppleTimePicker from '@/components/dashboard/modals/AppleTimePicker'; // Importación del selector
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

  // LOGICA DE ERROR: Detecta si la fecha de fin es anterior a la de inicio
  const isDateError = !!(editedStartTime && editedEndTime && new Date(editedEndTime) < new Date(editedStartTime));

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

  /**
   * MEMORIZACIÓN DE SETTERS:
   * Evita que los selectores de Apple causen renders infinitos
   */
  const handleStartTimeChange = useCallback((time: string) => {
    setEditedStartTime(prev => {
      const datePart = prev.split('T')[0] || new Date().toISOString().split('T')[0];
      const newVal = `${datePart}T${time}`;
      return prev === newVal ? prev : newVal;
    });
  }, []);

  const handleEndTimeChange = useCallback((time: string) => {
    setEditedEndTime(prev => {
      const datePart = prev.split('T')[0] || new Date().toISOString().split('T')[0];
      const newVal = `${datePart}T${time}`;
      return prev === newVal ? prev : newVal;
    });
  }, []);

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
    let finalStartTime = editedStartTime;
    let finalEndTime = editedEndTime;

    // AUTO-CORRECCIÓN: Si el usuario confirma con error, ponemos +1 hora automáticamente
    if (isDateError) {
      const startDate = new Date(editedStartTime);
      const correctedEndDate = new Date(startDate.getTime() + (60 * 60 * 1000));
      finalEndTime = correctedEndDate.toISOString().substring(0, 16);
    }

    const modifiedArgs: InitialArgs = {
      summary: editedSummary,
      // Convertir de YYYY-MM-DDTHH:MM a ISO 8601 completo añadiendo segundos y Z
      start_time: finalStartTime ? `${finalStartTime}:00.000Z` : '',
      end_time: finalEndTime ? `${finalEndTime}:00.000Z` : '',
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

        {/* Encabezado del modal */}
        <div 
            className={styles.modalHeader} 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', 
                alignItems: 'center', 
                justifyContent: 'center', 
                textAlign: 'center',
                paddingBottom: '1rem', 
            }}
        >
          <Image 
            src="/logos/calendar.png" 
            alt={t('calendarIconAltText') || 'Icono de Calendario'} 
            width={48} 
            height={48} 
            className={styles.headerIcon} 
            style={{ marginBottom: '0.5rem' }} 
          />
          <h2 className={styles.modalTitle}>{t('Crear evento')}</h2>
        </div>

        {/* Sección del formulario */}
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <LucideCalendar size={16} /> {t('Título')} 
            </span>
            <input type="text" value={editedSummary} onChange={(e) => setEditedSummary(e.target.value)} className={styles.inputField} />
          </label>

          {/* Wrapper para los campos de fecha/hora con Apple Selectors integrados */}
          <div className={styles.dateTimeFieldsWrapper}>
            <div style={{ marginBottom: '1.5rem' }}>
                <label className={styles.formLabel}>
                <span className={styles.labelTitle}>
                    <Clock size={16} /> {t('Fecha de incio')}
                </span>
                <input type="datetime-local" value={editedStartTime} onChange={(e) => setEditedStartTime(e.target.value)} className={styles.inputField} />
                </label>
                <div style={{ marginTop: '0.5rem' }}>
                    <AppleTimePicker onChange={handleStartTimeChange} />
                </div>
            </div>

            <div style={{ marginBottom: '1.5rem' }}>
                <label className={styles.formLabel}>
                <span className={styles.labelTitle}>
                    <Clock size={16} /> {t('Fecha de fin')}
                </span>
                <input 
                  type="datetime-local" 
                  value={editedEndTime} 
                  onChange={(e) => setEditedEndTime(e.target.value)} 
                  className={`${styles.inputField} ${isDateError ? styles.inputError : ''}`} 
                />
                </label>
                <div style={{ marginTop: '0.5rem' }}>
                    {/* El selector se pondrá rojo y vibrará si isDateError es true */}
                    <AppleTimePicker 
                      onChange={handleEndTimeChange} 
                      isInvalid={isDateError}
                    />
                </div>
                {isDateError && (
                  <p style={{ color: 'var(--color-danger)', fontSize: '10px', marginTop: '4px', fontWeight: 'bold', textAlign: 'center' }}>
                    {t('La fecha de fin debe ser posterior')}
                  </p>
                )}
            </div>
          </div>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MapPin size={16} /> {t('Localización')}
            </span>
            <input type="text" value={editedLocation} onChange={(e) => setEditedLocation(e.target.value)} className={styles.inputField} />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AlignLeft size={16} /> {t('Descripción')}
            </span>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={3} className={styles.inputField} />
          </label>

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

        {/* Sección de acciones del modal */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', 
                justifyContent: 'center', 
                gap: '1rem', 
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: saveButtonColor, 
                    color: '#ffffff', 
                    border: 'none',
                    borderRadius: '0.5rem', 
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 'bold'
                }}
            >
                {t('Confirmar')}
            </button>

            <button
                onClick={onCancel}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: 'transparent', 
                    color: textColor, 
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