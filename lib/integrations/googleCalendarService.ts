// lib/integrations/googleCalendarService.ts
import { google } from 'googleapis';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth'; // Importa tu función de refresco

export interface CreateCalendarEventParams {
  userId: string;
  summary: string;
  startDateTime: string; // Formato ISO 8601, ej: '2025-07-15T10:00:00'
  endDateTime: string;   // Formato ISO 8601, ej: '2025-07-15T11:00:00'
  description?: string;
  attendees?: string[]; // Array de emails
  calendarId?: string;  // Opcional, 'primary' por defecto
}

/**
 * Crea un evento en Google Calendar para el usuario especificado.
 * Refresca los tokens de acceso si es necesario.
 * @param params Los parámetros para crear el evento.
 * @returns Un objeto con el ID del evento creado y un mensaje de éxito.
 */
export async function createCalendarEvent(params: CreateCalendarEventParams) {
  const { userId, summary, startDateTime, endDateTime, description, attendees, calendarId = 'primary' } = params;

  if (!summary || !startDateTime || !endDateTime) {
    throw new Error("Summary, startDateTime, and endDateTime are required to create a calendar event.");
  }

  // 1. Asegurar que los tokens de Calendar estén válidos y obtener el cliente OAuth2
  const authClient = await ensureCalendarTokensAreValid(userId);
  const calendar = google.calendar({ version: 'v3', auth: authClient });

  try {
    const event = {
      summary: summary,
      description: description,
      start: {
        dateTime: startDateTime,
        timeZone: 'Europe/Madrid', // Asume una zona horaria por defecto si no la proporcionas
      },
      end: {
        dateTime: endDateTime,
        timeZone: 'Europe/Madrid',
      },
      attendees: attendees ? attendees.map(email => ({ email })) : [],
    };

    console.log(`[Google Calendar Service] Intentando crear evento para user ${userId} en calendario ${calendarId}:`, event);

    const res = await calendar.events.insert({
      calendarId: calendarId,
      requestBody: event,
    });

    if (res.data.id) {
      console.log(`[Google Calendar Service] Evento creado exitosamente: ${res.data.id}`);
      return {
        eventId: res.data.id,
        message: `Evento "${summary}" creado con éxito en tu calendario.`
      };
    } else {
      throw new Error('No se pudo obtener el ID del evento creado.');
    }
  } catch (error: any) {
    console.error(`[Google Calendar Service] Error al crear evento para user ${userId}:`, error.message, error.errors);
    if (error.code === 401 || error.code === 403) {
      throw new Error('No tienes permiso para acceder al calendario o tus credenciales son inválidas. Por favor, reconecta tu Google Calendar.');
    } else if (error.code === 404) {
      throw new Error('El calendario especificado no fue encontrado.');
    }
    throw new Error(`Error al crear el evento en Google Calendar: ${error.message || 'Error desconocido'}`);
  }
}