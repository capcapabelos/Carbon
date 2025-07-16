// app/api/integrations/calendar/deleteEvent/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
// import { db, supabase } from '@/lib/token-db';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { event_id } = await req.json();

  if (!event_id) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: event_id for deletion.' }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    await calendar.events.delete({
      calendarId: 'primary',
      eventId: event_id,
    });

    console.log(`✅ Evento de Google Calendar ID ${event_id} eliminado con éxito para el usuario ${userId}`);
    return NextResponse.json({
      status: "success",
      message: `Evento con ID ${event_id} eliminado con éxito de tu calendario.`,
      action_details: {
        deleted_event_id: event_id,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error deleting Google Calendar event ID ${event_id}:`, error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Calendar event deletion.';
    return NextResponse.json({ status: "error", message: `Error al eliminar evento de Google Calendar: ${errorMessage}` }, { status: 200 });
  }
}