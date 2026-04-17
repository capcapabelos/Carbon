// lib/nodes/credentials/discord/index.ts
export { DiscordBotApi, discordBotApiCredentials } from './DiscordBotApi.credentials';
export { DiscordOAuth2Api, discordOAuth2ApiCredentials } from './DiscordOAuth2Api.credentials';
export { DiscordWebhookApi, discordWebhookApiCredentials } from './DiscordWebhookApi.credentials';

export const discordCredentials = [
  'discordBotApi',
  'discordOAuth2Api', 
  'discordWebhookApi',
] as const;

export type DiscordCredentialType = typeof discordCredentials[number];

export const discordAuthValueMap = {
  botToken: 'discordBotApi',
  oAuth2: 'discordOAuth2Api',
  webhook: 'discordWebhookApi',
} as const;
