// lib/nodes/hubspot/HubspotTrigger.node.ts
// Definición del nodo HubSpot Trigger para n8n
// v1.0: Escucha eventos de CRM via webhooks
// Basado en HubspotTrigger de n8n-nodes-base

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente (mismo icono que HubSpot)
const hubspotIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNjIuODgzIDY5Ljg4MyI+PHVzZSB4bGluazpocmVmPSIjYSIgeD0iMi40NDIiIHk9IjIuNDQyIi8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxwYXRoIGZpbGw9IiNmODc2MWYiIGZpbGwtcnVsZT0ibm9uemVybyIgc3Ryb2tlPSJub25lIiBkPSJNNTUuNTA0IDMwLjQwMWExNi4yNiAxNi4yNiAwIDAgMC01LjkwNC01Ljg2NGMtMS44NjUtMS4wODQtMy43OTQtMS43NzMtNS45NzItMi4wN3YtNy43OThhNS43MSA1LjcxIDAgMCAwIDMuNTI1LTUuMzU3IDUuODYgNS44NiAwIDAgMC01Ljg1OS01Ljg4OSA1LjkxIDUuOTEgMCAwIDAtNS45MDggNS44ODljMCAyLjM5MyAxLjI3IDQuNDM0IDMuNDUyIDUuMzU3djcuNzU0YTE3IDE3IDAgMCAwLTUuMTk1IDEuNjMxTDEyLjc2OSA4LjI0N2MuMTQ2LS41NTIuMjczLTEuMTIzLjI3My0xLjcyNEE2LjUyIDYuNTIgMCAwIDAgNi41MTkgMCA2LjUyIDYuNTIgMCAwIDAgMCA2LjUyNGE2LjUyMyA2LjUyMyAwIDAgMCA2LjUyNCA2LjUyNCA2LjQ3IDYuNDcgMCAwIDAgMy4zNS0uOTUybDEuMzY3IDEuMDM1IDE4LjcyNiAxMy41MDFjLS45OTEuOTA4LTEuOTE0IDEuOTQzLTIuNjUxIDMuMTA1LTEuNDk0IDIuMzY4LTIuNDA3IDQuOTcxLTIuNDA3IDcuODEzdi41ODZhMTYuNCAxNi40IDAgMCAwIDEuMDI1IDUuNjQ1QzI2LjUgNDUuMzI0IDI3LjMzIDQ2LjczIDI4LjM2MSA0OGwtNi4yMjEgNi4yMzVhNS4wMSA1LjAxIDAgMCAwLTUuMjk4IDEuMTYyYy0uOTQ3Ljk0Mi0xLjQ4IDIuMjI3LTEuNDc1IDMuNTY1cy41MjcgMi42MTIgMS40NzkgMy41NjQgMi4yMjcgMS40OCAzLjU2NSAxLjQ4YTUgNSAwIDAgMCAzLjU2NS0xLjQ4IDUuMDUgNS4wNSAwIDAgMCAxLjQ3NS0zLjU2NCA1IDUgMCAwIDAtLjIzNC0xLjUxNGw2LjQyNi02LjQyNmExNiAxNiAwIDAgMCAyLjg1NiAxLjU2MyAxNi43IDE2LjcgMCAwIDAgNi42ODUgMS40MDZoLjQzOWExNS43NiAxNS43NiAwIDAgMCA3LjYyNy0xLjkyOSAxNS43NyAxNS43NyAwIDAgMCA1Ljk3Ny01LjYzYzEuNDk5LTIuMzkzIDIuMzE5LTUuMDQ0IDIuMzE5LTcuOTU5di0uMTQ2YzAtMi44NjYtLjY2NC01LjUwOC0yLjA1MS03Ljkzem0tNy44NDcgMTMuNDg3Yy0xLjc0MyAxLjkzOC0zLjc1IDMuMTM1LTYuMDE2IDMuMTM1aC0uNDNjLTEuMjk0IDAtMi41NjQtLjM1Ni0zLjc5OS0xLjAxMWE4LjggOC44IDAgMCAxLTMuMzMtMy4wMzJjLS44OTgtMS4yNy0xLjM4Ny0yLjY1Ni0xLjM4Ny00LjEyNnYtLjQzOWMwLTEuNDQ1LjI3OC0yLjgxNy45NzctNC4xMTEuNzQ3LTEuNDY1IDEuNzU4LTIuNTE1IDMuMTAxLTMuMzg5YTcuNiA3LjYgMCAwIDEgNC4yOTctMS4yOTRoLjE0N2MxLjQxNiAwIDIuNzY5LjI3OCA0LjAzOC45MjhhOC41NiA4LjU2IDAgMCAxIDMuMTc0IDIuODg2IDkuMiA5LjIgMCAwIDEgMS40MjEgNC4wNTNsLjAzNC45MTNjMCAxLjk4Ny0uNzYyIDMuODI4LTIuMjggNS40OTh6Ii8+PC9zeW1ib2w+PC9zdmc+';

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
