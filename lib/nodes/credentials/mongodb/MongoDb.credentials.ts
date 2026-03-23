import type { ICredentialType, ICredentialTestRequest } from '../types';

export class MongoDb implements ICredentialType {
  name = 'mongoDb';
  displayName = 'MongoDB';
  authValue = 'connectionString';
  documentationUrl = 'https://www.mongodb.com/docs/manual/reference/connection-string/';

  properties = [
    {
      displayName: 'Configuration Type',
      name: 'configurationType',
      type: 'options' as const,
      options: [
        { name: 'Connection String', value: 'connectionString' },
        { name: 'Values', value: 'values' },
      ],
      default: 'values',
      description: 'How to specify the MongoDB connection',
    },
    {
      displayName: 'Connection String',
      name: 'connectionString',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      placeholder: 'mongodb+srv://user:pass@cluster.mongodb.net/dbname',
      description: 'Full MongoDB connection string',
      displayOptions: { show: { configurationType: ['connectionString'] } },
    },
    {
      displayName: 'Host',
      name: 'host',
      type: 'string' as const,
      default: 'localhost',
      description: 'MongoDB host address',
      displayOptions: { show: { configurationType: ['values'] } },
    },
    {
      displayName: 'Port',
      name: 'port',
      type: 'number' as const,
      default: 27017,
      displayOptions: { show: { configurationType: ['values'] } },
    },
    {
      displayName: 'Database',
      name: 'database',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Database name',
      displayOptions: { show: { configurationType: ['values'] } },
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string' as const,
      default: '',
      displayOptions: { show: { configurationType: ['values'] } },
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string' as const,
      default: '',
      typeOptions: { password: true },
      displayOptions: { show: { configurationType: ['values'] } },
    },
    {
      displayName: 'Use TLS',
      name: 'tls',
      type: 'boolean' as const,
      default: false,
      description: 'Whether to use TLS for the connection',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      method: 'POST',
      url: '/test-connection',
      body: { type: 'mongodb' },
    },
  };
}

export const mongoDbCredentials = new MongoDb();
