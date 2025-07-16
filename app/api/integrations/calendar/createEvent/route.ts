// app/api/integrations/calendar/createEvent/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
// Asegúrate de que esta ruta es correcta para db y supabase si los usas directamente aquí
// import { db, supabase } from '@/lib/token-db'; 
import { ensureCalendarTokensAreValid } from '@/lib/google-auth'; // Importa la función de validación de tokens

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { summary, start_time, end_time, description, location, attendees } = await req.json();

  if (!summary || !start_time || !end_time) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: summary, start_time, and end_time.' }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    const event = {
      summary: summary,
      description: description,
      location: location,
      start: {
        dateTime: start_time,
        timeZone: 'Europe/Madrid',
      },
      end: {
        dateTime: end_time,
        timeZone: 'Europe/Madrid',
      },
      attendees: attendees ? attendees.map((email: string) => ({ email })) : [],
      reminders: {
        useDefault: true,
      },
    };

    const res = await calendar.events.insert({
      calendarId: 'primary',
      requestBody: event as any,
    });

    console.log(`✅ Evento de Google Calendar creado con éxito para el usuario ${userId}:`, res.data.id);
    return NextResponse.json({
      status: "success",
      message: `Evento "${res.data.summary}" creado con éxito en tu calendario.`,
      action_details: {
        event_id: res.data.id,
        event_summary: res.data.summary,
        event_start: res.data.start?.dateTime,
        event_end: res.data.end?.dateTime,
        event_url: res.data.htmlLink,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error creating Google Calendar event:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Calendar event creation.';
    return NextResponse.json({ status: "error", message: `Error al crear evento en Google Calendar: ${errorMessage}` }, { status: 200 });
  }
}