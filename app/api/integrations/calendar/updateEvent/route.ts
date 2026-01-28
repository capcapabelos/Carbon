// app/api/integrations/calendar/updateEvent/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function PATCH(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing.' }, { status: 401 });
  }

  const body = await req.json();
  const { 
    event_id, 
    calendar_id = 'primary',
    summary,
    start_time,
    end_time,
    description,
    location,
    attendees,
  } = body;

  if (!event_id) {
    return NextResponse.json({ status: "error", message: 'event_id is required.' }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    // Construir objeto de actualización solo con campos proporcionados
    const updateData: any = {};
    
    if (summary !== undefined) updateData.summary = summary;
    if (description !== undefined) updateData.description = description;
    if (location !== undefined) updateData.location = location;
    
    if (start_time) {
      updateData.start = {
        dateTime: start_time,
        timeZone: 'Europe/Madrid',
      };
    }
    
    if (end_time) {
      updateData.end = {
        dateTime: end_time,
        timeZone: 'Europe/Madrid',
      };
    }
    
    if (attendees) {
      updateData.attendees = attendees.map((email: string) => ({ email }));
    }

    const res = await calendar.events.patch({
      calendarId: calendar_id,
      eventId: event_id,
      requestBody: updateData,
    });

    return NextResponse.json({
      status: "success",
      message: `Event "${res.data.summary}" updated successfully.`,
      data: res.data,
    });

  } catch (error: any) {
    console.error('Error updating calendar event:', error.message);
    return NextResponse.json({ 
      status: "error", 
      message: `Error updating event: ${error.message}` 
    }, { status: 500 });
  }
}