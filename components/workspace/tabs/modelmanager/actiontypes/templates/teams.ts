// ═══════════════════════════════════════════════════════════════════
// templates/teams.ts — Connector template for Microsoft Teams
//
// 17 actions across five resources — Team, Channel, ChannelMessage,
// Chat, ChatMessage and TeamMember — via Microsoft Graph.  No
// fields are pre-seeded — the user decides which attributes travel
// in each direction via the "Add custom column" buttons.
//
// Ontology guidance (reflected in descriptions):
//   • Team / Channel / Chat ARE first-class entities (containers
//     with stable identity).
//   • TeamMember is a relationship edge.
//   • ChannelMessage / ChatMessage are communication medium — NOT
//     entities.  Feed an Activity timeline or signal extraction
//     pipeline; don't mirror them 1:1 as an OT row.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const teamsTemplate: ConnectorTemplate = {
  service: 'teams',
  displayName: 'Microsoft Teams',
  description: 'Manage teams, channels, chats, members and post/read messages via Microsoft Graph',
  category: 'communication',
  nodeNameForIcon: 'teams',

  actions: [
    // ─────────────────────────────────────────────────────────
    // TEAM — entity (container)
    // ─────────────────────────────────────────────────────────

    // ── 1. Get Team ────────────────────────────────────────
    {
      resource: 'team',
      operation: 'get',
      displayName: 'Get a Team',
      description: 'Fetch team details by id — add output columns for displayName/description/visibility/createdDateTime',
      direction: 'read',
      fields: [],
    },

    // ── 2. Get Many Teams ──────────────────────────────────
    {
      resource: 'team',
      operation: 'getAll',
      displayName: 'Get Many Teams',
      description: 'List teams the user is a member of — add output columns per team field to feed a team-inventory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHANNEL — entity (container within Team)
    // ─────────────────────────────────────────────────────────

    // ── 3. Create Channel ──────────────────────────────────
    {
      resource: 'channel',
      operation: 'create',
      displayName: 'Create a Channel',
      description: 'Create a new channel in a team — add input columns for teamId/displayName/description/membershipType, output columns to capture the returned channel id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Get Channel ─────────────────────────────────────
    {
      resource: 'channel',
      operation: 'get',
      displayName: 'Get a Channel',
      description: 'Fetch channel metadata by teamId + channelId — add output columns per field to read',
      direction: 'read',
      fields: [],
    },

    // ── 5. Get Many Channels ───────────────────────────────
    {
      resource: 'channel',
      operation: 'getAll',
      displayName: 'Get Many Channels',
      description: 'List channels in a team — add output columns per channel field to feed a channel-inventory OT linked to the team',
      direction: 'read',
      fields: [],
    },

    // ── 6. Update Channel ──────────────────────────────────
    {
      resource: 'channel',
      operation: 'update',
      displayName: 'Update a Channel',
      description: 'Modify channel displayName/description — add input columns to drive the changes, output columns to capture the refreshed channel',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete Channel ──────────────────────────────────
    {
      resource: 'channel',
      operation: 'delete',
      displayName: 'Delete a Channel',
      description: 'Remove a channel by teamId + channelId — add input columns to drive both ids from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHANNEL MESSAGE — communication medium, NOT an entity
    // ─────────────────────────────────────────────────────────

    // ── 8. Post Channel Message ────────────────────────────
    {
      resource: 'channelMessage',
      operation: 'create',
      displayName: 'Post a Channel Message',
      description: 'Post a message to a channel — the natural dispatch path for OT state changes (alerts, notifications). Pair with an audit OT to capture the returned messageId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Get Many Channel Messages ───────────────────────
    {
      resource: 'channelMessage',
      operation: 'getAll',
      displayName: 'Get Many Channel Messages',
      description: 'List recent messages in a channel — best used to feed a cross-channel Activity OT linked to Customer/Project, or to parse bodies for signal extraction (Lead/Ticket creation). Don\'t mirror messages 1:1',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHAT — entity (peer container, 1:1 or group)
    // ─────────────────────────────────────────────────────────

    // ── 10. Create Chat ────────────────────────────────────
    {
      resource: 'chat',
      operation: 'create',
      displayName: 'Create a Chat',
      description: 'Initiate a 1:1 or group chat — add input columns for chatType/members, output columns to capture the returned chat id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 11. Get Chat ───────────────────────────────────────
    {
      resource: 'chat',
      operation: 'get',
      displayName: 'Get a Chat',
      description: 'Fetch chat metadata by id — add output columns for chatType/topic/createdDateTime/members',
      direction: 'read',
      fields: [],
    },

    // ── 12. Get Many Chats ─────────────────────────────────
    {
      resource: 'chat',
      operation: 'getAll',
      displayName: 'Get Many Chats',
      description: 'List the user\'s chats — add output columns per chat field to feed a chat-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHAT MESSAGE — communication medium, NOT an entity
    // ─────────────────────────────────────────────────────────

    // ── 13. Send Chat Message ──────────────────────────────
    {
      resource: 'chatMessage',
      operation: 'create',
      displayName: 'Send a Chat Message',
      description: 'Send a message in a 1:1 or group chat — natural outbound dispatch for small-group notifications. Pair with an audit OT to capture the returned messageId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Get Chat Message ───────────────────────────────
    {
      resource: 'chatMessage',
      operation: 'get',
      displayName: 'Get a Chat Message',
      description: 'Fetch a single chat message — use in signal-extraction pipelines that parse body into structured OT entities, not as a standalone row',
      direction: 'read',
      fields: [],
    },

    // ── 15. Get Many Chat Messages ─────────────────────────
    {
      resource: 'chatMessage',
      operation: 'getAll',
      displayName: 'Get Many Chat Messages',
      description: 'List recent messages in a chat — feed a cross-channel Activity timeline or signal-extraction, not an email-style archive',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TEAM MEMBER — relationship edge
    // ─────────────────────────────────────────────────────────

    // ── 16. Add Team Member ────────────────────────────────
    {
      resource: 'teamMember',
      operation: 'add',
      displayName: 'Add a Team Member',
      description: 'Invite a user to a team — add input columns for teamId/userId/roles, output columns to capture the returned membership id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 17. Get Many Team Members ──────────────────────────
    {
      resource: 'teamMember',
      operation: 'getAll',
      displayName: 'Get Many Team Members',
      description: 'List members of a team — add output columns per member field to feed a TeamMembership OT linking Entra users to Teams',
      direction: 'read',
      fields: [],
    },
  ],
};
