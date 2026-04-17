// lib/nodes/credentials/whatsapp/index.ts

export { WhatsAppApi, whatsAppApiCredentials } from './WhatsAppApi.credentials';
export { WhatsAppTriggerApi, whatsAppTriggerApiCredentials } from './WhatsAppTriggerApi.credentials';

import { WhatsAppApi } from './WhatsAppApi.credentials';
import { WhatsAppTriggerApi } from './WhatsAppTriggerApi.credentials';
import type { ICredentialType } from '../types';

export const whatsappCredentials: ICredentialType[] = [
  new WhatsAppApi(),
  new WhatsAppTriggerApi(),
];

export const whatsappAuthValueMap: Record<string, string> = {
  accessToken: 'whatsAppApi',
  oAuth2: 'whatsAppTriggerApi',
};

export type WhatsAppCredentialType = 'whatsAppApi' | 'whatsAppTriggerApi';
