// lib/nodes/credentials/mailchimp/index.ts

export { MailchimpApi, mailchimpApiCredentials } from './MailchimpApi.credentials';
export { MailchimpOAuth2Api, mailchimpOAuth2ApiCredentials } from './MailchimpOAuth2Api.credentials';

import { MailchimpApi } from './MailchimpApi.credentials';
import { MailchimpOAuth2Api } from './MailchimpOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const mailchimpCredentials: ICredentialType[] = [
  new MailchimpApi(),
  new MailchimpOAuth2Api(),
];

export const mailchimpAuthValueMap: Record<string, string> = {
  apiKey: 'mailchimpApi',
  oAuth2: 'mailchimpOAuth2Api',
};

export type MailchimpCredentialType = 'mailchimpApi' | 'mailchimpOAuth2Api';
