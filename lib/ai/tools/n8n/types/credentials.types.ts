// lib/n8n/types/credentials.types.ts
// Tipos de credenciales compatibles con n8n

import type { INodeProperties, IDisplayOptions, IDataObject } from './properties.types';

/**
 * Colores de icono disponibles
 */
export type ThemeIconColor =
  | 'gray'
  | 'black'
  | 'blue'
  | 'light-blue'
  | 'dark-blue'
  | 'orange'
  | 'orange-red'
  | 'pink-red'
  | 'red'
  | 'light-green'
  | 'green'
  | 'dark-green'
  | 'azure'
  | 'purple'
  | 'crimson';

/**
 * Valor con tema (light/dark)
 */
export type Themed<T> = T | { light: T; dark: T };

/**
 * Tipos de icono
 */
export type IconRef = `fa:${string}` | `node:${string}.${string}`;
export type IconFile = `file:${string}.png` | `file:${string}.svg`;
export type Icon = IconRef | Themed<IconFile> | IconFile;

/**
 * Descripción de credencial para un nodo
 */
export interface INodeCredentialDescription {
  /** Nombre de la credencial */
  name: string;
  /** Si es requerida */
  required?: boolean;
  /** Nombre a mostrar */
  displayName?: string;
  /** Opciones de display (cuando mostrar/ocultar) */
  displayOptions?: ICredentialsDisplayOptions;
  /** Prueba de credencial */
  testedBy?: ICredentialTestRequest | string;
}

/**
 * Opciones de display para credenciales
 */
export interface ICredentialsDisplayOptions {
  hide?: {
    [key: string]: Array<string | number | boolean | null | undefined> | undefined;
  };
  show?: {
    '@version'?: number[];
    [key: string]: Array<string | number | boolean | null | undefined> | undefined;
  };
  hideOnCloud?: boolean;
}

/**
 * Request de prueba de credencial
 */
export interface ICredentialTestRequest {
  request: {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    skipSslCertificateValidation?: boolean | string;
  };
  rules?: IAuthenticateRuleBase[];
}

/**
 * Regla de autenticación base
 */
export interface IAuthenticateRuleBase {
  type: string;
  properties: {
    [key: string]: string | number;
  };
  errorMessage?: string;
}

/**
 * Información de credencial de nodo HTTP
 */
export type ICredentialHttpRequestNode = {
  name: string;
  docsUrl: string;
  hidden?: boolean;
} & ({ apiBaseUrl: string } | { apiBaseUrlPlaceholder: string });

/**
 * Tipo de autenticación genérica
 */
export interface IAuthenticateGeneric {
  type: 'generic';
  properties: {
    auth?: {
      username: string;
      password: string;
      sendImmediately?: boolean;
    };
    body?: IDataObject;
    headers?: IDataObject;
    qs?: IDataObject;
    url?: string;
    skipSslCertificateValidation?: boolean | string;
  };
}

/**
 * Definición completa de un tipo de credencial
 */
export interface ICredentialType {
  /** Nombre interno */
  name: string;
  /** Nombre a mostrar */
  displayName: string;
  /** Icono */
  icon?: Icon;
  /** Color del icono */
  iconColor?: ThemeIconColor;
  /** URL del icono */
  iconUrl?: Themed<string>;
  /** Path base para iconos */
  iconBasePath?: string;
  /** Credenciales que extiende */
  extends?: string[];
  /** Propiedades/campos de la credencial */
  properties: INodeProperties[];
  /** URL de documentación */
  documentationUrl?: string;
  /** Método de autenticación */
  authenticate?: IAuthenticateGeneric | ((credentials: ICredentialDataDecryptedObject, requestOptions: unknown) => Promise<unknown>);
  /** Pre-autenticación */
  preAuthentication?: (credentials: ICredentialDataDecryptedObject) => Promise<IDataObject>;
  /** Test de credencial */
  test?: ICredentialTestRequest;
  /** Si usa autenticación genérica */
  genericAuth?: boolean;
  /** Configuración para nodos HTTP */
  httpRequestNode?: ICredentialHttpRequestNode;
  /** Nodos que soportan esta credencial */
  supportedNodes?: string[];
}

/**
 * Datos de credencial decriptados
 */
export interface ICredentialDataDecryptedObject {
  [key: string]: CredentialInformation;
}

/**
 * Información de credencial (puede ser varios tipos)
 */
export type CredentialInformation =
  | string
  | string[]
  | number
  | boolean
  | IDataObject
  | IDataObject[];

/**
 * Credenciales de un nodo
 */
export interface INodeCredentials {
  [credentialType: string]: INodeCredentialsDetails;
}

/**
 * Detalles de credencial de un nodo
 */
export interface INodeCredentialsDetails {
  id: string | null;
  name: string;
}

/**
 * Credencial decriptada completa
 */
export interface ICredentialsDecrypted<T extends object = ICredentialDataDecryptedObject> {
  id: string;
  name: string;
  type: string;
  data?: T;
}

/**
 * Credencial encriptada (como se guarda en DB)
 */
export interface ICredentialsEncrypted {
  id?: string;
  name: string;
  type: string;
  data?: string;
}