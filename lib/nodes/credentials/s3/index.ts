// lib/nodes/credentials/s3/index.ts
export { S3, s3Credentials, s3CredentialsProperties } from './S3.credentials';

import type { ICredentialType } from '../types';
import { S3 } from './S3.credentials';

export type S3CredentialType = 's3';

export const s3AllCredentials: ICredentialType[] = [new S3()];

export const s3AuthValueMap: Record<string, string> = {
  s3: 's3',
};
