// lib/nodes/googleCalendar/GoogleCalendar.node.ts
// Google Calendar Node - Adaptado de n8n

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

/**
 * Google Calendar Node Definition
 * Based on n8n-nodes-base.googleCalendar v1.3
 */
export const googleCalendarNode: INodeTypeDescription = {
  displayName: 'Google Calendar',
  name: 'n8n-nodes-base.googleCalendar',
  icon: 'file:googleCalendar.svg',
  group: ['input'],
  version: [1, 1.1, 1.2, 1.3],
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Google Calendar API',
  defaults: {
    name: 'Google Calendar',
  },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    {
      name: 'googleCalendarOAuth2Api',
      required: true,
    },
  ],
  properties: [
    // ============================================================================
    // RESOURCE
    // ============================================================================
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Calendar',
          value: 'calendar',
        },
        {
          name: 'Event',
          value: 'event',
        },
      ],
      default: 'event',
    },

    // ============================================================================
    // CALENDAR OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['calendar'],
        },
      },
      options: [
        {
          name: 'Availability',
          value: 'availability',
          description: 'Check calendar availability',
          action: 'Check availability',
        },
      ],
      default: 'availability',
    },

    // ============================================================================
    // EVENT OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['event'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Add an event to calendar',
          action: 'Create an event',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an event',
          action: 'Delete an event',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Retrieve an event',
          action: 'Get an event',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many events from a calendar',
          action: 'Get many events',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update an event',
          action: 'Update an event',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // CALENDAR SELECTOR (for all operations)
    // ============================================================================
    {
      displayName: 'Calendar',
      name: 'calendar',
      type: 'string',
      default: '',
      required: true,
      description: 'Google Calendar ID (email format, e.g. primary or user@gmail.com)',
      displayOptions: {
        show: {
          resource: ['event', 'calendar'],
        },
      },
    },

    // ============================================================================
    // CALENDAR: AVAILABILITY
    // ============================================================================
    {
      displayName: 'Time Min',
      name: 'timeMin',
      type: 'dateTime',
      required: true,
      default: '',
      description: 'Start of the time range to check',
      displayOptions: {
        show: {
          resource: ['calendar'],
          operation: ['availability'],
        },
      },
    },
    {
      displayName: 'Time Max',
      name: 'timeMax',
      type: 'dateTime',
      required: true,
      default: '',
      description: 'End of the time range to check',
      displayOptions: {
        show: {
          resource: ['calendar'],
          operation: ['availability'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['calendar'],
          operation: ['availability'],
        },
      },
      options: [
        {
          displayName: 'Output Format',
          name: 'outputFormat',
          type: 'options',
          options: [
            {
              name: 'Availability',
              value: 'availability',
              description: 'Returns if calendar is available or not',
            },
            {
              name: 'Booked Slots',
              value: 'bookedSlots',
              description: 'Returns the booked time slots',
            },
          ],
          default: 'availability',
        },
        {
          displayName: 'Timezone',
          name: 'timezone',
          type: 'string',
          default: '',
          description: 'Timezone for the query (e.g. America/New_York)',
        },
      ],
    },

    // ============================================================================
    // EVENT: CREATE
    // ============================================================================
    {
      displayName: 'Start',
      name: 'start',
      type: 'dateTime',
      required: true,
      default: '',
      description: 'Start time of the event',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'End',
      name: 'end',
      type: 'dateTime',
      required: true,
      default: '',
      description: 'End time of the event',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Use Default Reminders',
      name: 'useDefaultReminders',
      type: 'boolean',
      default: true,
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['create'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'All Day',
          name: 'allday',
          type: 'options',
          options: [
            { name: 'Yes', value: 'yes' },
            { name: 'No', value: 'no' },
          ],
          default: 'no',
          description: 'Whether the event is all day or not',
        },
        {
          displayName: 'Attendees',
          name: 'attendees',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attendee emails',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Location',
          name: 'location',
          type: 'string',
          default: '',
          description: 'Geographic location of the event',
        },
        {
          displayName: 'Summary',
          name: 'summary',
          type: 'string',
          default: '',
          description: 'Title of the event',
        },
        {
          displayName: 'Send Updates',
          name: 'sendUpdates',
          type: 'options',
          options: [
            { name: 'All', value: 'all', description: 'Notifications sent to all guests' },
            { name: 'External Only', value: 'externalOnly', description: 'Only non-Google Calendar guests' },
            { name: 'None', value: 'none', description: 'No notifications' },
          ],
          default: '',
        },
        {
          displayName: 'Show Me As',
          name: 'showMeAs',
          type: 'options',
          options: [
            { name: 'Available', value: 'transparent' },
            { name: 'Busy', value: 'opaque' },
          ],
          default: 'opaque',
        },
        {
          displayName: 'Visibility',
          name: 'visibility',
          type: 'options',
          options: [
            { name: 'Default', value: 'default' },
            { name: 'Public', value: 'public' },
            { name: 'Private', value: 'private' },
            { name: 'Confidential', value: 'confidential' },
          ],
          default: 'default',
        },
      ],
    },

    // ============================================================================
    // EVENT: DELETE / GET / UPDATE - Event ID
    // ============================================================================
    {
      displayName: 'Event ID',
      name: 'eventId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['delete', 'get', 'update'],
        },
      },
    },

    // ============================================================================
    // EVENT: GET ALL
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['getAll'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
    },
    {
      displayName: 'After',
      name: 'timeMin',
      type: 'dateTime',
      default: '',
      description: 'At least some part of the event must be after this time',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['getAll'],
        },
      },
    },
    {
      displayName: 'Before',
      name: 'timeMax',
      type: 'dateTime',
      default: '',
      description: 'At least some part of the event must be before this time',
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['getAll'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Query',
          name: 'query',
          type: 'string',
          default: '',
          description: 'Free text search terms',
        },
        {
          displayName: 'Show Deleted',
          name: 'showDeleted',
          type: 'boolean',
          default: false,
        },
        {
          displayName: 'Single Events',
          name: 'singleEvents',
          type: 'boolean',
          default: false,
          description: 'Whether to expand recurring events into instances',
        },
        {
          displayName: 'Timezone',
          name: 'timeZone',
          type: 'string',
          default: '',
        },
      ],
    },

    // ============================================================================
    // EVENT: UPDATE
    // ============================================================================
    {
      displayName: 'Use Default Reminders',
      name: 'useDefaultReminders',
      type: 'boolean',
      default: true,
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['update'],
        },
      },
    },
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'All Day',
          name: 'allday',
          type: 'options',
          options: [
            { name: 'Yes', value: 'yes' },
            { name: 'No', value: 'no' },
          ],
          default: 'no',
        },
        {
          displayName: 'Attendees',
          name: 'attendees',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
        },
        {
          displayName: 'End',
          name: 'end',
          type: 'dateTime',
          default: '',
        },
        {
          displayName: 'Location',
          name: 'location',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Start',
          name: 'start',
          type: 'dateTime',
          default: '',
        },
        {
          displayName: 'Summary',
          name: 'summary',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Visibility',
          name: 'visibility',
          type: 'options',
          options: [
            { name: 'Default', value: 'default' },
            { name: 'Public', value: 'public' },
            { name: 'Private', value: 'private' },
          ],
          default: 'default',
        },
      ],
    },

    // ============================================================================
    // DELETE OPTIONS
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['delete'],
        },
      },
      options: [
        {
          displayName: 'Send Updates',
          name: 'sendUpdates',
          type: 'options',
          options: [
            { name: 'All', value: 'all' },
            { name: 'External Only', value: 'externalOnly' },
            { name: 'None', value: 'none' },
          ],
          default: '',
        },
      ],
    },

    // ============================================================================
    // GET OPTIONS
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['event'],
          operation: ['get'],
        },
      },
      options: [
        {
          displayName: 'Max Attendees',
          name: 'maxAttendees',
          type: 'number',
          default: 0,
        },
        {
          displayName: 'Timezone',
          name: 'timeZone',
          type: 'string',
          default: '',
        },
      ],
    },

    // ============================================================================
    // NOTICE
    // ============================================================================
    {
      displayName: 'This node will use the time zone set in n8n\'s settings, but you can override this in the workflow settings',
      name: 'useN8nTimeZone',
      type: 'notice',
      default: '',
    },
  ],
  codex: {
    categories: ['Productivity'],
    subcategories: {
      Productivity: ['Calendar'],
    },
    alias: ['calendar', 'gcal', 'schedule', 'meeting', 'appointment'],
  },
};

export default googleCalendarNode;
