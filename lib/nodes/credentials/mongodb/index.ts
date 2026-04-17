// lib/nodes/credentials/mongoDb/index.ts

export { MongoDb, mongoDbCredentials } from './MongoDb.credentials';

import { MongoDb } from './MongoDb.credentials';
import type { ICredentialType } from '../types';

export const mongoDbCredentialsList: ICredentialType[] = [
  new MongoDb(),
];

export const mongoDbAuthValueMap: Record<string, string> = {
  connectionString: 'mongoDb',
};

export type MongoDbCredentialType = 'mongoDb';
