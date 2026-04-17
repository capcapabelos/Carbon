// lib/nodes/credentials/jira/index.ts
// Exportaciones de credenciales Jira

import { 
  JiraSoftwareCloudApiCredentials, 
  jiraSoftwareCloudApiCredentials 
} from './JiraSoftwareCloudApi.credentials';

import { 
  JiraSoftwareServerApiCredentials, 
  jiraSoftwareServerApiCredentials 
} from './JiraSoftwareServerApi.credentials';

import { 
  JiraSoftwareServerPatApiCredentials, 
  jiraSoftwareServerPatApiCredentials 
} from './JiraSoftwareServerPatApi.credentials';

// Re-exportar
export { 
  JiraSoftwareCloudApiCredentials, 
  jiraSoftwareCloudApiCredentials,
  JiraSoftwareServerApiCredentials, 
  jiraSoftwareServerApiCredentials,
  JiraSoftwareServerPatApiCredentials, 
  jiraSoftwareServerPatApiCredentials,
};

// Tipos de credenciales disponibles
export const jiraCredentialTypes = [
  'jiraSoftwareCloudApi',
  'jiraSoftwareServerApi', 
  'jiraSoftwareServerPatApi',
] as const;

export type JiraCredentialType = typeof jiraCredentialTypes[number];

// Auth value map (jiraVersion -> credential name)
export const jiraAuthValueMap = {
  cloud: 'jiraSoftwareCloudApi',
  server: 'jiraSoftwareServerApi',
  serverPat: 'jiraSoftwareServerPatApi',
} as const;

// Array de todas las credenciales de Jira
export const jiraCredentialsArray = [
  jiraSoftwareCloudApiCredentials,
  jiraSoftwareServerApiCredentials,
  jiraSoftwareServerPatApiCredentials,
];

// Alias para compatibilidad
export const jiraCredentials = jiraCredentialsArray;
