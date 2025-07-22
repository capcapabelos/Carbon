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
  Edit,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

// Importa el DatePicker
import DatePicker from 'react-mobile-datepicker';

// ***************************************************************
// Rutas de locales para react-mobile-datepicker.
// Si no tienes los archivos en 'lib/locales', la librería puede usar sus
// locales internos con la cadena de idioma directamente (ej. 'es', 'en').
// NO importamos 'en' y 'es' aquí para evitar errores si no están presentes.
// ***************************************************************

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

// ⭐⭐⭐ CORRECCIÓN QUIRÚRGICA: LA INTERFAZ DEBE ESTAR DEFINIDA ANTES DEL COMPONENTE ⭐⭐⭐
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
  // Puedes elegir entre usar t('localeCode') o forzar 'es' si tu app siempre es en español
  const currentLocale = t('localeCode') || 'en'; // O const currentLocale = 'es';

  const [editedSummary, setEditedSummary] = useState(initialArgs?.summary || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');
  const [editedLocation, setEditedLocation] = useState(initialArgs?.location || '');
  const [editedAttendees, setEditedAttendees] = useState(initialArgs?.attendees?.join(', ') || '');

  const [editedStartDate, setEditedStartDate] = useState<Date>(
    initialArgs?.start_time ? new Date(initialArgs.start_time) : new Date()
  );
  const [editedEndDate, setEditedEndDate] = useState<Date>(
    initialArgs?.end_time ? new Date(initialArgs.end_time) : new Date()
  );

  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);

  useEffect(() => {
    if (initialArgs) {
      setEditedSummary(initialArgs.summary || '');
      setEditedDescription(initialArgs.description || '');
      setEditedLocation(initialArgs.location || '');
      setEditedAttendees(initialArgs.attendees?.join(', ') || '');
      setEditedStartDate(initialArgs.start_time ? new Date(initialArgs.start_time) : new Date());
      setEditedEndDate(initialArgs.end_time ? new Date(initialArgs.end_time) : new Date());
    }
  }, [initialArgs]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // Si los pickers están abiertos, no cerrar el modal principal
      if (showStartPicker || showEndPicker) return;

      if (modalRef.current && !modalRef.current.contains(event.target as Node)) {
        onCancel();
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onCancel, showStartPicker, showEndPicker]);


  const formatDisplayDate = (date: Date) => {
    try {
      const options: Intl.DateTimeFormatOptions = {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      };
      return date.toLocaleString(currentLocale, options).replace(',', '');
    } catch (e) {
      console.error("Error al formatear fecha para display:", date, e);
      return String(date);
    }
  };


  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      summary: editedSummary,
      start_time: editedStartDate.toISOString(),
      end_time: editedEndDate.toISOString(),
      description: editedDescription,
      location: editedLocation,
      attendees: editedAttendees.split(',').map(s => s.trim()).filter(s => s.length > 0),
    };
    onConfirm(modifiedArgs);
  };

  const pickerOptions = {
    preset: 'datetime',
    theme: darkMode ? 'dark' : 'ios',
    date: new Date(),
    min: new Date(2000, 0, 1),
    max: new Date(2099, 11, 31),
    locale: currentLocale, // Pasa la cadena de locale directamente
    confirmText: t('common.confirmButton'),
    cancelText: t('common.cancelButton'),
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <CalendarIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('calendarEventModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('calendarEventModal.shortDescription') || 'Revisa y ajusta los detalles del evento antes de confirmarlo.'}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <CalendarIcon size={16} /> {t('calendarEventModal.summaryLabel')}
            </span>
            <input type="text" value={editedSummary} onChange={(e) => setEditedSummary(e.target.value)} className={styles.inputField} />
          </label>

          <div className={styles.dateTimeFieldsWrapper}>
            {/* Campo de inicio */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('calendarEventModal.startTimeLabel')}
              </span>
              <div
                className={styles.customInputField}
                onClick={() => setShowStartPicker(true)}
              >
                <span>{formatDisplayDate(editedStartDate)}</span>
                <Edit size={18} className={styles.customInputIcon} />
              </div>
            </label>

            {/* Campo de fin */}
            <label className={styles.formLabel}>
              <span className={styles.labelTitle}>
                <Clock size={16} /> {t('calendarEventModal.endTimeLabel')}
              </span>
              <div
                className={styles.customInputField}
                onClick={() => setShowEndPicker(true)}
              >
                <span>{formatDisplayDate(editedEndDate)}</span>
                <Edit size={18} className={styles.customInputIcon} />
              </div>
            </label>
          </div>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MapPin size={16} /> {t('calendarEventModal.locationLabel')}
            </span>
            <input type="text" value={editedLocation} onChange={(e) => setEditedLocation(e.target.value)} className={styles.inputField} />
          </label>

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

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AlignLeft size={16} /> {t('calendarEventModal.descriptionLabel')}
            </span>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={3} className={styles.inputField} />
          </label>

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
                <strong>{t('calendarEventModal.originalStartTime')}:</strong> {formatDisplayDate(new Date(actionDetails.event_start))}
              </p>
              <p>
                <strong>{t('calendarEventModal.originalEndTime')}:</strong> {formatDisplayDate(new Date(actionDetails.event_end))}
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

        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>

      {/* DatePickers flotantes */}
      <DatePicker
        value={editedStartDate}
        isOpen={showStartPicker}
        onSelect={(date) => {
          setEditedStartDate(date);
          setShowStartPicker(false);
        }}
        onCancel={() => setShowStartPicker(false)}
        {...pickerOptions}
      />

      <DatePicker
        value={editedEndDate}
        isOpen={showEndPicker}
        onSelect={(date) => {
          setEditedEndDate(date);
          setShowEndPicker(false);
        }}
        onCancel={() => setShowEndPicker(false)}
        {...pickerOptions}
      />
    </div>
  );
}