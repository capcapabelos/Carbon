// lib/canvas/types/properties.types.ts
// Tipos de propiedades de nodos compatibles con n8n

/**
 * Tipos de propiedades disponibles en n8n
 */
export type NodePropertyTypes =
	| 'boolean'
	| 'button'
	| 'collection'
	| 'color'
	| 'dateTime'
	| 'fixedCollection'
	| 'hidden'
	| 'icon'
	| 'json'
	| 'callout'
	| 'notice'
	| 'multiOptions'
	| 'number'
	| 'options'
	| 'string'
	| 'credentialsSelect'
	| 'resourceLocator'
	| 'curlImport'
	| 'resourceMapper'
	| 'filter'
	| 'assignmentCollection'
	| 'credentials'
	| 'workflowSelector';

export type NodeParameterValue = string | number | boolean | undefined | null;

export type GenericValue = string | object | number | boolean | undefined | null;

export interface IDataObject {
	[key: string]: GenericValue | IDataObject | GenericValue[] | IDataObject[];
}

export interface INodeParameters {
	[key: string]: NodeParameterValueType;
}

export type NodeParameterValueType =
	| NodeParameterValue
	| INodeParameters
	| INodeParameterResourceLocator
	| ResourceMapperValue
	| FilterValue
	| NodeParameterValue[]
	| INodeParameters[]
	| INodeParameterResourceLocator[];

export interface INodeParameterResourceLocator {
	__rl: true;
	mode: ResourceLocatorModes;
	value: Exclude<NodeParameterValue, boolean>;
	cachedResultName?: string;
	cachedResultUrl?: string;
	__regex?: string;
}

export type ResourceLocatorModes = 'id' | 'url' | 'list' | string;

export type ResourceMapperValue = {
	mappingMode: string;
	value: { [key: string]: string | number | boolean | null } | null;
	matchingColumns: string[];
	schema: ResourceMapperField[];
	attemptToConvertTypes: boolean;
	convertFieldsToString: boolean;
};

export interface ResourceMapperField {
	id: string;
	displayName: string;
	defaultMatch: boolean;
	canBeUsedToMatch?: boolean;
	required: boolean;
	display: boolean;
	type?: FieldType;
	removed?: boolean;
	options?: INodePropertyOptions[];
	readOnly?: boolean;
	defaultValue?: string | number | boolean | null;
}

export type FieldType =
	| 'boolean'
	| 'number'
	| 'string'
	| 'string-alphanumeric'
	| 'dateTime'
	| 'time'
	| 'array'
	| 'object'
	| 'options'
	| 'url'
	| 'jwt'
	| 'form-fields'
	| 'binary';

export type FilterValue = {
	options: FilterOptionsValue;
	conditions: FilterConditionValue[];
	combinator: FilterTypeCombinator;
};

export type FilterTypeCombinator = 'and' | 'or';

export type FilterOptionsValue = {
	caseSensitive: boolean;
	leftValue: string;
	typeValidation: 'strict' | 'loose';
	version: 1 | 2 | 3;
};

export type FilterConditionValue = {
	id: string;
	leftValue: NodeParameterValue | NodeParameterValue[];
	operator: FilterOperatorValue;
	rightValue: NodeParameterValue | NodeParameterValue[];
};

export type FilterOperatorValue = {
	type: FilterOperatorType;
	operation: string;
	rightType?: FilterOperatorType;
	singleValue?: boolean;
};

export type FilterOperatorType =
	| 'string'
	| 'number'
	| 'boolean'
	| 'array'
	| 'object'
	| 'dateTime'
	| 'any';

/**
 * Modos para selectores de recursos (usado en Microsoft, Google, etc.)
 */
export interface INodePropertyResourceMode {
	displayName: string;
	name: string;
	value?: string;
	type?: 'list' | 'string' | string;
	placeholder?: string;
	description?: string;
	hint?: string;
	typeOptions?: any;
	extractValue?: {
		type?: string;
		field?: string;
		/** 🔥 FIX: Añadir soporte para regex */
		regex?: string;
		[key: string]: any; 
	};
}

export type DisplayCondition =
	| { _cnd: { eq: NodeParameterValue } }
	| { _cnd: { not: NodeParameterValue } }
	| { _cnd: { gte: number | string } }
	| { _cnd: { lte: number | string } }
	| { _cnd: { gt: number | string } }
	| { _cnd: { lt: number | string } }
	| { _cnd: { between: { from: number | string; to: number | string } } }
	| { _cnd: { startsWith: string } }
	| { _cnd: { endsWith: string } }
	| { _cnd: { includes: string } }
	| { _cnd: { regex: string } }
	| { _cnd: { exists: true } };

export interface IDisplayOptions {
	hide?: {
		[key: string]: Array<NodeParameterValue | DisplayCondition> | undefined;
	};
	show?: {
		'@version'?: Array<number | DisplayCondition>;
		'@feature'?: Array<string | DisplayCondition>;
		'@tool'?: boolean[];
		[key: string]: Array<NodeParameterValue | DisplayCondition> | undefined;
	};
	hideOnCloud?: boolean;
}

export interface INodePropertyOptions {
	name: string;
	value: string | number | boolean;
	action?: string;
	description?: string;
	displayOptions?: IDisplayOptions;
	modes?: INodePropertyResourceMode[]; // 🔥 Añadido aquí
	/** Renders the option greyed-out and unselectable (e.g. not-yet-available auth methods). */
	disabled?: boolean;
}

export interface INodePropertyCollection {
	displayName: string;
	name: string;
	values: INodeProperties[];
}

export interface INodePropertyTypeOptions {
	buttonConfig?: {
		action?: string | NodePropertyAction;
		label?: string;
		hasInputField?: boolean;
		inputFieldMaxLength?: number;
	};
	containerClass?: string;
	alwaysOpenEditWindow?: boolean;
	loadOptionsDependsOn?: string[];
	loadOptionsMethod?: string;
	maxValue?: number;
	minValue?: number;
	multipleValues?: boolean;
	multipleValueButtonText?: string;
	numberPrecision?: number;
	password?: boolean;
	rows?: number;
	showAlpha?: boolean;
	sortable?: boolean;
	expirable?: boolean;
	dateOnly?: boolean;
	minRequiredFields?: number;
	maxAllowedFields?: number;
	hideOptionalFields?: boolean;
	[key: string]: unknown;
}

export type NodePropertyAction = {
	type: 'askAiCodeGeneration';
	handler?: string;
	target?: string;
};

/**
 * Propiedad/parámetro de un nodo corregida
 */
export interface INodeProperties {
	displayName: string;
	name: string;
	type: NodePropertyTypes | (string & {}); 
	typeOptions?: INodePropertyTypeOptions;
	default: NodeParameterValueType;
	description?: string;
	hint?: string;
	displayOptions?: IDisplayOptions;
	options?: Array<INodePropertyOptions | INodeProperties | INodePropertyCollection>;
	placeholder?: string;
	isNodeSetting?: boolean;
	noDataExpression?: boolean;
	required?: boolean;
	modes?: INodePropertyResourceMode[]; 
	credentialTypes?: Array<
		'extends:oAuth2Api' | 'extends:oAuth1Api' | 'has:authenticate' | 'has:genericAuth'
	>;
	requiresDataPath?: 'single' | 'multiple';
	doNotInherit?: boolean;
	validateType?: FieldType;
	ignoreValidationDuringExecution?: boolean;
	/** Optional card/section this field renders under in the connection form. */
	section?: string;
	/** Optional grey pill shown next to the label (e.g. a canonical secret name). */
	tag?: string;
	/** Field widget override: radio-card grid for options, switch for booleans. */
	widget?: 'radioCards' | 'toggle';
	/** Force the "Encrypted" badge even on non-password fields (Foundry parity). */
	encrypted?: boolean;
	/** JDBC property requirement level — drives the requirement badge in the JDBC connection form. */
	jdbcPropertyRequirement?: 'Required' | 'Recommended' | 'Optional';
	/**
	 * Marks the credential as a JDBC-driver source. Attach to ONE field (the first).
	 * Its presence switches ConnectionDetailsStep to the JDBC-properties layout.
	 */
	jdbcDriverDescriptor?: {
		driverVersion: string;
		urlPrefix: string;
		driverClass: string;
		helperText: string;
		propertiesDocUrl?: string;
	};
}

export interface IParameterDependencies {
	[key: string]: string[];
}
