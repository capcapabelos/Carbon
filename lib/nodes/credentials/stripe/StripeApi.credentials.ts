import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class StripeApi implements ICredentialType {
  name = 'stripeApi';
  displayName = 'Stripe API';
  authValue = 'apiKey';
  documentationUrl = 'https://dashboard.stripe.com/apikeys';

  properties = [
    {
      displayName: 'Secret Key',
      name: 'apiKey',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      placeholder: 'sk_live_...',
      description: 'Your Stripe Secret Key (starts with sk_live_ or sk_test_)',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{apiKey}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.stripe.com',
      url: '/v1/balance',
      method: 'GET',
    },
  };
}

export const stripeApiCredentials = new StripeApi();
