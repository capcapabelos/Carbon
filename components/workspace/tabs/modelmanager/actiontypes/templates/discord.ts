// ═══════════════════════════════════════════════════════════════════
// templates/discord.ts — Connector template for Discord
//
// 10 actions across three resources — Message, Channel and Member.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const discordTemplate: ConnectorTemplate = {
  service: 'discord',
  displayName: 'Discord',
  description: 'Send messages to Discord channels, inspect members, and manage channel lifecycle across guilds',
  category: 'communication',
  nodeNameForIcon: 'discord',

  actions: [
    // ─────────────────────────────────────────────────────────
    // MESSAGE
    // ─────────────────────────────────────────────────────────

    // ── 1. Send Message ────────────────────────────────────
    {
      resource: 'message',
      operation: 'send',
      displayName: 'Send a Message',
      description: 'Post a message to a channel (2000 char plain-text cap) — add input columns for channelId/content, output columns to capture the returned Message ID / timestamp / author for audit',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Get Message ─────────────────────────────────────
    {
      resource: 'message',
      operation: 'get',
      displayName: 'Get a Message',
      description: 'Fetch a single message by channel+message ID — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 3. Get Many Messages ───────────────────────────────
    {
      resource: 'message',
      operation: 'getAll',
      displayName: 'Get Many Messages',
      description: 'List messages from a channel — add output columns for each message field. Capped at 100 per request today; cursor pagination is not yet wired up, so deep histories need multiple limit-offset calls',
      direction: 'read',
      fields: [],
    },

    // ── 4. Delete Message ──────────────────────────────────
    {
      resource: 'message',
      operation: 'delete',
      displayName: 'Delete a Message',
      description: 'Remove a message by channel+message ID — add input columns to drive both identifiers from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHANNEL
    // ─────────────────────────────────────────────────────────

    // ── 5. Create Channel ──────────────────────────────────
    {
      resource: 'channel',
      operation: 'create',
      displayName: 'Create a Channel',
      description: 'Create a new channel in a guild — add input columns for guildId/channelName/channelTopic, output columns to capture the returned Channel ID and metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 6. Delete Channel ──────────────────────────────────
    {
      resource: 'channel',
      operation: 'delete',
      displayName: 'Delete a Channel',
      description: 'Remove a channel by guild+channel ID — add input columns to drive both identifiers from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 7. Get Channel ─────────────────────────────────────
    {
      resource: 'channel',
      operation: 'get',
      displayName: 'Get a Channel',
      description: 'Fetch a single channel by guild+channel ID — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 8. Get Many Channels ───────────────────────────────
    {
      resource: 'channel',
      operation: 'getAll',
      displayName: 'Get Many Channels',
      description: 'List channels in a guild — add output columns for each channel field to feed an inventory OT. Discord returns all channels in one call, so no pagination needed here',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // MEMBER
    // ─────────────────────────────────────────────────────────

    // ── 9. Get Member ──────────────────────────────────────
    {
      resource: 'member',
      operation: 'get',
      displayName: 'Get a Member',
      description: 'Fetch a guild member by guild+user ID — add output columns for user profile, nickname, roles and joined_at',
      direction: 'read',
      fields: [],
    },

    // ── 10. Get Many Members ───────────────────────────────
    {
      resource: 'member',
      operation: 'getAll',
      displayName: 'Get Many Members',
      description: 'List members of a guild — add output columns to feed a community inventory OT. Capped per request today; Discord\'s `after` cursor is not yet wired up, so very large guilds need repeated calls',
      direction: 'read',
      fields: [],
    },
  ],
};
