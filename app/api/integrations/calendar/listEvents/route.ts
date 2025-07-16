// app/api/integrations/calendar/listEvents/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
// import { db, supabase } from '@/lib/token-db';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const timeMinParam = searchParams.get('time_min');
  const timeMaxParam = searchParams.get('time_max');
  const query = searchParams.get('query') || undefined;
  const maxResults = parseInt(searchParams.get('max_results') || '10', 10);

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);

    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    let timeMin = timeMinParam ? new Date(timeMinParam).toISOString() : new Date().toISOString();
    let timeMax = timeMaxParam ? new Date(timeMaxParam).toISOString() : new Date(new Date().getTime() + (24 * 60 * 60 * 1000)).toISOString();

    if (timeMinParam && !timeMaxParam) {
      const minDate = new Date(timeMinParam);
      if (minDate.getHours() === 0 && minDate.getMinutes() === 0 && minDate.getSeconds() === 0) {
        const nextDay = new Date(minDate);
        nextDay.setDate(minDate.getDate() + 1);
        timeMax = nextDay.toISOString();
      }
    }

    const listOptions: any = {
      calendarId: 'primary',
      timeMin: timeMin,
      timeMax: timeMax,
      q: query,
      maxResults: maxResults,
      singleEvents: true,
      orderBy: 'startTime',
    };

    const res = await calendar.events.list(listOptions);
    const events = res.data.items;

    if (!events || events.length === 0) {
      return NextResponse.json({ events: [], message: 'No se encontraron eventos que coincidan con la búsqueda.' }, { status: 200 });
    }

    const formattedEvents = events.map(event => ({
      id: event.id,
      summary: event.summary,
      start: event.start?.dateTime || event.start?.date,
      end: event.end?.dateTime || event.end?.date,
      location: event.location,
      description: event.description,
      creator: event.creator?.email,
      htmlLink: event.htmlLink,
    }));

    console.log(`✅ Se listaron ${formattedEvents.length} eventos de Google Calendar para el usuario ${userId}`);
    return NextResponse.json({ status: "success", events: formattedEvents, message: 'Eventos listados con éxito.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Google Calendar events:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Calendar event listing.';
    return NextResponse.json({ status: "error", message: `Error al listar eventos de Google Calendar: ${errorMessage}` }, { status: 200 });
  }
}