// lib/nodes/credentials/excel/index.ts

export { MicrosoftExcelOAuth2Api, microsoftExcelOAuth2ApiCredentials } from './MicrosoftExcelOAuth2Api.credentials';

import { MicrosoftExcelOAuth2Api } from './MicrosoftExcelOAuth2Api.credentials';
import type { ICredentialType } from '../types';

export const excelCredentials: ICredentialType[] = [
  new MicrosoftExcelOAuth2Api(),
];

export const excelAuthValueMap: Record<string, string> = {
  oAuth2: 'microsoftExcelOAuth2Api',
};

export type ExcelCredentialType = 'microsoftExcelOAuth2Api';
