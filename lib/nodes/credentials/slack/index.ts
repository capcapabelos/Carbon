// lib/nodes/credentials/slack/index.ts
// Punto de entrada de credenciales Slack

import type { ICredentialType } from '../types';

export { 
  SlackApi, 
  slackApiCredentials,
  slackApiCredentialsProperties,
} from './SlackApi.credentials';

export { 
  SlackOAuth2Api, 
  slackOAuth2ApiCredentials,
  slackOAuth2ApiCredentialsProperties,
} from './SlackOAuth2Api.credentials';

import { slackApiCredentials } from './SlackApi.credentials';
import { slackOAuth2ApiCredentials } from './SlackOAuth2Api.credentials';

/**
 * Tipo de credenciales Slack disponibles
 */
export type SlackCredentialType = 'slackApi' | 'slackOAuth2Api';

/**
 * Array con todas las credenciales de Slack
 */
export const slackCredentials: ICredentialType[] = [
  slackApiCredentials,
  slackOAuth2ApiCredentials,
];

/**
 * Mapeo de valor de autenticación a nombre de credencial
 */
export const slackAuthValueMap: Record<string, string> = {
  accessToken: 'slackApi',
  oAuth2: 'slackOAuth2Api',
};

export default slackCredentials;