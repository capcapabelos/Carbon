// app/api/integrations/calendar/deleteEvent/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function DELETE(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const eventId = searchParams.get('event_id');
  const calendarId = searchParams.get('calendar_id') || 'primary';
  const sendUpdates = searchParams.get('send_updates') || 'all';

  if (!eventId) {
    return NextResponse.json({ status: "error", message: 'event_id is required.' }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    await calendar.events.delete({
      calendarId,
      eventId,
      sendUpdates: sendUpdates as 'all' | 'externalOnly' | 'none',
    });

    return NextResponse.json({
      status: "success",
      message: 'Event deleted successfully.',
    });

  } catch (error: any) {
    console.error('Error deleting calendar event:', error.message);
    return NextResponse.json({ 
      status: "error", 
      message: `Error deleting event: ${error.message}` 
    }, { status: 500 });
  }
}