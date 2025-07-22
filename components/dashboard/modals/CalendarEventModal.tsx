import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  Calendar as CalendarIcon,
  MapPin,
  Users,
  Info,
  Clock,
  AlignLeft,
  ChevronDown,
  XCircle,
} from 'lucide-react'; // Ya no necesitamos 'Edit' si no hay picker personalizado
import styles from '@/styles/modals/CalendarEventModal.module.css';

// ⭐⭐⭐ CAMBIO QUIRÚRGICO: ELIMINAMOS LA IMPORTACIÓN DE next/dynamic y react-mobile-datepicker ⭐⭐⭐
// import dynamic from 'next/dynamic';
// const DatePicker = dynamic(() => import('react-mobile-datepicker'), { ... });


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
  const currentLocale = 'es'; // Se mantiene 'es' para toLocaleString y asegurar que funcione


  const [editedSummary, setEditedSummary] = useState(initialArgs?.summary || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');
  const [editedLocation, setEditedLocation] = useState(initialArgs?.location || '');
  const [editedAttendees, setEditedAttendees] = useState(initialArgs?.attendees?.join(', ') || '');

  // ⭐⭐⭐ CAMBIO QUIRÚRGICO: VOLVEMOS A STRINGS PARA DATETIME-LOCAL INPUT ⭐⭐⭐
  const [editedStartTime, setEditedStartTime] = useState(initialArgs?.start_time ? initialArgs.start_time.substring(0, 16) : '');
  const [editedEndTime, setEditedEndTime] = useState(initialArgs?.end_time ? initialArgs.end_time.substring(0, 16) : '');


  // ⭐⭐⭐ CAMBIO QUIRÚRGICO: ELIMINAMOS showStartPicker y showEndPicker ⭐⭐⭐
  // const [showStartPicker, setShowStartPicker] = useState(false);
  // const [showEndPicker, setShowEndPicker] = useState(false);

  useEffect(() => {
    if (initialArgs) {
      setEditedSummary(initialArgs.summary || '');
      setEditedDescription(initialArgs.description || '');
      setEditedLocation(initialArgs.location || '');
      setEditedAttendees(initialArgs.attendees?.join(', ') || '');
      // Asegúrate de que las fechas estén en formato YYYY-MM-DDTHH:MM para datetime-local
      setEditedStartTime(initialArgs.start_time ? initialArgs.start_time.substring(0, 16) : '');
      setEditedEndTime(initialArgs.end_time ? initialArgs.end_time.substring(0, 16) : '');
    }
  }, [initialArgs]);

  // ⭐⭐⭐ CAMBIO QUIRÚRGICO: ELIMINAR LÓGICA DE CIERRE POR CLIC FUERA (YA SE HIZO, SE MANTIENE ELIMINADO) ⭐⭐⭐
  // Se elimina el useEffect que manejaba el clic fuera para evitar que el modal se cierre.
  // Ahora solo se cerrará con los botones explícitos (X, Cancelar, Confirmar).


  // Función para formatear fechas de Date a string para mostrar en el input simulado del UI
  // ⭐⭐⭐ CAMBIO QUIRÚRGICO: SE AJUSTA PARA ACEPTAR UN STRING ISO Y MOSTRARLO LEGIBLE ⭐⭐⭐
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
      attendees: editedAttendees.split(',').map(s => s.trim()).filter(s => s.length > 0),
    };
    onConfirm(modifiedArgs);
  };

  // ⭐⭐⭐ CAMBIO QUIRÚRGICO: ELIMINAMOS pickerOptions porque no hay picker personalizado ⭐⭐⭐
  // const pickerOptions: { ... } = { ... };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        {/* Botón de cerrar el modal */}
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        {/* Encabezado del modal */}
        <div className={styles.modalHeader}>
          <CalendarIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('calendarEventModal.title')}</h2>
        </div>

        {/* Descripción corta del modal */}
        <p className={styles.modalDescription}>
          {t('calendarEventModal.shortDescription') || 'Revisa y ajusta los detalles del evento antes de confirmarlo.'}
        </p>

        {/* Sección del formulario con los campos editables */}
        <div className={styles.formSection}>
          {/* Campo para el resumen del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <CalendarIcon size={16} /> {t('calendarEventModal.summaryLabel')}
            </span>
            <input type="text" value={editedSummary} onChange={(e) => setEditedSummary(e.target.value)} className={styles.inputField} />
          </label>

          {/* Wrapper para los campos de fecha/hora (siempre apilados verticalmente) */}
          <div className={styles.dateTimeFieldsWrapper}>
            {/* Campo de inicio del evento - Vuelve a input type="datetime-local" */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('calendarEventModal.startTimeLabel')}
              </span>
              <input type="datetime-local" value={editedStartTime} onChange={(e) => setEditedStartTime(e.target.value)} className={styles.inputField} />
            </label>

            {/* Campo de fin del evento - Vuelve a input type="datetime-local" */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('calendarEventModal.endTimeLabel')}
              </span>
              <input type="datetime-local" value={editedEndTime} onChange={(e) => setEditedEndTime(e.target.value)} className={styles.inputField} />
            </label>
          </div>

          {/* Campo para la ubicación del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MapPin size={16} /> {t('calendarEventModal.locationLabel')}
            </span>
            <input type="text" value={editedLocation} onChange={(e) => setEditedLocation(e.target.value)} className={styles.inputField} />
          </label>

          {/* Campo para los asistentes del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Users size={16} /> {t('calendarEventModal.attendeesLabel')}
            </span>
            <input
              type="text"
              value={editedAttendees}
              onChange={(e) => setEditedAttendees(e.target.value)}
              placeholder="email1@ejemplo.com, email2@ejemplo.com"
              className={styles.inputField}
            />
          </label>

          {/* Campo para la descripción del evento */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AlignLeft size={16} /> {t('calendarEventModal.descriptionLabel')}
            </span>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={3} className={styles.inputField} />
          </label>

          {/* Sección de detalles originales, colapsable */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('calendarEventModal.originalDetailsSummary') || 'Ver detalles originales'}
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

        {/* Sección de acciones del modal (botones) */}
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>

      {/* ⭐⭐⭐ CAMBIO QUIRÚRGICO: ELIMINADOS LOS COMPONENTES DatePicker FLOTANTES ⭐⭐⭐ */}
      {/* Ya no se renderizan aquí */}
    </div>
  );
}