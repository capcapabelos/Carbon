// app/api/integrations/calendar/updateEvent/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
// import { db, supabase } from '@/lib/token-db';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { event_id, summary, start_time, end_time, description, location, attendees } = await req.json();

  if (!event_id) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: event_id for update.' }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    const existingEventRes = await calendar.events.get({
      calendarId: 'primary',
      eventId: event_id,
    });
    const existingEvent = existingEventRes.data;

    const updatedEventBody: any = {
      summary: summary || existingEvent.summary,
      description: description || existingEvent.description,
      location: location || existingEvent.location,
      start: start_time ? { dateTime: start_time, timeZone: 'Europe/Madrid' } : existingEvent.start,
      end: end_time ? { dateTime: end_time, timeZone: 'Europe/Madrid' } : existingEvent.end,
      attendees: attendees ? attendees.map((email: string) => ({ email })) : existingEvent.attendees,
      reminders: existingEvent.reminders,
    };

    const res = await calendar.events.update({
      calendarId: 'primary',
      eventId: event_id,
      requestBody: updatedEventBody,
    });

    console.log(`✅ Evento de Google Calendar actualizado con éxito para el usuario ${userId}:`, res.data.id);
    return NextResponse.json({
      status: "success",
      message: `Evento "${res.data.summary}" actualizado con éxito en tu calendario.`,
      action_details: {
        event_id: res.data.id,
        event_summary: res.data.summary,
        event_start: res.data.start?.dateTime,
        event_end: res.data.end?.dateTime,
        event_url: res.data.htmlLink,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error updating Google Calendar event:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Calendar event update.';
    return NextResponse.json({ status: "error", message: `Error al actualizar evento en Google Calendar: ${errorMessage}` }, { status: 200 });
  }
}