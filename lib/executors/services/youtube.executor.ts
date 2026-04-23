// lib/executors/services/youtube.executor.ts
// ============================================================================
// YouTube Executor — channels, playlists, playlist items, videos, video categories
// Uses YouTube Data API v3
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const YT_API = 'https://www.googleapis.com/youtube/v3';

export const youtubeExecutor: ServiceExecutor = {
  name: 'YouTube',

  supportedOperations: [
    'channel:get', 'channel:getAll', 'channel:update', 'channel:uploadBanner',
    'playlist:create', 'playlist:delete', 'playlist:get', 'playlist:getAll', 'playlist:update',
    'playlistItem:add', 'playlistItem:delete', 'playlistItem:get', 'playlistItem:getAll',
    'video:delete', 'video:get', 'video:getAll', 'video:rate', 'video:update', 'video:upload',
    'videoCategory:getAll',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Channels
      case 'channel:get':           return await getChannel(parameters, credentials);
      case 'channel:getAll':        return await getAllChannels(parameters, credentials);
      case 'channel:update':        return await updateChannel(parameters, credentials);
      case 'channel:uploadBanner':  return { success: false, error: 'Banner upload requires binary data — use the node directly' };

      // Playlists
      case 'playlist:create':  return await createPlaylist(parameters, credentials);
      case 'playlist:delete':  return await ytFetch('DELETE', `/playlists?id=${parameters.playlistId}`, credentials);
      case 'playlist:get':     return await ytFetch('GET', `/playlists?part=${partStr(parameters)}&id=${parameters.playlistId}`, credentials);
      case 'playlist:getAll':  return await ytPaginate('/playlists', { part: partStr(parameters), mine: true }, parameters, credentials);
      case 'playlist:update':  return await updatePlaylist(parameters, credentials);

      // Playlist Items
      case 'playlistItem:add':    return await addPlaylistItem(parameters, credentials);
      case 'playlistItem:delete': return await ytFetch('DELETE', `/playlistItems?id=${parameters.playlistItemId}`, credentials);
      case 'playlistItem:get':    return await ytFetch('GET', `/playlistItems?part=${partStr(parameters)}&id=${parameters.playlistItemId}`, credentials);
      case 'playlistItem:getAll': return await ytPaginate('/playlistItems', { part: partStr(parameters), playlistId: parameters.playlistId }, parameters, credentials);

      // Videos
      case 'video:delete': return await ytFetch('DELETE', `/videos?id=${parameters.videoId}`, credentials);
      case 'video:get':    return await ytFetch('GET', `/videos?part=${partStr(parameters)}&id=${parameters.videoId}`, credentials);
      case 'video:getAll': return await searchVideos(parameters, credentials);
      case 'video:rate':   return await ytFetch('POST', `/videos/rate?id=${parameters.videoId}&rating=${parameters.rating || 'like'}`, credentials);
      case 'video:update': return await updateVideo(parameters, credentials);
      case 'video:upload': return { success: false, error: 'Video upload requires binary data — use the node directly' };

      // Video Categories
      case 'videoCategory:getAll': return await ytFetch('GET', `/videoCategories?part=snippet&regionCode=${parameters.regionCode || 'US'}`, credentials);

      default:
        return { success: false, error: `YouTube: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await ytFetch('GET', '/channels?part=id&mine=true', credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.oauthTokenData?.access_token || creds.token || '';
}

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

function partStr(params: Record<string, any>): string {
  const parts = params.part || ['*'];
  if (parts.includes('*')) return 'snippet,contentDetails,statistics,status';
  return Array.isArray(parts) ? parts.join(',') : parts;
}

async function ytFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const sep = path.includes('?') ? '&' : '?';
    const url = `${YT_API}${path}`;
    const res = await retryFetch(url, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data?.error || data);
      return { success: false, error: `YouTube API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `YouTube request failed: ${error.message}` };
  }
}

async function ytPaginate(
  path: string,
  qs: Record<string, any>,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 500 : (params.limit || 25);
  const allItems: any[] = [];
  let pageToken: string | undefined;

  while (allItems.length < limit) {
    const parts = Object.entries({ ...qs, maxResults: Math.min(50, limit - allItems.length), ...(pageToken ? { pageToken } : {}) })
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');

    const result = await ytFetch('GET', `${path}?${parts}`, creds);
    if (!result.success) return result;

    allItems.push(...(result.data?.items || []));
    pageToken = result.data?.nextPageToken;
    if (!pageToken || !params.returnAll) break;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

// ============================================================================
// CHANNEL OPERATIONS
// ============================================================================

async function getChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return ytFetch('GET', `/channels?part=${partStr(params)}&id=${params.channelId}`, creds);
}

async function getAllChannels(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return ytPaginate('/channels', { part: partStr(params), mine: true }, params, creds);
}

async function updateChannel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.channelId) return { success: false, error: 'channelId is required' };
  const body: any = { id: params.channelId };
  if (params.brandingSettings) body.brandingSettings = params.brandingSettings;
  return ytFetch('PUT', '/channels?part=brandingSettings', creds, body);
}

// ============================================================================
// PLAYLIST OPERATIONS
// ============================================================================

async function createPlaylist(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };
  const options = params.options || {};
  const body: any = {
    snippet: { title: params.title, description: options.description || '' },
    status: { privacyStatus: options.privacyStatus || 'private' },
  };
  if (options.tags) body.snippet.tags = options.tags.split(',').map((t: string) => t.trim());
  return ytFetch('POST', '/playlists?part=snippet,status', creds, body);
}

async function updatePlaylist(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.playlistId) return { success: false, error: 'playlistId is required' };
  const updates = params.updateFields || {};
  const body: any = { id: params.playlistId, snippet: { title: params.title } };
  if (updates.description) body.snippet.description = updates.description;
  if (updates.privacyStatus) body.status = { privacyStatus: updates.privacyStatus };
  if (updates.tags) body.snippet.tags = updates.tags.split(',').map((t: string) => t.trim());
  return ytFetch('PUT', '/playlists?part=snippet,status', creds, body);
}

// ============================================================================
// PLAYLIST ITEM OPERATIONS
// ============================================================================

async function addPlaylistItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.playlistId || !params.videoId) return { success: false, error: 'playlistId and videoId are required' };
  return ytFetch('POST', '/playlistItems?part=snippet', creds, {
    snippet: {
      playlistId: params.playlistId,
      resourceId: { kind: 'youtube#video', videoId: params.videoId },
    },
  });
}

// ============================================================================
// VIDEO OPERATIONS
// ============================================================================

async function searchVideos(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const qs: Record<string, any> = { part: 'snippet', type: 'video' };

  if (filters.channelId) qs.channelId = filters.channelId;
  if (filters.q) qs.q = filters.q;
  if (filters.publishedAfter) qs.publishedAfter = filters.publishedAfter;
  if (filters.publishedBefore) qs.publishedBefore = filters.publishedBefore;
  if (filters.videoCategoryId) qs.videoCategoryId = filters.videoCategoryId;
  if (filters.videoType && filters.videoType !== 'any') qs.videoType = filters.videoType;

  return ytPaginate('/search', qs, params, creds);
}

async function updateVideo(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.videoId) return { success: false, error: 'videoId is required' };
  const updates = params.updateFields || {};

  const body: any = {
    id: params.videoId,
    snippet: { title: params.title, categoryId: params.categoryId || '' },
    status: {},
  };

  if (updates.description) body.snippet.description = updates.description;
  if (updates.tags) body.snippet.tags = updates.tags.split(',').map((t: string) => t.trim());
  if (updates.privacyStatus) body.status.privacyStatus = updates.privacyStatus;
  if (updates.embeddable !== undefined) body.status.embeddable = updates.embeddable;
  if (updates.publicStatsViewable !== undefined) body.status.publicStatsViewable = updates.publicStatsViewable;
  if (updates.publishAt) body.status.publishAt = updates.publishAt;
  if (updates.license) body.status.license = updates.license;
  if (updates.selfDeclaredMadeForKids !== undefined) body.status.selfDeclaredMadeForKids = updates.selfDeclaredMadeForKids;

  return ytFetch('PUT', '/videos?part=snippet,status,recordingDetails', creds, body);
}
