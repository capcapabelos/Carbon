// lib/executors/services/googleCalendar.executor.ts
// ============================================================================
// Google Calendar Executor — events & availability via Calendar API v3
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GCAL_API = 'https://www.googleapis.com/calendar/v3';

export const googleCalendarExecutor: ServiceExecutor = {
  name: 'Google Calendar',

  supportedOperations: [
    'calendar:availability',
    'event:create',
    'event:delete',
    'event:get',
    'event:getAll',
    'event:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'calendar:availability': return await checkAvailability(parameters, credentials);
      case 'event:create':          return await createEvent(parameters, credentials);
      case 'event:delete':          return await deleteEvent(parameters, credentials);
      case 'event:get':             return await getEvent(parameters, credentials);
      case 'event:getAll':          return await getAllEvents(parameters, credentials);
      case 'event:update':          return await updateEvent(parameters, credentials);
      default:
        return { success: false, error: `Google Calendar: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GCAL_API}/users/me/calendarList?maxResults=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Calendar API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

function calendarId(params: Record<string, any>): string {
  return params.calendar || 'primary';
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GCAL_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Calendar API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Calendar request failed: ${error.message}` };
  }
}

/**
 * Build event datetime object.
 * If allday, use { date: 'YYYY-MM-DD' }, otherwise { dateTime: ISO, timeZone }
 */
function buildDateTime(dt: string, allday: boolean, timeZone?: string): any {
  if (allday) {
    return { date: dt.substring(0, 10) };
  }
  const obj: any = { dateTime: new Date(dt).toISOString() };
  if (timeZone) obj.timeZone = timeZone;
  return obj;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function checkAvailability(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.timeMin) return { success: false, error: 'timeMin is required' };
  if (!params.timeMax) return { success: false, error: 'timeMax is required' };

  const options = params.options || {};

  const body: any = {
    timeMin: new Date(params.timeMin).toISOString(),
    timeMax: new Date(params.timeMax).toISOString(),
    items: [{ id: calendarId(params) }],
  };

  if (options.timezone) body.timeZone = options.timezone;

  const result = await apiCall('POST', '/freeBusy', creds, body);
  if (!result.success) return result;

  const calId = calendarId(params);
  const busySlots = result.data?.calendars?.[calId]?.busy || [];

  if (options.outputFormat === 'bookedSlots') {
    return { success: true, data: busySlots };
  }

  // Default: availability boolean
  return {
    success: true,
    data: {
      available: busySlots.length === 0,
      busySlots,
      timeMin: params.timeMin,
      timeMax: params.timeMax,
    },
  };
}

async function createEvent(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.start) return { success: false, error: 'start is required' };
  if (!params.end) return { success: false, error: 'end is required' };

  const additional = params.additionalFields || {};
  const allday = additional.allday === 'yes';

  const body: any = {
    start: buildDateTime(params.start, allday),
    end: buildDateTime(params.end, allday),
  };

  if (additional.summary) body.summary = additional.summary;
  if (additional.description) body.description = additional.description;
  if (additional.location) body.location = additional.location;
  if (additional.visibility) body.visibility = additional.visibility;
  if (additional.showMeAs) body.transparency = additional.showMeAs;

  if (additional.attendees) {
    body.attendees = additional.attendees
      .split(',')
      .map((e: string) => ({ email: e.trim() }))
      .filter((a: any) => a.email);
  }

  // Reminders
  if (!params.useDefaultReminders) {
    body.reminders = { useDefault: false };
  }

  let qs = '';
  if (additional.sendUpdates) qs = `?sendUpdates=${additional.sendUpdates}`;

  return apiCall('POST', `/calendars/${encodeURIComponent(calendarId(params))}/events${qs}`, creds, body);
}

async function deleteEvent(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.eventId) return { success: false, error: 'eventId is required' };

  const options = params.options || {};
  let qs = '';
  if (options.sendUpdates) qs = `?sendUpdates=${options.sendUpdates}`;

  return apiCall('DELETE', `/calendars/${encodeURIComponent(calendarId(params))}/events/${params.eventId}${qs}`, creds);
}

async function getEvent(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.eventId) return { success: false, error: 'eventId is required' };

  const options = params.options || {};
  const parts: string[] = [];
  if (options.maxAttendees) parts.push(`maxAttendees=${options.maxAttendees}`);
  if (options.timeZone) parts.push(`timeZone=${encodeURIComponent(options.timeZone)}`);
  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';

  return apiCall('GET', `/calendars/${encodeURIComponent(calendarId(params))}/events/${params.eventId}${qs}`, creds);
}

async function getAllEvents(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const parts: string[] = [];
  const options = params.options || {};

  if (params.timeMin) parts.push(`timeMin=${encodeURIComponent(new Date(params.timeMin).toISOString())}`);
  if (params.timeMax) parts.push(`timeMax=${encodeURIComponent(new Date(params.timeMax).toISOString())}`);
  if (options.query) parts.push(`q=${encodeURIComponent(options.query)}`);
  if (options.showDeleted) parts.push('showDeleted=true');
  if (options.singleEvents) parts.push('singleEvents=true');
  if (options.timeZone) parts.push(`timeZone=${encodeURIComponent(options.timeZone)}`);

  const limit = params.returnAll ? 2500 : (params.limit || 50);
  parts.push(`maxResults=${Math.min(limit, 2500)}`);

  const qs = parts.length > 0 ? `?${parts.join('&')}` : '';
  const calId = encodeURIComponent(calendarId(params));

  if (params.returnAll) {
    return await paginateEvents(calId, qs, creds);
  }

  const result = await apiCall('GET', `/calendars/${calId}/events${qs}`, creds);
  if (!result.success) return result;

  return { success: true, data: result.data?.items || [] };
}

async function updateEvent(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.eventId) return { success: false, error: 'eventId is required' };

  const fields = params.updateFields || {};
  if (Object.keys(fields).length === 0) return { success: false, error: 'At least one update field is required' };

  // First GET the event to merge
  const calId = encodeURIComponent(calendarId(params));
  const existing = await apiCall('GET', `/calendars/${calId}/events/${params.eventId}`, creds);
  if (!existing.success) return existing;

  const body: any = { ...existing.data };
  const allday = fields.allday === 'yes';

  if (fields.summary !== undefined) body.summary = fields.summary;
  if (fields.description !== undefined) body.description = fields.description;
  if (fields.location !== undefined) body.location = fields.location;
  if (fields.visibility !== undefined) body.visibility = fields.visibility;
  if (fields.start) body.start = buildDateTime(fields.start, allday);
  if (fields.end) body.end = buildDateTime(fields.end, allday);

  if (fields.attendees) {
    body.attendees = fields.attendees
      .split(',')
      .map((e: string) => ({ email: e.trim() }))
      .filter((a: any) => a.email);
  }

  if (!params.useDefaultReminders) {
    body.reminders = { useDefault: false };
  }

  return apiCall('PUT', `/calendars/${calId}/events/${params.eventId}`, creds, body);
}

// ============================================================================
// PAGINATION
// ============================================================================

async function paginateEvents(
  calId: string,
  initialQuery: string,
  creds: ResolvedCredentials,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let pageToken: string | null = null;
  let pages = 0;

  try {
    do {
      let qs = initialQuery;
      if (pageToken) {
        qs += (qs.includes('?') ? '&' : '?') + `pageToken=${pageToken}`;
      }

      const res = await apiCall('GET', `/calendars/${calId}/events${qs}`, creds);
      if (!res.success) return res;

      if (res.data?.items) allItems.push(...res.data.items);
      pageToken = res.data?.nextPageToken || null;
      pages++;
    } while (pageToken && pages < maxPages);

    return { success: true, data: allItems, meta: { totalEvents: allItems.length, pages } };
  } catch (error: any) {
    return { success: false, error: `Pagination failed: ${error.message}` };
  }
}
