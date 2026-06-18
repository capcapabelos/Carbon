// ═══════════════════════════════════════════════════════════════════
// editor/BindingSourceEditor.helpers.ts — Fase 5.4
//
// Lógica pura del editor recursivo. Separada del componente JSX para
// que sea testeable sin DOM/render. El componente delega aquí toda
// transformación de shape — el JSX queda thin.
//
// Cubre:
//   · Defaults per kind (al cambiar tipo, qué shape inicial)
//   · Listas canónicas (kinds, literalTypes, contextualTokens, transformFns)
//   · Coerción string ↔ static value según canonical type
//   · Validación local (no canónica — esa vive en backend)
//   · Mutaciones inmutables (setKind, etc.)
// ═══════════════════════════════════════════════════════════════════

import type {
  BindingSource,
  CanonicalDataType,
  ContextualToken,
  TransformFn,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Kinds disponibles en el UI v1
// ──────────────────────────────────────────────────────────────────
//
// `lookup` está declarado en el backend pero el executor lo rechaza
// con NotImplementedError — UI lo filtra del kind picker.
//
export const UI_BINDING_KINDS: ReadonlyArray<BindingSource['kind']> = [
  'property',
  'static',
  'contextual',
  'transform',
  'computed',
];

/**
 * Lookup excluido del kind picker. Si llega un value con kind='lookup'
 * (legacy data o manual edit) el componente lo muestra como
 * placeholder "not supported" y permite cambiar a otro kind.
 */
export const UI_BINDING_KINDS_WITH_LOOKUP: ReadonlyArray<BindingSource['kind']> = [
  ...UI_BINDING_KINDS,
  'lookup',
];

// ──────────────────────────────────────────────────────────────────
// Listas canónicas (re-exportadas como ReadonlyArray para pickers)
// ──────────────────────────────────────────────────────────────────

export const CANONICAL_LITERAL_TYPES: ReadonlyArray<CanonicalDataType> = [
  'String', 'Text', 'Enum',
  'Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal',
  'Boolean',
  'Date', 'Time', 'Timestamp',
  'GeoPoint', 'Geohash', 'Geometry',
  'Object', 'Array', 'Vector',
  'Binary', 'Attachment', 'Media', 'MediaReference',
  'Email', 'URL', 'Phone', 'UUID',
  'TimeSeries',
];

export const CONTEXTUAL_TOKENS: ReadonlyArray<ContextualToken> = [
  'user.id',
  'user.email',
  'workspace.id',
  'now',
  'today',
  'execution.id',
];

export const TRANSFORM_FNS: ReadonlyArray<TransformFn> = [
  'lower',
  'upper',
  'trim',
  'parse_date',
  'format_date',
  'to_string',
  'to_number',
  'to_boolean',
  'json_parse',
  'json_stringify',
];

// ──────────────────────────────────────────────────────────────────
// Defaults per kind — cuando el user cambia el kind del binding
// ──────────────────────────────────────────────────────────────────

/**
 * Shape default cuando se crea un BindingSource del kind dado. El
 * usuario debe configurar después; los campos string vacíos producen
 * validation errors hasta que se llenen.
 */
export function defaultBindingSourceFor(kind: BindingSource['kind']): BindingSource {
  switch (kind) {
    case 'property':
      return { kind: 'property', otProperty: '' };
    case 'static':
      return { kind: 'static', value: '', literalType: 'String' };
    case 'contextual':
      return { kind: 'contextual', token: 'user.id' };
    case 'transform':
      return {
        kind: 'transform',
        fn:    'lower',
        input: { kind: 'property', otProperty: '' },
      };
    case 'computed':
      return { kind: 'computed', expression: '', inputs: {} };
    case 'lookup':
      return { kind: 'lookup', fromObjectType: '', key: { kind: 'property', otProperty: '' } };
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unknown BindingSource kind: ${String(exhaustive)}`);
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Input kind para `static` value — depende del literalType
// ──────────────────────────────────────────────────────────────────

export type StaticInputKind = 'text' | 'number' | 'boolean' | 'date' | 'datetime' | 'json';

/**
 * Determina el tipo de input HTML adecuado para un canonical literalType.
 * String/Email/URL/Phone/UUID/Enum → text
 * Numeric → number
 * Boolean → boolean (checkbox or select)
 * Date → date
 * Time/Timestamp → datetime
 * Object/Array/Vector/Geometry → json (textarea)
 */
export function inputKindFor(literalType: CanonicalDataType): StaticInputKind {
  switch (literalType) {
    case 'String': case 'Text': case 'Enum':
    case 'Email':  case 'URL':  case 'Phone': case 'UUID':
    case 'GeoPoint': case 'Geohash':           // geo simple as text
      return 'text';
    case 'Short': case 'Integer': case 'Long':
    case 'Float': case 'Double':  case 'Decimal':
      return 'number';
    case 'Boolean':
      return 'boolean';
    case 'Date':
      return 'date';
    case 'Time': case 'Timestamp':
      return 'datetime';
    case 'Object': case 'Array': case 'Vector':
    case 'Geometry': case 'TimeSeries':
    case 'Binary':  case 'Attachment': case 'Media': case 'MediaReference':
      return 'json';
    default: {
      const exhaustive: never = literalType;
      return exhaustive;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Coerción string ↔ value para `static` BindingSource
// ──────────────────────────────────────────────────────────────────

export type ParseStaticResult =
  | { ok: true;  value: unknown }
  | { ok: false; error: string };

/**
 * Convierte el string del input HTML al value tipado según literalType.
 * Permite empty string (devuelve null para no-strings, '' para text).
 */
export function parseStaticValue(raw: string, literalType: CanonicalDataType): ParseStaticResult {
  const inputKind = inputKindFor(literalType);

  // Empty input → semánticamente null (excepto para text que admite '')
  if (raw === '' || raw == null) {
    if (inputKind === 'text') return { ok: true, value: '' };
    return { ok: true, value: null };
  }

  switch (inputKind) {
    case 'text':
      return { ok: true, value: raw };

    case 'number': {
      const n = Number(raw);
      if (Number.isNaN(n)) return { ok: false, error: `'${raw}' is not a valid number` };
      // Para integers, validar que no haya decimales
      if (['Short', 'Integer', 'Long'].includes(literalType) && !Number.isInteger(n)) {
        return { ok: false, error: `'${raw}' must be an integer` };
      }
      return { ok: true, value: n };
    }

    case 'boolean': {
      const s = raw.trim().toLowerCase();
      if (['true', '1', 'yes'].includes(s))  return { ok: true, value: true };
      if (['false', '0', 'no'].includes(s)) return { ok: true, value: false };
      return { ok: false, error: `'${raw}' is not a valid boolean (use true/false)` };
    }

    case 'date': {
      // YYYY-MM-DD esperado del <input type="date">
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return { ok: false, error: `'${raw}' must be YYYY-MM-DD` };
      }
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return { ok: false, error: `invalid date '${raw}'` };
      return { ok: true, value: raw };
    }

    case 'datetime': {
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return { ok: false, error: `invalid datetime '${raw}'` };
      return { ok: true, value: d.toISOString() };
    }

    case 'json': {
      try {
        return { ok: true, value: JSON.parse(raw) };
      } catch (err) {
        return { ok: false, error: `invalid JSON: ${(err as Error).message}` };
      }
    }

    default: {
      const exhaustive: never = inputKind;
      return { ok: false, error: `unknown input kind: ${String(exhaustive)}` };
    }
  }
}

/**
 * Serializa un value typed → string para mostrar en el input HTML.
 * Inverso (best-effort) de parseStaticValue.
 */
export function serializeStaticValue(value: unknown, literalType: CanonicalDataType): string {
  if (value == null) return '';
  const inputKind = inputKindFor(literalType);

  switch (inputKind) {
    case 'text':
      return String(value);
    case 'number':
      return typeof value === 'number' ? String(value) : String(value ?? '');
    case 'boolean':
      return value === true ? 'true' : value === false ? 'false' : '';
    case 'date':
      // Acepta tanto string YYYY-MM-DD como Date.
      if (typeof value === 'string') return value.slice(0, 10);
      return '';
    case 'datetime':
      if (typeof value === 'string') {
        // Recortar zona ISO para que <input type="datetime-local"> acepte.
        return value.replace(/Z$|[+-]\d{2}:\d{2}$/, '').slice(0, 19);
      }
      return '';
    case 'json':
      try {
        return JSON.stringify(value, null, 2);
      } catch {
        return '';
      }
    default:
      return String(value ?? '');
  }
}

// ──────────────────────────────────────────────────────────────────
// Validación local — sub-set de lo que /api/handshake/validate hace
// ──────────────────────────────────────────────────────────────────
//
// Devuelve la primera incompletitud detectada. Para validación
// completa el componente delega al endpoint.
//
export function localValidationError(source: BindingSource): string | null {
  switch (source.kind) {
    case 'property':
      return source.otProperty ? null : 'Pick an OT property.';
    case 'static':
      return null;  // value puede ser '' (legítimo); literalType siempre presente
    case 'contextual':
      return source.token ? null : 'Pick a contextual token.';
    case 'transform': {
      if (!source.fn) return 'Pick a transform function.';
      return localValidationError(source.input);  // recursivo
    }
    case 'computed':
      return source.expression.trim() ? null : 'Provide a JSONata expression.';
    case 'lookup':
      return 'Lookup BindingSource is not supported in this version.';
    default: {
      const exhaustive: never = source;
      return `Unknown kind: ${String(exhaustive)}`;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Mutaciones inmutables — helpers para el componente
// ──────────────────────────────────────────────────────────────────

/**
 * Cambia el `kind` de un BindingSource preservando datos cuando es
 * trivial (rara vez); en general devuelve el shape default del kind
 * nuevo. Esto es lo correcto: cambiar kind = empezar de cero.
 */
export function changeKind(
  current: BindingSource | undefined,
  nextKind: BindingSource['kind'],
): BindingSource {
  // Si el kind no cambia, preserva el current.
  if (current && current.kind === nextKind) return current;
  return defaultBindingSourceFor(nextKind);
}

/**
 * Builder type-safe para kind-specific updates. El compilador asegura
 * que partial encaje con el shape del kind del current.
 */
export function updatePropertySource(
  current: Extract<BindingSource, { kind: 'property' }>,
  partial: Partial<Extract<BindingSource, { kind: 'property' }>>,
): Extract<BindingSource, { kind: 'property' }> {
  return { ...current, ...partial, kind: 'property' };
}

export function updateStaticSource(
  current: Extract<BindingSource, { kind: 'static' }>,
  partial: Partial<Extract<BindingSource, { kind: 'static' }>>,
): Extract<BindingSource, { kind: 'static' }> {
  return { ...current, ...partial, kind: 'static' };
}

export function updateContextualSource(
  current: Extract<BindingSource, { kind: 'contextual' }>,
  partial: Partial<Extract<BindingSource, { kind: 'contextual' }>>,
): Extract<BindingSource, { kind: 'contextual' }> {
  return { ...current, ...partial, kind: 'contextual' };
}

export function updateTransformSource(
  current: Extract<BindingSource, { kind: 'transform' }>,
  partial: Partial<Extract<BindingSource, { kind: 'transform' }>>,
): Extract<BindingSource, { kind: 'transform' }> {
  return { ...current, ...partial, kind: 'transform' };
}

export function updateComputedSource(
  current: Extract<BindingSource, { kind: 'computed' }>,
  partial: Partial<Extract<BindingSource, { kind: 'computed' }>>,
): Extract<BindingSource, { kind: 'computed' }> {
  return { ...current, ...partial, kind: 'computed' };
}

/**
 * Añade/actualiza/elimina una entry del map `inputs` de un computed
 * source. Si nextSource es null → elimina la entry.
 */
export function setComputedInput(
  current: Extract<BindingSource, { kind: 'computed' }>,
  inputName: string,
  nextSource: BindingSource | null,
): Extract<BindingSource, { kind: 'computed' }> {
  const inputs = { ...current.inputs };
  if (nextSource === null) {
    delete inputs[inputName];
  } else {
    inputs[inputName] = nextSource;
  }
  return { ...current, inputs };
}

/**
 * Renombra una input key en un computed source. Útil cuando el user
 * edita el nombre del input.
 */
export function renameComputedInput(
  current: Extract<BindingSource, { kind: 'computed' }>,
  oldName: string,
  newName: string,
): Extract<BindingSource, { kind: 'computed' }> {
  if (oldName === newName || !(oldName in current.inputs)) return current;
  if (newName in current.inputs) return current;  // colisión — mantén current
  const inputs: Record<string, BindingSource> = {};
  for (const [k, v] of Object.entries(current.inputs)) {
    inputs[k === oldName ? newName : k] = v;
  }
  return { ...current, inputs };
}
