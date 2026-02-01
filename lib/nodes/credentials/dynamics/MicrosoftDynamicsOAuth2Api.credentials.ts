// lib/nodes/credentials/dynamics/MicrosoftDynamicsOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '../types';

export class MicrosoftDynamicsOAuth2Api implements ICredentialType {
  name = 'microsoftDynamicsOAuth2Api';
  displayName = 'Microsoft Dynamics OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/';
  
  extends = ['microsoftOAuth2Api'];

  // Para el sistema de tabs
  authValue = 'oAuth2';

  properties: INodeProperties[] = [
    {
      displayName: 'Subdomain',
      name: 'subdomain',
      type: 'string',
      required: true,
      placeholder: 'organization',
      default: '',
      description: 'Your Dynamics 365 subdomain (e.g., "contoso" for contoso.crm.dynamics.com)',
    },
    {
      displayName: 'Region',
      name: 'region',
      type: 'options',
      default: 'crm.dynamics.com',
      options: [
        {
          name: 'Asia Pacific (APAC/ APJ)',
          value: 'crm5.dynamics.com',
        },
        {
          name: 'Australia (OCE)',
          value: 'crm6.dynamics.com',
        },
        {
          name: 'Canada (CAN)',
          value: 'crm3.dynamics.com',
        },
        {
          name: 'China (CHN)',
          value: 'crm.dynamics.cn',
        },
        {
          name: 'Europe, Middle East, Africa (EMEA/ EUR)',
          value: 'crm4.dynamics.com',
        },
        {
          name: 'France (FRA)',
          value: 'crm12.dynamics.com',
        },
        {
          name: 'Germany (GER)',
          value: 'crm16.dynamics.com',
        },
        {
          name: 'India (IND)',
          value: 'crm8.dynamics.com',
        },
        {
          name: 'Japan (JPN)',
          value: 'crm7.dynamics.com',
        },
        {
          name: 'Microsoft Cloud Germany (DEU)',
          value: 'crm.microsoftdynamics.de',
        },
        {
          name: 'North America (NAM)',
          value: 'crm.dynamics.com',
        },
        {
          name: 'North America 2 (US Gov GCC)',
          value: 'crm9.dynamics.com',
        },
        {
          name: 'South Africa (ZAF)',
          value: 'crm14.dynamics.com',
        },
        {
          name: 'South America (LATAM/ SAM)',
          value: 'crm2.dynamics.com',
        },
        {
          name: 'Switzerland (CHE)',
          value: 'crm17.dynamics.com',
        },
        {
          name: 'United Arab Emirates (UAE)',
          value: 'crm15.dynamics.com',
        },
        {
          name: 'United Kingdom (UK/ GBR)',
          value: 'crm11.dynamics.com',
        },
        {
          name: 'United States Government Community Cloud (GCC High)',
          value: 'crm.microsoftdynamics.us',
        },
      ],
      description: 'The region where your Dynamics 365 instance is hosted',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden',
      default: '=openid offline_access https://{{$self.subdomain}}.{{$self.region}}/.default',
    },
    {
      displayName: 'Microsoft Graph API Base URL',
      name: 'graphApiBaseUrl',
      type: 'hidden',
      default: 'https://graph.microsoft.com',
    },
  ];
}

export const microsoftDynamicsOAuth2ApiCredentials = new MicrosoftDynamicsOAuth2Api();