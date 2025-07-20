import React from 'react';

// Interfaz para los detalles del evento tal como los devuelve tu API interna
interface ActionDetails {
  event_id: string;
  event_summary: string;
  event_start: string; // Formato ISO 8601
  event_end: string;   // Formato ISO 8601
  event_url?: string;  // URL para ver el evento en Google Calendar
  // Puedes añadir más campos aquí si tu API los devuelve (ej: location, attendees)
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
  onClose: () => void; // Función para cerrar el modal
  actionDetails: ActionDetails; // Detalles del evento ya creado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó para crear el evento (opcional, para contexto)
}

export default function CalendarEventModal({
  isOpen,
  onClose,
  actionDetails,
  initialArgs,
}: CalendarEventModalProps) {
  if (!isOpen) return null; // No renderizar si no está abierto

  // Función para formatear fechas y horas de forma legible
  const formatDate = (isoString: string) => {
    try {
      const date = new Date(isoString);
      // Opciones para un formato amigable que incluya día, fecha y hora
      const options: Intl.DateTimeFormatOptions = {
        weekday: 'long', // ej: "lunes"
        year: 'numeric',
        month: 'long',   // ej: "julio"
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true, // Para formato AM/PM
      };
      return date.toLocaleString('es-ES', options);
    } catch (e) {
      console.error("Error al formatear fecha:", isoString, e);
      return isoString; // Devuelve el string original si hay error de formato
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)', // Fondo semi-transparente oscuro
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 1000, // Asegura que esté por encima de la aplicación principal
      padding: '1rem', // Padding para móviles
    }}>
      <div style={{
        backgroundColor: '#fff', // Fondo blanco para el modal
        padding: '2rem',
        borderRadius: '1rem',
        boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
        maxWidth: '550px', // Ancho máximo
        width: '100%',     // Asegura que ocupe el 100% hasta el maxWidth
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem', // Espaciado entre elementos
        color: '#333',     // Color de texto oscuro
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards', // Animación de entrada
      }}>
        {/* Estilos para la animación de entrada */}
        <style>{`
          @keyframes scaleIn {
            from { transform: scale(0.9); opacity: 0; }
            to { transform: scale(1); opacity: 1; }
          }
        `}</style>

        <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '0.5rem', color: '#2d3748' }}>
          📅 Evento Agendado
        </h2>
        
        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: '#555' }}>
          Mara ha creado este evento en tu calendario. Por favor, revísalo y confirma.
        </p>
        
        <div style={{
          backgroundColor: '#f8f8f8', // Fondo ligeramente gris para los detalles
          padding: '1.2rem',
          borderRadius: '0.75rem',
          border: '1px solid #eee',
          fontSize: '0.95rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.7rem',
        }}>
          <p><strong>Título:</strong> {actionDetails.event_summary}</p>
          <p><strong>Comienza:</strong> {formatDate(actionDetails.event_start)}</p>
          <p><strong>Termina:</strong> {formatDate(actionDetails.event_end)}</p>
          {initialArgs?.description && <p><strong>Descripción:</strong> {initialArgs.description}</p>}
          {initialArgs?.location && <p><strong>Ubicación:</strong> {initialArgs.location}</p>}
          {initialArgs?.attendees && initialArgs.attendees.length > 0 && (
            <p><strong>Asistentes:</strong> {initialArgs.attendees.join(', ')}</p>
          )}
          {actionDetails.event_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>Ver en Google Calendar:</strong> {' '}
              <a 
                href={actionDetails.event_url} 
                target="_blank" 
                rel="noopener noreferrer" 
                style={{ color: '#007bff', textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                Abrir enlace
              </a>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          {/* Botón de Cancelar (o 'Deshacer') - Opcional */}
          {/* Para implementar "cancelar", necesitarías una nueva llamada API a un endpoint que elimine el evento */}
          {/* <button
            onClick={() => { console.log("Lógica para CANCELAR evento con ID:", actionDetails.event_id); onClose(); }}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: '1px solid #ccc',
              backgroundColor: '#f0f0f0', color: '#555', fontWeight: 'bold', cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#e0e0e0'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#f0f0f0'}
          >
            Cancelar
          </button> */}

          {/* Botón de Confirmar (simplemente cierra el modal) */}
          <button
            onClick={onClose}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none',
              backgroundColor: '#00CED1', color: '#fff', fontWeight: 'bold', cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#00AFB2'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#00CED1'; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}