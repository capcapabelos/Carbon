// lib/nodes/youtube/YouTube.node.ts
// Nodo YouTube - Consume YouTube API

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const youtubeNode: INodeTypeDescription = {
  displayName: 'YouTube',
  name: 'n8n-nodes-base.youTube',
  icon: 'file:youtube.svg',
  iconColor: '#FF0000',
  group: ['input'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume YouTube API',
  defaults: {
    name: 'YouTube',
  },
  
  credentials: [
    {
      name: 'youTubeOAuth2Api',
      displayName: 'YouTube OAuth2',
      required: true,
    },
  ],
  
  inputs: ['main'],
  outputs: ['main'],
  
  codex: {
    categories: ['Marketing'],
    subcategories: {
      Marketing: ['Content', 'Video'],
    },
    alias: ['video', 'channel', 'playlist', 'google', 'stream', 'upload'],
  },
  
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
          name: 'Channel',
          value: 'channel',
        },
        {
          name: 'Playlist',
          value: 'playlist',
        },
        {
          name: 'Playlist Item',
          value: 'playlistItem',
        },
        {
          name: 'Video',
          value: 'video',
        },
        {
          name: 'Video Category',
          value: 'videoCategory',
        },
      ],
      default: 'channel',
    },
    
    // ============================================================================
    // CHANNEL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['channel'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Retrieve a channel',
          action: 'Get a channel',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many channels',
          action: 'Get many channels',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a channel',
          action: 'Update a channel',
        },
        {
          name: 'Upload Banner',
          value: 'uploadBanner',
          description: 'Upload a channel banner',
          action: 'Upload a channel banner',
        },
      ],
      default: 'getAll',
    },
    
    // ============================================================================
    // PLAYLIST OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['playlist'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a playlist',
          action: 'Create a playlist',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a playlist',
          action: 'Delete a playlist',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a playlist',
          action: 'Get a playlist',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many playlists',
          action: 'Get many playlists',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a playlist',
          action: 'Update a playlist',
        },
      ],
      default: 'getAll',
    },
    
    // ============================================================================
    // PLAYLIST ITEM OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['playlistItem'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add a video to a playlist',
          action: 'Add video to playlist',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a playlist item',
          action: 'Delete a playlist item',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a playlist item',
          action: 'Get a playlist item',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many playlist items',
          action: 'Get many playlist items',
        },
      ],
      default: 'getAll',
    },
    
    // ============================================================================
    // VIDEO OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['video'],
        },
      },
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a video',
          action: 'Delete a video',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a video',
          action: 'Get a video',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many videos',
          action: 'Get many videos',
        },
        {
          name: 'Rate',
          value: 'rate',
          description: 'Rate a video',
          action: 'Rate a video',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a video',
          action: 'Update a video',
        },
        {
          name: 'Upload',
          value: 'upload',
          description: 'Upload a video',
          action: 'Upload a video',
        },
      ],
      default: 'getAll',
    },
    
    // ============================================================================
    // VIDEO CATEGORY OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['videoCategory'],
        },
      },
      options: [
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many video categories',
          action: 'Get many video categories',
        },
      ],
      default: 'getAll',
    },
    
    // ============================================================================
    // CHANNEL FIELDS
    // ============================================================================
    
    // Channel ID (for get, update, uploadBanner)
    {
      displayName: 'Channel ID',
      name: 'channelId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['get', 'update', 'uploadBanner'],
        },
      },
      default: '',
      description: 'ID of the channel',
    },
    
    // Fields (part) for channel
    {
      displayName: 'Fields',
      name: 'part',
      type: 'multiOptions',
      options: [
        { name: '*', value: '*' },
        { name: 'Branding Settings', value: 'brandingSettings' },
        { name: 'Content Details', value: 'contentDetails' },
        { name: 'Content Owner Details', value: 'contentOwnerDetails' },
        { name: 'ID', value: 'id' },
        { name: 'Localizations', value: 'localizations' },
        { name: 'Snippet', value: 'snippet' },
        { name: 'Statistics', value: 'statistics' },
        { name: 'Status', value: 'status' },
        { name: 'Topic Details', value: 'topicDetails' },
      ],
      required: true,
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['get', 'getAll'],
        },
      },
      default: ['*'],
      description: 'The fields to include in the response',
    },
    
    // Binary property for upload banner
    {
      displayName: 'Input Binary Field',
      name: 'binaryProperty',
      type: 'string',
      required: true,
      hint: 'The name of the input binary field containing the file to be uploaded',
      displayOptions: {
        show: {
          resource: ['channel'],
          operation: ['uploadBanner'],
        },
      },
      default: 'data',
    },
    
    // ============================================================================
    // PLAYLIST FIELDS
    // ============================================================================
    
    // Playlist ID
    {
      displayName: 'Playlist ID',
      name: 'playlistId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['playlist'],
          operation: ['get', 'delete', 'update'],
        },
      },
      default: '',
    },
    
    // Title for playlist create/update
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['playlist'],
          operation: ['create', 'update'],
        },
      },
      default: '',
      description: "The playlist's title",
    },
    
    // Fields for playlist
    {
      displayName: 'Fields',
      name: 'part',
      type: 'multiOptions',
      options: [
        { name: '*', value: '*' },
        { name: 'Content Details', value: 'contentDetails' },
        { name: 'ID', value: 'id' },
        { name: 'Localizations', value: 'localizations' },
        { name: 'Player', value: 'player' },
        { name: 'Snippet', value: 'snippet' },
        { name: 'Status', value: 'status' },
      ],
      required: true,
      displayOptions: {
        show: {
          resource: ['playlist'],
          operation: ['get', 'getAll'],
        },
      },
      default: ['*'],
    },
    
    // ============================================================================
    // PLAYLIST ITEM FIELDS
    // ============================================================================
    
    // Playlist Item ID
    {
      displayName: 'Playlist Item ID',
      name: 'playlistItemId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['playlistItem'],
          operation: ['get', 'delete'],
        },
      },
      default: '',
    },
    
    // Playlist ID for playlist items
    {
      displayName: 'Playlist ID',
      name: 'playlistId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['playlistItem'],
          operation: ['add', 'getAll'],
        },
      },
      default: '',
    },
    
    // Video ID for adding to playlist
    {
      displayName: 'Video ID',
      name: 'videoId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['playlistItem'],
          operation: ['add'],
        },
      },
      default: '',
      description: 'ID of the video to add to the playlist',
    },
    
    // Fields for playlist item
    {
      displayName: 'Fields',
      name: 'part',
      type: 'multiOptions',
      options: [
        { name: '*', value: '*' },
        { name: 'Content Details', value: 'contentDetails' },
        { name: 'ID', value: 'id' },
        { name: 'Snippet', value: 'snippet' },
        { name: 'Status', value: 'status' },
      ],
      required: true,
      displayOptions: {
        show: {
          resource: ['playlistItem'],
          operation: ['get', 'getAll'],
        },
      },
      default: ['*'],
    },
    
    // ============================================================================
    // VIDEO FIELDS
    // ============================================================================
    
    // Video ID
    {
      displayName: 'Video ID',
      name: 'videoId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['get', 'delete', 'rate', 'update'],
        },
      },
      default: '',
    },
    
    // Title for video upload/update
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['upload', 'update'],
        },
      },
      default: '',
    },
    
    // Region Code
    {
      displayName: 'Region Code',
      name: 'regionCode',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['video', 'videoCategory'],
          operation: ['upload', 'update', 'getAll'],
        },
      },
      default: '',
      placeholder: 'US',
      description: 'ISO 3166-1 alpha-2 country code',
    },
    
    // Category ID
    {
      displayName: 'Category ID',
      name: 'categoryId',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['upload', 'update'],
        },
      },
      default: '',
      description: 'The video category ID',
    },
    
    // Binary property for video upload
    {
      displayName: 'Input Binary Field',
      name: 'binaryProperty',
      type: 'string',
      required: true,
      hint: 'The name of the input binary field containing the file to be uploaded',
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['upload'],
        },
      },
      default: 'data',
    },
    
    // Rating
    {
      displayName: 'Rating',
      name: 'rating',
      type: 'options',
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['rate'],
        },
      },
      options: [
        {
          name: 'Dislike',
          value: 'dislike',
          description: 'Records that the authenticated user disliked the video',
        },
        {
          name: 'Like',
          value: 'like',
          description: 'Records that the authenticated user liked the video',
        },
        {
          name: 'None',
          value: 'none',
          description: 'Removes any rating that the authenticated user had previously set',
        },
      ],
      default: 'like',
    },
    
    // Fields for video
    {
      displayName: 'Fields',
      name: 'part',
      type: 'multiOptions',
      options: [
        { name: '*', value: '*' },
        { name: 'Content Details', value: 'contentDetails' },
        { name: 'ID', value: 'id' },
        { name: 'Live Streaming Details', value: 'liveStreamingDetails' },
        { name: 'Localizations', value: 'localizations' },
        { name: 'Player', value: 'player' },
        { name: 'Recording Details', value: 'recordingDetails' },
        { name: 'Snippet', value: 'snippet' },
        { name: 'Statistics', value: 'statistics' },
        { name: 'Status', value: 'status' },
        { name: 'Topic Details', value: 'topicDetails' },
      ],
      required: true,
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['get'],
        },
      },
      default: ['*'],
    },
    
    // ============================================================================
    // COMMON FIELDS
    // ============================================================================
    
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 50,
      },
      default: 25,
      description: 'Max number of results to return',
    },
    
    // ============================================================================
    // OPTIONS / ADDITIONAL FIELDS
    // ============================================================================
    
    // Options for playlist create
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['playlist'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: "The playlist's description",
        },
        {
          displayName: 'Privacy Status',
          name: 'privacyStatus',
          type: 'options',
          options: [
            { name: 'Private', value: 'private' },
            { name: 'Public', value: 'public' },
            { name: 'Unlisted', value: 'unlisted' },
          ],
          default: 'private',
          description: "The playlist's privacy status",
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Keyword tags associated with the playlist (comma-separated)',
        },
      ],
    },
    
    // Options for video upload
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['upload'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: "The video's description",
        },
        {
          displayName: 'Embeddable',
          name: 'embeddable',
          type: 'boolean',
          default: false,
          description: 'Whether the video can be embedded on another website',
        },
        {
          displayName: 'License',
          name: 'license',
          type: 'options',
          options: [
            { name: 'Creative Common', value: 'creativeCommon' },
            { name: 'YouTube', value: 'youtube' },
          ],
          default: 'youtube',
          description: "The video's license",
        },
        {
          displayName: 'Notify Subscribers',
          name: 'notifySubscribers',
          type: 'boolean',
          default: false,
          description: 'Whether YouTube should send a notification about the new video to subscribers',
        },
        {
          displayName: 'Privacy Status',
          name: 'privacyStatus',
          type: 'options',
          options: [
            { name: 'Private', value: 'private' },
            { name: 'Public', value: 'public' },
            { name: 'Unlisted', value: 'unlisted' },
          ],
          default: 'private',
          description: "The video's privacy status",
        },
        {
          displayName: 'Public Stats Viewable',
          name: 'publicStatsViewable',
          type: 'boolean',
          default: true,
          description: 'Whether the extended video statistics are publicly viewable',
        },
        {
          displayName: 'Publish At',
          name: 'publishAt',
          type: 'dateTime',
          default: '',
          description: 'Date and time when the video should be published (requires private status)',
        },
        {
          displayName: 'Recording Date',
          name: 'recordingDate',
          type: 'dateTime',
          default: '',
          description: 'The date and time when the video was recorded',
        },
        {
          displayName: 'Self Declared Made For Kids',
          name: 'selfDeclaredMadeForKids',
          type: 'boolean',
          default: false,
          description: 'Whether the video is designated as child-directed',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Keyword tags associated with the video (comma-separated)',
        },
      ],
    },
    
    // Filters for video getAll
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Channel ID',
          name: 'channelId',
          type: 'string',
          default: '',
          description: 'Only return videos from this channel',
        },
        {
          displayName: 'For Developer',
          name: 'forDeveloper',
          type: 'boolean',
          default: false,
          description: 'Restrict to videos uploaded via the developer\'s application',
        },
        {
          displayName: 'Published After',
          name: 'publishedAfter',
          type: 'dateTime',
          default: '',
          description: 'Only return videos created at or after this time',
        },
        {
          displayName: 'Published Before',
          name: 'publishedBefore',
          type: 'dateTime',
          default: '',
          description: 'Only return videos created before or at this time',
        },
        {
          displayName: 'Query',
          name: 'q',
          type: 'string',
          default: '',
          description: 'Search query term',
        },
        {
          displayName: 'Video Category ID',
          name: 'videoCategoryId',
          type: 'string',
          default: '',
          description: 'Filter by video category',
        },
        {
          displayName: 'Video Type',
          name: 'videoType',
          type: 'options',
          options: [
            { name: 'Any', value: 'any' },
            { name: 'Episode', value: 'episode' },
            { name: 'Movie', value: 'movie' },
          ],
          default: 'any',
          description: 'Restrict to a particular type of videos',
        },
      ],
    },
    
    // Update fields for playlist
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['playlist'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: "The playlist's description",
        },
        {
          displayName: 'Privacy Status',
          name: 'privacyStatus',
          type: 'options',
          options: [
            { name: 'Private', value: 'private' },
            { name: 'Public', value: 'public' },
            { name: 'Unlisted', value: 'unlisted' },
          ],
          default: '',
          description: "The playlist's privacy status",
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Keyword tags associated with the playlist (comma-separated)',
        },
      ],
    },
    
    // Update fields for video
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['video'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: "The video's description",
        },
        {
          displayName: 'Embeddable',
          name: 'embeddable',
          type: 'boolean',
          default: false,
          description: 'Whether the video can be embedded on another website',
        },
        {
          displayName: 'License',
          name: 'license',
          type: 'options',
          options: [
            { name: 'Creative Common', value: 'creativeCommon' },
            { name: 'YouTube', value: 'youtube' },
          ],
          default: '',
          description: "The video's license",
        },
        {
          displayName: 'Privacy Status',
          name: 'privacyStatus',
          type: 'options',
          options: [
            { name: 'Private', value: 'private' },
            { name: 'Public', value: 'public' },
            { name: 'Unlisted', value: 'unlisted' },
          ],
          default: '',
          description: "The video's privacy status",
        },
        {
          displayName: 'Public Stats Viewable',
          name: 'publicStatsViewable',
          type: 'boolean',
          default: true,
          description: 'Whether the extended video statistics are publicly viewable',
        },
        {
          displayName: 'Publish At',
          name: 'publishAt',
          type: 'dateTime',
          default: '',
          description: 'Date and time when the video should be published',
        },
        {
          displayName: 'Recording Date',
          name: 'recordingDate',
          type: 'dateTime',
          default: '',
          description: 'The date and time when the video was recorded',
        },
        {
          displayName: 'Self Declared Made For Kids',
          name: 'selfDeclaredMadeForKids',
          type: 'boolean',
          default: false,
          description: 'Whether the video is designated as child-directed',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Keyword tags associated with the video (comma-separated)',
        },
      ],
    },
  ],
};

export default youtubeNode;
