// ═══════════════════════════════════════════════════════════════════
// templates/outlook.ts — Connector template for Microsoft Outlook
//
// 30 actions across seven resources — Message, Draft, Folder,
// FolderMessage, MessageAttachment, Calendar, CalendarEvent and
// Contact — via Microsoft Graph.  No fields are pre-seeded — the
// user decides which attributes travel in each direction via the
// "Add custom column" buttons.
//
// Ontology guidance (important — descriptions reflect this):
//   • Message / Draft ops are communication medium, not entity —
//     the genuine value is feeding an Activity/Interaction timeline
//     linked to other OT rows (Customer/Deal/Ticket), or extracting
//     signals from bodies, or auditing outbound sends.
//   • Contact / CalendarEvent / Calendar / Folder ARE first-class
//     entities with stable identity — direct OT mirror applies.
//   • MessageAttachment is transport for Document entities — the
//     attachment is the interesting artefact, not the email.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const outlookTemplate: ConnectorTemplate = {
  service: 'outlook',
  displayName: 'Microsoft Outlook',
  description: 'Read emails, send messages, manage drafts, folders, attachments, calendars, events and contacts via Microsoft Graph',
  category: 'communication',
  nodeNameForIcon: 'outlook',

  actions: [
    // ─────────────────────────────────────────────────────────
    // MESSAGE — communication medium, NOT an entity
    // ─────────────────────────────────────────────────────────

    // ── 1. Delete Message ──────────────────────────────────
    {
      resource: 'message',
      operation: 'delete',
      displayName: 'Delete a Message',
      description: 'Remove a message by id — add input columns to drive the messageId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 2. Get Message ─────────────────────────────────────
    {
      resource: 'message',
      operation: 'get',
      displayName: 'Get a Message',
      description: 'Fetch a single message — best used in signal-extraction pipelines that parse the body into structured OT entities (Lead / Ticket / Invoice), rather than mirroring the message itself as a row',
      direction: 'read',
      fields: [],
    },

    // ── 3. Get Many Messages ───────────────────────────────
    {
      resource: 'message',
      operation: 'getAll',
      displayName: 'Get Many Messages',
      description: 'List messages with Graph `@odata.nextLink` pagination and OData `$filter` — best used to feed a cross-channel Activity/Interaction OT (emails + calls + meetings) linked to Customer/Deal, not a standalone email archive',
      direction: 'read',
      fields: [],
    },

    // ── 4. Move Message ────────────────────────────────────
    {
      resource: 'message',
      operation: 'move',
      displayName: 'Move a Message',
      description: 'Relocate a message to a target folder — add input columns for messageId/folderId, output columns to capture the refreshed parentFolderId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Reply Message ───────────────────────────────────
    {
      resource: 'message',
      operation: 'reply',
      displayName: 'Reply to a Message',
      description: 'Send a reply (or reply-all) to an existing message — add input columns for messageId/body/replyAll. Graph accepts (202) with no body; pair with an audit OT if you need receipt tracking',
      direction: 'write',
      fields: [],
    },

    // ── 6. Send Message ────────────────────────────────────
    {
      resource: 'message',
      operation: 'send',
      displayName: 'Send a Message',
      description: 'Send a new email (to/cc/bcc/subject/body/attachments) — the natural dispatch path for OT state changes (e.g. order shipped, ticket closed). Pair with an audit OT to log outbound communications',
      direction: 'write',
      fields: [],
    },

    // ── 7. Update Message ──────────────────────────────────
    {
      resource: 'message',
      operation: 'update',
      displayName: 'Update a Message',
      description: 'Modify message flags (isRead, flag.status, categories) — add input columns to drive the changes, output columns to capture the refreshed message',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // DRAFT — medium, like Message
    // ─────────────────────────────────────────────────────────

    // ── 8. Create Draft ────────────────────────────────────
    {
      resource: 'draft',
      operation: 'create',
      displayName: 'Create a Draft',
      description: 'Create an unsent draft message — add input columns for to/subject/body, output columns to capture the returned draft id for later send',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Delete Draft ────────────────────────────────────
    {
      resource: 'draft',
      operation: 'delete',
      displayName: 'Delete a Draft',
      description: 'Remove a draft by id — add input columns to drive the draftId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. Get Draft ──────────────────────────────────────
    {
      resource: 'draft',
      operation: 'get',
      displayName: 'Get a Draft',
      description: 'Fetch a draft by id — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 11. Send Draft ─────────────────────────────────────
    {
      resource: 'draft',
      operation: 'send',
      displayName: 'Send a Draft',
      description: 'Send a prepared draft as a message — add input columns to drive the draftId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 12. Update Draft ───────────────────────────────────
    {
      resource: 'draft',
      operation: 'update',
      displayName: 'Update a Draft',
      description: 'Edit draft fields (subject/body/recipients) — add input columns to drive the changes, output columns to capture the refreshed draft',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FOLDER — entity (mail folder)
    // ─────────────────────────────────────────────────────────

    // ── 13. Create Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'create',
      displayName: 'Create a Folder',
      description: 'Create a mail folder — add input columns for displayName/parentFolderId, output columns to capture the returned folder id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Delete Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'delete',
      displayName: 'Delete a Folder',
      description: 'Remove a mail folder by id — add input columns to drive the folderId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 15. Get Folder ─────────────────────────────────────
    {
      resource: 'folder',
      operation: 'get',
      displayName: 'Get a Folder',
      description: 'Fetch folder metadata by id — add output columns for displayName/parentFolderId/unreadItemCount/totalItemCount',
      direction: 'read',
      fields: [],
    },

    // ── 16. Get Many Folders ───────────────────────────────
    {
      resource: 'folder',
      operation: 'getAll',
      displayName: 'Get Many Folders',
      description: 'List mail folders — add output columns per folder field to feed an inventory OT keyed on folder id',
      direction: 'read',
      fields: [],
    },

    // ── 17. Update Folder ──────────────────────────────────
    {
      resource: 'folder',
      operation: 'update',
      displayName: 'Update a Folder',
      description: 'Rename a folder — add input columns for folderId/displayName, output columns to capture the refreshed folder',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FOLDER MESSAGE — scoped message listing
    // ─────────────────────────────────────────────────────────

    // ── 18. Get Many Folder Messages ───────────────────────
    {
      resource: 'folderMessage',
      operation: 'getAll',
      displayName: 'Get Many Messages in a Folder',
      description: 'List messages inside a specific folder — same ontology guidance as message:getAll (Activity timeline, not email mirror)',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // MESSAGE ATTACHMENT — transport for Document entities
    // ─────────────────────────────────────────────────────────

    // ── 19. Add Attachment ─────────────────────────────────
    {
      resource: 'messageAttachment',
      operation: 'add',
      displayName: 'Add an Attachment',
      description: 'Attach a file to a message — add input columns for messageId and binary content, output columns to capture the returned attachment metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 20. Download Attachment ────────────────────────────
    {
      resource: 'messageAttachment',
      operation: 'download',
      displayName: 'Download an Attachment',
      description: 'Fetch attachment binary + metadata — natural source for a Document OT (attachment is the artefact, email is the provenance link)',
      direction: 'read',
      fields: [],
    },

    // ── 21. Get Attachment ─────────────────────────────────
    {
      resource: 'messageAttachment',
      operation: 'get',
      displayName: 'Get an Attachment',
      description: 'Fetch attachment metadata by id — add output columns for name/contentType/size',
      direction: 'read',
      fields: [],
    },

    // ── 22. Get Many Attachments ───────────────────────────
    {
      resource: 'messageAttachment',
      operation: 'getAll',
      displayName: 'Get Many Attachments',
      description: 'List attachments on a message — add output columns per attachment field to feed a Document OT linked to the source message',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CALENDAR — entity
    // ─────────────────────────────────────────────────────────

    // ── 23. Get Many Calendars ─────────────────────────────
    {
      resource: 'calendar',
      operation: 'getAll',
      displayName: 'Get Many Calendars',
      description: 'List the user\'s calendars — add output columns per calendar field to feed a calendar-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CALENDAR EVENT — first-class entity (same pattern as Google Calendar)
    // ─────────────────────────────────────────────────────────

    // ── 24. Create Calendar Event ──────────────────────────
    {
      resource: 'calendarEvent',
      operation: 'create',
      displayName: 'Create a Calendar Event',
      description: 'Schedule a new event — add input columns for subject/start/end/attendees/body, output columns to capture the returned event id and webLink',
      direction: 'readwrite',
      fields: [],
    },

    // ── 25. Delete Calendar Event ──────────────────────────
    {
      resource: 'calendarEvent',
      operation: 'delete',
      displayName: 'Delete a Calendar Event',
      description: 'Remove an event by id — add input columns to drive the eventId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 26. Get Calendar Event ─────────────────────────────
    {
      resource: 'calendarEvent',
      operation: 'get',
      displayName: 'Get a Calendar Event',
      description: 'Fetch a single event by id — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 27. Get Many Calendar Events ───────────────────────
    {
      resource: 'calendarEvent',
      operation: 'getAll',
      displayName: 'Get Many Calendar Events',
      description: 'List events with optional time-window filters — add output columns per event field to feed a meeting-inventory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ── 28. Update Calendar Event ──────────────────────────
    {
      resource: 'calendarEvent',
      operation: 'update',
      displayName: 'Update a Calendar Event',
      description: 'Modify event fields — add input columns to drive the changes, output columns to capture the refreshed event',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CONTACT — first-class entity (cleanest fit in this node)
    // ─────────────────────────────────────────────────────────

    // ── 29. Create Contact ─────────────────────────────────
    {
      resource: 'contact',
      operation: 'create',
      displayName: 'Create a Contact',
      description: 'Create a personal contact — add input columns for givenName/surname/emailAddresses/phones/company, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 30. Delete Contact ─────────────────────────────────
    {
      resource: 'contact',
      operation: 'delete',
      displayName: 'Delete a Contact',
      description: 'Remove a contact by id — add input columns to drive the contactId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 31. Get Contact ────────────────────────────────────
    {
      resource: 'contact',
      operation: 'get',
      displayName: 'Get a Contact',
      description: 'Fetch a single contact by id — add output columns for each profile field to read',
      direction: 'read',
      fields: [],
    },

    // ── 32. Get Many Contacts ──────────────────────────────
    {
      resource: 'contact',
      operation: 'getAll',
      displayName: 'Get Many Contacts',
      description: 'List contacts — add output columns per contact field to feed a contact-directory OT (complementary to HubSpot/Dynamics CRM contacts)',
      direction: 'read',
      fields: [],
    },

    // ── 33. Update Contact ─────────────────────────────────
    {
      resource: 'contact',
      operation: 'update',
      displayName: 'Update a Contact',
      description: 'Modify contact fields — add input columns to drive the changes, output columns to capture the refreshed contact',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
