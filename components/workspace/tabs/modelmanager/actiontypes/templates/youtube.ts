// ═══════════════════════════════════════════════════════════════════
// templates/youtube.ts — Connector template for YouTube
//
// 18 actions across five resources — Channel, Playlist, PlaylistItem,
// Video, VideoCategory — via YouTube Data API v3.  No fields are
// pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.
//
// Ontology fit: YouTube carries strong entity value for content and
// audience analytics — Video (views/likes/comments/duration) and
// Channel (subscriberCount/viewCount) feed creator and marketing-
// attribution OTs.  Playlist/PlaylistItem carry content-organization
// structure.  Binary upload paths (channel banner, video upload) are
// NOT exposed — they require streaming multipart and are handled
// upstream of this action surface.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const youtubeTemplate: ConnectorTemplate = {
  service: 'youtube',
  displayName: 'YouTube',
  description: 'Manage channels, playlists, playlist items, videos and video categories on YouTube via Data API v3 — content-distribution and audience-analytics layer of the marketing stack',
  category: 'marketing',
  nodeNameForIcon: 'youtube',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CHANNEL — creator / brand entity
    // ─────────────────────────────────────────────────────────

    {
      resource: 'channel',
      operation: 'get',
      displayName: 'Get a Channel',
      description: 'Fetch a single channel by channelId — add output columns for snippet.title/description, statistics.subscriberCount/viewCount/videoCount for a creator-analytics OT',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'channel',
      operation: 'getAll',
      displayName: 'Get Many Channels',
      description: 'List channels owned by the authenticated user (mine=true) with pagination — feed a brand-portfolio OT keyed on channel id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'channel',
      operation: 'update',
      displayName: 'Update a Channel',
      description: 'Update channel branding settings (title, description, keywords, country) — add input columns for channelId/brandingSettings, output columns to capture the refreshed channel',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PLAYLIST — content organization
    // ─────────────────────────────────────────────────────────

    {
      resource: 'playlist',
      operation: 'create',
      displayName: 'Create a Playlist',
      description: 'Create a new playlist — add input columns for title/description/privacyStatus/tags, output columns to capture the returned playlist id and kind',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'playlist',
      operation: 'delete',
      displayName: 'Delete a Playlist',
      description: 'Remove a playlist by id — add input columns to drive playlistId from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'playlist',
      operation: 'get',
      displayName: 'Get a Playlist',
      description: 'Fetch a single playlist by id — add output columns for snippet.title/description, contentDetails.itemCount, status.privacyStatus',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'playlist',
      operation: 'getAll',
      displayName: 'Get Many Playlists',
      description: 'List playlists owned by the authenticated user with pagination — feed a content-organization OT keyed on playlist id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'playlist',
      operation: 'update',
      displayName: 'Update a Playlist',
      description: 'Modify a playlist (title, description, privacyStatus, tags) — add input columns for the changes, output columns to capture the refreshed playlist',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PLAYLIST ITEM — playlist × video edge
    // ─────────────────────────────────────────────────────────

    {
      resource: 'playlistItem',
      operation: 'add',
      displayName: 'Add a Playlist Item',
      description: 'Add a video to a playlist — add input columns for playlistId/videoId, output columns to capture the returned playlistItem id and position',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'playlistItem',
      operation: 'delete',
      displayName: 'Delete a Playlist Item',
      description: 'Remove an item from a playlist by playlistItemId — add input columns to drive the id from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'playlistItem',
      operation: 'get',
      displayName: 'Get a Playlist Item',
      description: 'Fetch a single playlist item by id — add output columns for snippet.playlistId/resourceId.videoId/position/publishedAt',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'playlistItem',
      operation: 'getAll',
      displayName: 'Get Many Playlist Items',
      description: 'List items of a playlist with pagination — feed a playlist-membership OT on the (playlistId, videoId) compound edge',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // VIDEO — content + audience analytics (strongest entity value)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'video',
      operation: 'delete',
      displayName: 'Delete a Video',
      description: 'Remove a video by id — add input columns to drive videoId from upstream data. Irreversible',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'video',
      operation: 'get',
      displayName: 'Get a Video',
      description: 'Fetch a single video by id — add output columns for snippet.title/description/tags, contentDetails.duration, statistics.viewCount/likeCount/commentCount, status.privacyStatus',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'video',
      operation: 'getAll',
      displayName: 'Search Videos',
      description: 'Search videos with filters (q, channelId, publishedAfter/Before, videoCategoryId, videoType) — feed a content-analytics OT keyed on video id. Note: search returns snippet only — pair with video:get for statistics',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'video',
      operation: 'rate',
      displayName: 'Rate a Video',
      description: 'Like/dislike/none a video on behalf of the authenticated user — add input columns for videoId/rating. No meaningful return',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'video',
      operation: 'update',
      displayName: 'Update a Video',
      description: 'Modify a video (title, description, tags, categoryId, privacyStatus, embeddable, publishAt, selfDeclaredMadeForKids) — add input columns for the changes, output columns to capture the refreshed video',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // VIDEO CATEGORY — taxonomy reference
    // ─────────────────────────────────────────────────────────

    {
      resource: 'videoCategory',
      operation: 'getAll',
      displayName: 'Get Many Video Categories',
      description: 'List YouTube video categories for a region (regionCode, default US) — add output columns for id/snippet.title/assignable for a taxonomy-reference OT',
      direction: 'read',
      fields: [],
    },
  ],
};
