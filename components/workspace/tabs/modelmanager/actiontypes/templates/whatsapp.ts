// ═══════════════════════════════════════════════════════════════════
// templates/whatsapp.ts — Connector template for WhatsApp Business Cloud
//
// 5 actions across two resources — Message, Media — via Facebook
// Graph API v18.0.  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
//
// Ontology fit: WhatsApp Business is a strictly outbound delivery
// channel for customer notifications.  Messages are MEDIUM, not
// entity — drive transactional pings and template broadcasts, don't
// populate OTs.  Entity value is thin: `wamid` for delivery
// correlation, normalized `wa_id` for contact dedup, `mediaId` for
// 30-day reuse.  Outside the 24h customer-service window sends MUST
// use pre-approved templates (send-template op).  Inbound messages
// are webhook-driven and live in the trigger adapter, not here.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const whatsappTemplate: ConnectorTemplate = {
  service: 'whatsapp',
  displayName: 'WhatsApp Business Cloud',
  description: 'Send text/media/template messages and manage media assets via WhatsApp Business Cloud (Meta Graph API) — customer notification channel for ontology-driven transactional and broadcast flows',
  category: 'communication',
  nodeNameForIcon: 'whatsapp',

  actions: [
    // ─────────────────────────────────────────────────────────
    // MESSAGE — medium, not entity (capture wamid only for correlation)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'message',
      operation: 'send',
      displayName: 'Send Message',
      description: 'Send a text/location/image/video/audio/document/contacts message within the 24h customer-service window — add input columns for recipientPhoneNumber/messageType/textBody (or mediaLink/mediaId/latitude/longitude), output columns to capture the returned `wamid` and normalized `wa_id` for delivery correlation',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'message',
      operation: 'sendTemplate',
      displayName: 'Send Template Message',
      description: 'Send a pre-approved template (required outside the 24h window) — add input columns for recipientPhoneNumber/template/language/components, output columns to capture `wamid` and `wa_id`. Templates must be pre-registered and approved in WhatsApp Business Manager',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // MEDIA — asset lifecycle (30-day reuse window)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'media',
      operation: 'mediaUpload',
      displayName: 'Upload Media',
      description: 'Upload a media asset to WhatsApp servers — add input columns for mimeType and the binary payload, output columns to capture the returned `id` for reuse across messages within 30 days',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'media',
      operation: 'mediaUrlGet',
      displayName: 'Get Media URL',
      description: 'Resolve a mediaId to its download URL and metadata — add input columns for mediaId, output columns for url/mime_type/sha256/file_size. Download URL is short-lived and requires Authorization header',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'media',
      operation: 'mediaDelete',
      displayName: 'Delete Media',
      description: 'Delete a previously uploaded media asset by mediaId — add input columns to drive the id from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
