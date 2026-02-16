// lib/nodes/hubspot/HubspotTrigger.node.ts
// Definición del nodo HubSpot Trigger para n8n
// v1.0: Escucha eventos de CRM via webhooks
// Basado en HubspotTrigger de n8n-nodes-base

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente (mismo icono que HubSpot)
import hubspotIcon from './hubspot.svg';

/**
 * HubSpot Trigger Node - Inicia workflows con eventos de HubSpot CRM
 * Soporta: Developer API webhooks
 * Eventos: Contact, Company, Deal, Ticket, Conversation
 */
export const hubspotTriggerNode: INodeTypeDescription = {
  displayName: 'HubSpot Trigger',
  name: 'n8n-nodes-base.hubspotTrigger',
  icon: hubspotIcon,
  iconColor: '#FF7A59',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  description: 'Starts the workflow when HubSpot events occur',
  defaults: {
    name: 'HubSpot Trigger',
  },

  // Credentials
  credentials: [
    {
      name: 'hubspotDeveloperApi',
      displayName: 'HubSpot Developer API',
      required: true,
    },
  ],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Sales'],
    alias: ['crm', 'contact', 'company', 'deal', 'ticket', 'webhook', 'trigger'],
  },

  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
    {
      name: 'setup',
      httpMethod: 'GET',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Events ----------
    {
      displayName: 'Events',
      name: 'eventsUi',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      placeholder: 'Add Event',
      default: {},
      options: [
        {
          displayName: 'Event',
          name: 'eventValues',
          values: [
            {
              displayName: 'Name',
              name: 'name',
              type: 'options',
              required: true,
              default: 'contact.creation',
              options: [
                // Contact events
                { name: 'Contact Created', value: 'contact.creation', description: 'A contact is created' },
                { name: 'Contact Deleted', value: 'contact.deletion', description: 'A contact is deleted' },
                { name: 'Contact Privacy Deleted', value: 'contact.privacyDeletion', description: 'A contact is deleted for privacy compliance' },
                { name: 'Contact Property Changed', value: 'contact.propertyChange', description: 'A contact property is changed' },
                // Company events
                { name: 'Company Created', value: 'company.creation', description: 'A company is created' },
                { name: 'Company Deleted', value: 'company.deletion', description: 'A company is deleted' },
                { name: 'Company Property Changed', value: 'company.propertyChange', description: 'A company property is changed' },
                // Deal events
                { name: 'Deal Created', value: 'deal.creation', description: 'A deal is created' },
                { name: 'Deal Deleted', value: 'deal.deletion', description: 'A deal is deleted' },
                { name: 'Deal Property Changed', value: 'deal.propertyChange', description: 'A deal property is changed' },
                // Ticket events
                { name: 'Ticket Created', value: 'ticket.creation', description: 'A ticket is created' },
                { name: 'Ticket Deleted', value: 'ticket.deletion', description: 'A ticket is deleted' },
                { name: 'Ticket Property Changed', value: 'ticket.propertyChange', description: 'A ticket property is changed' },
                // Conversation events
                { name: 'Conversation Creation', value: 'conversation.creation', description: 'A new thread is created' },
                { name: 'Conversation Deletion', value: 'conversation.deletion', description: 'A thread is archived or deleted' },
                { name: 'Conversation New Message', value: 'conversation.newMessage', description: 'A new message on a thread' },
                { name: 'Conversation Privacy Deletion', value: 'conversation.privacyDeletion', description: 'A thread is permanently deleted' },
                { name: 'Conversation Property Change', value: 'conversation.propertyChange', description: 'A thread property has changed' },
              ],
            },
            {
              displayName: 'Property Name',
              name: 'property',
              type: 'string',
              default: '',
              placeholder: 'e.g. email, lifecyclestage',
              description: 'The property to watch for changes. Required for propertyChange events.',
              displayOptions: {
                show: {
                  name: [
                    'contact.propertyChange',
                    'company.propertyChange',
                    'deal.propertyChange',
                    'ticket.propertyChange',
                    'conversation.propertyChange',
                  ],
                },
              },
            },
          ],
        },
      ],
    },

    // ---------- Additional Fields ----------
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      options: [
        {
          displayName: 'Max Concurrent Requests',
          name: 'maxConcurrentRequests',
          type: 'number',
          default: 5,
          typeOptions: {
            minValue: 5,
          },
          description: 'Maximum number of concurrent webhook requests HubSpot will send',
        },
      ],
    },
  ],
};

export default hubspotTriggerNode;