// lib/nodes/credentials/stripe/index.ts

export { StripeApi, stripeApiCredentials } from './StripeApi.credentials';

import { StripeApi } from './StripeApi.credentials';
import type { ICredentialType } from '../types';

export const stripeCredentials: ICredentialType[] = [
  new StripeApi(),
];

export const stripeAuthValueMap: Record<string, string> = {
  secretKey: 'stripeApi',
};

export type StripeCredentialType = 'stripeApi';
