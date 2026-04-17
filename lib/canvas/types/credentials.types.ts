// lib/canvas/types/credentials.types.ts
// Tipos de credenciales compatibles con n8n

import type { INodeProperties, IDisplayOptions, IDataObject } from './properties.types';

/**
 * Colores de icono disponibles
 * Se añade 'string' para soportar códigos Hexadecimales (ej: #FF0000)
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
	| 'crimson'
	| string;

/**
 * Valor con tema (light/dark)
 */
export type Themed<T> = T | { light: T; dark: T };

/**
 * Tipos de icono
 * Se añade 'string' para soportar paths directos
 */
export type IconRef = `fa:${string}` | `node:${string}.${string}`;
export type IconFile = `file:${string}.png` | `file:${string}.svg`;
export type Icon = IconRef | Themed<IconFile> | IconFile | string;

/**
 * Descripción de credencial para un nodo
 */
export interface INodeCredentialDescription {
	name: string;
	required?: boolean;
	displayName?: string;
	displayOptions?: ICredentialsDisplayOptions;
	testedBy?: ICredentialTestRequest | string;
	description?: string; // 🔥 Añadido para compatibilidad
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
		qs?: Record<string, string>; // 🔥 Añadido qs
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
	type: 'generic' | string; // 🔥 Permitir strings genéricos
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
	name: string;
	displayName: string;
	icon?: Icon;
	iconColor?: ThemeIconColor;
	iconUrl?: Themed<string>;
	iconBasePath?: string;
	extends?: string[];
	properties: INodeProperties[];
	documentationUrl?: string;
	authenticate?: IAuthenticateGeneric | ((credentials: ICredentialDataDecryptedObject, requestOptions: unknown) => Promise<unknown>);
	preAuthentication?: (credentials: ICredentialDataDecryptedObject) => Promise<IDataObject>;
	test?: ICredentialTestRequest;
	genericAuth?: boolean;
	httpRequestNode?: ICredentialHttpRequestNode;
	supportedNodes?: string[];
}

export interface ICredentialDataDecryptedObject {
	[key: string]: CredentialInformation;
}

export type CredentialInformation =
	| string
	| string[]
	| number
	| boolean
	| IDataObject
	| IDataObject[];

export interface INodeCredentials {
	[credentialType: string]: INodeCredentialsDetails;
}

export interface INodeCredentialsDetails {
	id: string | null;
	name: string;
}

export interface ICredentialsDecrypted<T extends object = ICredentialDataDecryptedObject> {
	id: string;
	name: string;
	type: string;
	data?: T;
}

export interface ICredentialsEncrypted {
	id?: string;
	name: string;
	type: string;
	data?: string;
}
