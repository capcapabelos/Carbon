// lib/nodes/credentials/activeCampaign/index.ts
export { ActiveCampaignApi, activeCampaignApiCredentials } from './ActiveCampaignApi.credentials';

export const activeCampaignCredentials = ['activeCampaignApi'] as const;
export type ActiveCampaignCredentialType = typeof activeCampaignCredentials[number];
export const activeCampaignAuthValueMap = { apiKey: 'activeCampaignApi' } as const;
