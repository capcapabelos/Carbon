import type { ICredentialType, INodeProperties, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class WhatsAppApi implements ICredentialType {
  name = 'whatsAppApi';
  displayName = 'WhatsApp API';
  documentationUrl = 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started';
  
  authValue = 'accessToken';

  properties: INodeProperties[] = [
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'WhatsApp Business API access token',
    },
    {
      displayName: 'Business Account ID',
      name: 'businessAccountId',
      type: 'string',
      default: '',
      required: true,
      description: 'WhatsApp Business Account ID',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '=Bearer {{$credentials.accessToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://graph.facebook.com/v13.0',
      url: '/',
    },
    // Se eliminó la propiedad 'rules' porque no es reconocida por el tipo ICredentialTestRequest
  };
}

export const whatsAppApiCredentials = new WhatsAppApi();
