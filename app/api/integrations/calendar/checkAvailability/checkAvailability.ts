// app/api/integrations/calendar/checkAvailability/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureCalendarTokensAreValid } from '@/lib/google-auth';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing.' }, { status: 401 });
  }

  const body = await req.json();
  const { 
    time_min, 
    time_max, 
    calendar_id = 'primary',
    timezone = 'Europe/Madrid',
  } = body;

  if (!time_min || !time_max) {
    return NextResponse.json({ 
      status: "error", 
      message: 'time_min and time_max are required.' 
    }, { status: 400 });
  }

  try {
    const { client: oauth2Client } = await ensureCalendarTokensAreValid(userId);
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    const res = await calendar.freebusy.query({
      requestBody: {
        timeMin: time_min,
        timeMax: time_max,
        timeZone: timezone,
        items: [{ id: calendar_id }],
      },
    });

    const busySlots = res.data.calendars?.[calendar_id]?.busy || [];
    const isAvailable = busySlots.length === 0;

    return NextResponse.json({
      status: "success",
      data: {
        available: isAvailable,
        busy_slots: busySlots,
        time_range: { time_min, time_max },
      },
      message: isAvailable 
        ? 'The time slot is available.' 
        : `Found ${busySlots.length} conflicting event(s).`,
    });

  } catch (error: any) {
    console.error('Error checking availability:', error.message);
    return NextResponse.json({ 
      status: "error", 
      message: `Error checking availability: ${error.message}` 
    }, { status: 500 });
  }
}