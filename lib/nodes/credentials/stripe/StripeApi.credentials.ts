// lib/nodes/credentials/stripe/StripeApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class StripeApi implements ICredentialType {
  name = 'stripeApi';
  displayName = 'Stripe API';
  documentationUrl = 'https://stripe.com/docs/api';

  // Para el sistema de tabs
  authValue = 'secretKey';

  properties: INodeProperties[] = [
    {
      displayName: 'Secret Key',
      name: 'secretKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The Stripe secret API key',
    },
    {
      displayName: 'Signature Secret',
      name: 'signatureSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description:
        'The signature secret is used to verify the authenticity of requests sent by Stripe',
    },
    {
      displayName:
        'We strongly recommend setting up a <a href="https://stripe.com/docs/webhooks" target="_blank">signing secret</a> to ensure the authenticity of requests.',
      name: 'notice',
      type: 'notice',
      default: '',
      displayOptions: {
        show: {
          signatureSecret: [''],
        },
      },
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.stripe.com/v1',
      url: '/charges',
      headers: {
        Authorization: '=Bearer {{$credentials.secretKey}}',
      },
    },
  };
}

export const stripeApiCredentials = new StripeApi();
