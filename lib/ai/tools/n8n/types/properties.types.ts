// lib/n8n/types/properties.types.ts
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

/**
 * Valor de un parámetro de nodo
 */
export type NodeParameterValue = string | number | boolean | undefined | null;

/**
 * Valor genérico
 */
export type GenericValue = string | object | number | boolean | undefined | null;

/**
 * Objeto de datos genérico
 */
export interface IDataObject {
  [key: string]: GenericValue | IDataObject | GenericValue[] | IDataObject[];
}

/**
 * Parámetros de un nodo
 */
export interface INodeParameters {
  [key: string]: NodeParameterValueType;
}

/**
 * Tipo de valor de parámetro (puede ser simple o complejo)
 */
export type NodeParameterValueType =
  | NodeParameterValue
  | INodeParameters
  | INodeParameterResourceLocator
  | ResourceMapperValue
  | FilterValue
  | NodeParameterValue[]
  | INodeParameters[]
  | INodeParameterResourceLocator[];

/**
 * Resource Locator para selección de recursos
 */
export interface INodeParameterResourceLocator {
  __rl: true;
  mode: ResourceLocatorModes;
  value: Exclude<NodeParameterValue, boolean>;
  cachedResultName?: string;
  cachedResultUrl?: string;
  __regex?: string;
}

export type ResourceLocatorModes = 'id' | 'url' | 'list' | string;

/**
 * Valor de Resource Mapper
 */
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

/**
 * Tipos de campo disponibles
 */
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

/**
 * Valor de filtro
 */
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
 * Condición de display para mostrar/ocultar propiedades
 */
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

/**
 * Opciones de display para propiedades
 */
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

/**
 * Opción de propiedad (para selects, etc.)
 */
export interface INodePropertyOptions {
  /** Nombre a mostrar */
  name: string;
  /** Valor de la opción */
  value: string | number | boolean;
  /** Acción asociada */
  action?: string;
  /** Descripción */
  description?: string;
  /** Opciones de display */
  displayOptions?: IDisplayOptions;
}

/**
 * Colección de propiedades
 */
export interface INodePropertyCollection {
  displayName: string;
  name: string;
  values: INodeProperties[];
}

/**
 * Opciones de tipo de propiedad
 */
export interface INodePropertyTypeOptions {
  /** Para botones */
  buttonConfig?: {
    action?: string | NodePropertyAction;
    label?: string;
    hasInputField?: boolean;
    inputFieldMaxLength?: number;
  };
  /** Clase CSS del container */
  containerClass?: string;
  /** Siempre abrir ventana de edición */
  alwaysOpenEditWindow?: boolean;
  /** Dependencias para cargar opciones */
  loadOptionsDependsOn?: string[];
  /** Método para cargar opciones */
  loadOptionsMethod?: string;
  /** Valor máximo (números) */
  maxValue?: number;
  /** Valor mínimo (números) */
  minValue?: number;
  /** Permite múltiples valores */
  multipleValues?: boolean;
  /** Texto del botón para múltiples valores */
  multipleValueButtonText?: string;
  /** Precisión numérica */
  numberPrecision?: number;
  /** Si es campo de contraseña */
  password?: boolean;
  /** Número de filas (textarea) */
  rows?: number;
  /** Mostrar selector alpha (colores) */
  showAlpha?: boolean;
  /** Si es ordenable */
  sortable?: boolean;
  /** Si expira */
  expirable?: boolean;
  /** Solo fecha (sin hora) */
  dateOnly?: boolean;
  /** Campos mínimos requeridos */
  minRequiredFields?: number;
  /** Campos máximos permitidos */
  maxAllowedFields?: number;
  /** Ocultar campos opcionales */
  hideOptionalFields?: boolean;
  [key: string]: unknown;
}

export type NodePropertyAction = {
  type: 'askAiCodeGeneration';
  handler?: string;
  target?: string;
};

/**
 * Propiedad/parámetro de un nodo
 * Esta es la interfaz principal para definir parámetros de configuración
 */
export interface INodeProperties {
  /** Nombre a mostrar en la UI */
  displayName: string;
  /** Nombre interno (key) */
  name: string;
  /** Tipo de input */
  type: NodePropertyTypes;
  /** Opciones de tipo */
  typeOptions?: INodePropertyTypeOptions;
  /** Valor por defecto */
  default: NodeParameterValueType;
  /** Descripción */
  description?: string;
  /** Hint/ayuda */
  hint?: string;
  /** Opciones de display (mostrar/ocultar) */
  displayOptions?: IDisplayOptions;
  /** Opciones (para select, multiselect) */
  options?: Array<INodePropertyOptions | INodeProperties | INodePropertyCollection>;
  /** Placeholder */
  placeholder?: string;
  /** Si es configuración del nodo */
  isNodeSetting?: boolean;
  /** No permite expresiones */
  noDataExpression?: boolean;
  /** Si es requerido */
  required?: boolean;
  /** Tipos de credenciales relacionadas */
  credentialTypes?: Array<
    'extends:oAuth2Api' | 'extends:oAuth1Api' | 'has:authenticate' | 'has:genericAuth'
  >;
  /** Si requiere data path */
  requiresDataPath?: 'single' | 'multiple';
  /** No heredar */
  doNotInherit?: boolean;
  /** Tipo esperado para validación */
  validateType?: FieldType;
  /** Ignorar validación durante ejecución */
  ignoreValidationDuringExecution?: boolean;
}

/**
 * Dependencias entre parámetros
 */
export interface IParameterDependencies {
  [key: string]: string[];
}