// ═══════════════════════════════════════════════════════════════════
// templates/googlecalendar.ts — Connector template for Google Calendar
//
// 6 actions across two resources — Calendar (availability) and Event
// (CRUD).  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const googleCalendarTemplate: ConnectorTemplate = {
  service: 'calendar',
  displayName: 'Google Calendar',
  description: 'Read, create, update and delete calendar events; check availability via freeBusy',
  category: 'communication',
  nodeNameForIcon: 'calendar',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CALENDAR
    // ─────────────────────────────────────────────────────────

    // ── 1. Check Availability ──────────────────────────────
    {
      resource: 'calendar',
      operation: 'availability',
      displayName: 'Check Availability',
      description: 'Query free/busy for a calendar in a time range — add input columns for calendarId/timeMin/timeMax, output columns to capture the available flag or busy slot array',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // EVENT
    // ─────────────────────────────────────────────────────────

    // ── 2. Create Event ────────────────────────────────────
    {
      resource: 'event',
      operation: 'create',
      displayName: 'Create an Event',
      description: 'Create a calendar event — add input columns for summary/start/end/attendees/location, output columns to capture the returned id, iCalUID and htmlLink',
      direction: 'readwrite',
      fields: [],
    },

    // ── 3. Delete Event ────────────────────────────────────
    {
      resource: 'event',
      operation: 'delete',
      displayName: 'Delete an Event',
      description: 'Remove a calendar event by calendarId + eventId — add input columns to drive both identifiers from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 4. Get Event ───────────────────────────────────────
    {
      resource: 'event',
      operation: 'get',
      displayName: 'Get an Event',
      description: 'Fetch a single event by calendarId + eventId — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 5. Get Many Events ─────────────────────────────────
    {
      resource: 'event',
      operation: 'getAll',
      displayName: 'Get Many Events',
      description: 'List events in a calendar with optional timeMin/timeMax window — add output columns per event field to feed a meeting-inventory OT (anchor on iCalUID for cross-calendar safety)',
      direction: 'read',
      fields: [],
    },

    // ── 6. Update Event ────────────────────────────────────
    {
      resource: 'event',
      operation: 'update',
      displayName: 'Update an Event',
      description: 'Modify fields of an existing event — add input columns to drive the changes, output columns to capture the refreshed event object',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
