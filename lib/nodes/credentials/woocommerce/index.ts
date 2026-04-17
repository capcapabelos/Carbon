// lib/nodes/credentials/woocommerce/index.ts

export { WooCommerceApi, wooCommerceApiCredentials } from './WooCommerceApi.credentials';

import { WooCommerceApi } from './WooCommerceApi.credentials';
import type { ICredentialType } from '../types';

export const wooCommerceCredentials: ICredentialType[] = [
  new WooCommerceApi(),
];

export const wooCommerceAuthValueMap: Record<string, string> = {
  wooCommerceApi: 'wooCommerceApi',
};

export type WooCommerceCredentialType = 'wooCommerceApi';
