// lib/nodes/credentials/shopify/index.ts

export { ShopifyApi, shopifyApiCredentials } from './ShopifyApi.credentials';
export { ShopifyAccessTokenApi, shopifyAccessTokenApiCredentials } from './ShopifyAccessTokenApi.credentials';
export { ShopifyOAuth2Api, shopifyOAuth2ApiCredentials } from './ShopifyOAuth2Api.credentials';

export const shopifyCredentials = [
  'shopifyApi',
  'shopifyAccessTokenApi',
  'shopifyOAuth2Api',
] as const;

export type ShopifyCredentialType = typeof shopifyCredentials[number];

export const shopifyAuthValueMap = {
  apiKey: 'shopifyApi',
  accessToken: 'shopifyAccessTokenApi',
  oAuth2: 'shopifyOAuth2Api',
} as const;
