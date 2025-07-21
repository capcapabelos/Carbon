import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Calendar as CalendarIcon, MapPin, Users, Info } from 'lucide-react'; // Iconos para un toque visual

// Interfaz para los detalles del evento tal como los devuelve tu API interna
interface ActionDetails {
  event_id: string;
  event_summary: string;
  event_start: string; // Formato ISO 8601
  event_end: string;   // Formato ISO 8601
  event_url?: string;  // URL para ver el evento en Google Calendar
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
  t, // Recibe la función de traducción
}: CalendarEventModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  const [editedSummary, setEditedSummary] = useState(initialArgs?.summary || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');
  const [editedLocation, setEditedLocation] = useState(initialArgs?.location || '');
  const [editedAttendees, setEditedAttendees] = useState(initialArgs?.attendees?.join(', ') || '');
  const [editedStartTime, setEditedStartTime] = useState(initialArgs?.start_time || '');
  const [editedEndTime, setEditedEndTime] = useState(initialArgs?.end_time || '');

  // Sincronizar estado local con initialArgs cuando cambian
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

  // Función para formatear fechas y horas de forma legible
  const formatDate = (isoString: string) => {
    try {
      const date = new Date(isoString);
      // Usar opciones más cortas para minimalismo
      const options: Intl.DateTimeFormatOptions = {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      };
      // Asegúrate de que `t('localeCode')` devuelva un string válido para `toLocaleString`
      // como 'es-ES' o 'en-US'. Si es solo 'es' o 'en', algunas implementaciones pueden fallar.
      const locale = t('localeCode') || 'en-US'; 
      return date.toLocaleString(locale, options); 
    } catch (e) {
      console.error("Error al formatear fecha:", isoString, e); // Añadir log del error real
      return isoString;
    }
  };

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      summary: editedSummary,
      // Asegúrate de que las fechas vuelvan a un formato ISO completo si tu API lo requiere
      // Si editedStartTime es YYYY-MM-DDTHH:MM, añadir :00.000Z para ISO 8601 completo
      start_time: editedStartTime ? `${editedStartTime}:00.000Z` : '', 
      end_time: editedEndTime ? `${editedEndTime}:00.000Z` : '',
      description: editedDescription,
      location: editedLocation,
      attendees: editedAttendees.split(',').map(s => s.trim()).filter(s => s.length > 0),
    };
    onConfirm(modifiedArgs);
  };

  // Estilos
  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const inputBg = darkMode ? '#3a475a' : '#f0f0f0';
  const inputBorder = darkMode ? '#4a5568' : '#ccc';
  const primaryButtonBg = 'linear-gradient(135deg, #00BFFF, #00CED1)'; // Mara gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #00A3D9, #00AFB2)';

  // ⭐ CORRECCIÓN CLAVE: Tipar explícitamente los objetos de estilo como React.CSSProperties ⭐
  const inputStyle: React.CSSProperties = {
    padding: '0.5rem',
    borderRadius: '0.3rem',
    border: `1px solid ${inputBorder}`,
    backgroundColor: inputBg,
    color: textColor,
    width: '100%',
    boxSizing: 'border-box',
  };

  const labelStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column', // TypeScript ahora sabe que este es un valor válido para FlexDirection
    gap: '0.2rem',
    marginBottom: '0.7rem',
  };

  const buttonStyle: React.CSSProperties = {
    padding: '0.75rem 1.25rem',
    borderRadius: '0.5rem',
    fontWeight: 'bold',
    cursor: 'pointer',
    transition: 'all 0.2s ease',
  };

  const cancelButtonHover: React.CSSProperties = {
    backgroundColor: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
    transform: 'translateY(-1px)',
  };
  const confirmButtonHover: React.CSSProperties = {
    background: primaryButtonHoverBg,
    transform: 'translateY(-1px)',
  };

  return (
    <div style={{
      position: 'fixed', inset: 0,
      backgroundColor: 'rgba(0,0,0,0.7)',
      display: 'flex', justifyContent: 'center', alignItems: 'center',
      zIndex: 1000, padding: '1rem',
    }}>
      <div style={{
        backgroundColor: modalBg,
        padding: '1.5rem',
        borderRadius: '0.75rem',
        boxShadow: '0 6px 20px rgba(0,0,0,0.3)',
        maxWidth: '450px',
        width: '100%',
        display: 'flex', flexDirection: 'column', gap: '1rem',
        color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards',
      }}>
        <style>{`
          @keyframes scaleIn {
            from { transform: scale(0.95); opacity: 0; }
            to { transform: scale(1); opacity: 1; }
          }
        `}</style>

        <h2 style={{ fontSize: '1.4rem', fontWeight: '700', marginBottom: '0.5rem', color: textColor, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <CalendarIcon size={24} /> {t('calendarEventModal.title')}
        </h2>

        <p style={{ fontSize: '0.875rem', lineHeight: '1.4', color: lightTextColor, marginBottom: '0.5rem' }}>
          {t('calendarEventModal.shortDescription') || 'Revisa y ajusta los detalles del evento antes de confirmarlo.'}
        </p>

        <div>
          {/* CAMPOS EDITABLES */}
          <label style={labelStyle}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.summaryLabel')}:</strong>
            <input type="text" value={editedSummary} onChange={(e) => setEditedSummary(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.startTimeLabel')}:</strong>
            <input type="datetime-local" value={editedStartTime} onChange={(e) => setEditedStartTime(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.endTimeLabel')}:</strong>
            <input type="datetime-local" value={editedEndTime} onChange={(e) => setEditedEndTime(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.locationLabel')}:</strong>
            <input type="text" value={editedLocation} onChange={(e) => setEditedLocation(e.target.value)} style={inputStyle} />
          </label>
          <label style={labelStyle}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.attendeesLabel')}:</strong>
            <input type="text" value={editedAttendees} onChange={(e) => setEditedAttendees(e.target.value)} placeholder="email1@ejemplo.com, email2@ejemplo.com" style={inputStyle} />
          </label>
          <label style={{ ...labelStyle, marginBottom: 0 }}>
            <strong style={{ color: textColor }}>{t('calendarEventModal.descriptionLabel')}:</strong>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical', minHeight: '60px' }} />
          </label>

          {/* Detalles originales colapsables o más discretos */}
          <details style={{ marginTop: '0.8rem', fontSize: '0.85rem', color: lightTextColor, borderTop: `1px dashed ${inputBorder}`, paddingTop: '0.8rem' }}>
            <summary style={{ fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem', userSelect: 'none' }}>
              <Info size={16} /> {t('calendarEventModal.originalDetailsSummary') || 'Ver detalles originales'}
            </summary>
            <div style={{ marginTop: '0.5rem', marginLeft: '0.5rem' }}>
              <p><strong>{t('calendarEventModal.originalSummary')}:</strong> {actionDetails.event_summary}</p>
              <p><strong>{t('calendarEventModal.originalStartTime')}:</strong> {formatDate(actionDetails.event_start)}</p>
              <p><strong>{t('calendarEventModal.originalEndTime')}:</strong> {formatDate(actionDetails.event_end)}</p>
              {actionDetails.event_url && (
                <p style={{ marginTop: '0.5rem' }}>
                  <a
                    href={actionDetails.event_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: primaryButtonBg.includes('linear-gradient') ? 'inherit' : primaryButtonBg, textDecoration: 'none', fontWeight: '600' }}
                    onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                    onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
                  >
                    {t('common.viewInCalendar')}
                  </a>
                </p>
              )}
            </div>
          </details>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1rem' }}>
          {/* Botón de Cancelar */}
          <button
            onClick={onCancel}
            style={{
              ...buttonStyle,
              border: `1px solid ${inputBorder}`, background: 'none', color: textColor,
            }}
            onMouseEnter={e => { Object.assign(e.currentTarget.style, cancelButtonHover); }}
            onMouseLeave={e => { Object.assign(e.currentTarget.style, { backgroundColor: 'transparent', transform: 'translateY(0)' }); }}
          >
            {t('common.cancelButton')}
          </button>

          {/* Botón de Confirmar */}
          <button
            onClick={handleConfirm}
            style={{
              ...buttonStyle,
              border: 'none', background: primaryButtonBg, color: '#fff',
              boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
            }}
            onMouseEnter={e => { Object.assign(e.currentTarget.style, confirmButtonHover); }}
            onMouseLeave={e => { Object.assign(e.currentTarget.style, { background: primaryButtonBg, transform: 'translateY(0)' }); }}
          >
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}