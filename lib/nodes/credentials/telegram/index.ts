// lib/nodes/credentials/telegram/index.ts

export { TelegramApi, telegramApiCredentials } from './TelegramApi.credentials';

import { TelegramApi } from './TelegramApi.credentials';
import type { ICredentialType } from '../types';

export const telegramCredentials: ICredentialType[] = [
  new TelegramApi(),
];

export const telegramAuthValueMap: Record<string, string> = {
  accessToken: 'telegramApi',
};

export type TelegramCredentialType = 'telegramApi';
