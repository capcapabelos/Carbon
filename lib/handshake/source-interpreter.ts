// lib/handshake/source-interpreter.ts
// ═══════════════════════════════════════════════════════════════════
// BindingSource interpreter — Fase 3
// ═══════════════════════════════════════════════════════════════════
//
// Resolver recursivo y puro de `BindingSource`. Es el corazón del
// executor handshake-driven (Fase 4) y reemplaza el resolveInputValue()
// del legacy mapping.ts (las 7 estrategias).
//
// Los 6 kinds del BindingSource se resuelven aquí:
//
//   property   → leer una columna del OT row del contexto
//   static     → devolver el literal tal cual (con tipo declarado)
//   contextual → resolver token runtime (user.id, now, …) del contexto
//   transform  → aplicar fn a un sub-source resuelto recursivamente
//   computed   → evaluar JSONata con N inputs (cada uno otro sub-source)
//   lookup     → cross-OT lookup (out of scope v1 → throws explicit)
//
// Pureza
// ──────
// El resolver no tiene side effects ni acceso a globals (no Date.now(),
// no fetch, no env). Todos los datos vienen del `ResolverContext` que
// el caller construye antes de invocar. Esto hace el resolver:
//   · Determinístico bajo el mismo (source, ctx)
//   · Trivialmente testeable (no mocks de globals)
//   · Re-ejecutable para audit/replay
//
// Async
// ─────
// Toda la API es async. La mayoría de kinds resuelven sync internamente
// pero `computed` requiere JSONata (que puede ser async via funciones
// custom o timeout-wrap). Async desde el día 1 evita migration pain.
//
// Sandbox
// ───────
// Reutilizamos `runWithTimeout`, `assertInputSize`, `assertOutputSize`
// de lib/transformations/sandbox.ts — ya están battle-tested y son
// independientes del legacy mapping system.
// ═══════════════════════════════════════════════════════════════════

import jsonata from 'jsonata';
import {
  DEFAULT_INPUT_CAP_BYTES,
  DEFAULT_OUTPUT_CAP_BYTES,
  DEFAULT_TIMEOUT_MS,
  assertInputSize,
  assertOutputSize,
  runWithTimeout,
} from '@/lib/transformations/sandbox';
import type {
  BindingSource,
  CanonicalDataType,
  ContextualToken,
  TransformFn,
} from './types';

// ──────────────────────────────────────────────────────────────────
// ResolverContext — todos los datos runtime que el interpreter puede usar
// ──────────────────────────────────────────────────────────────────
//
// El caller (executor) construye el contexto ANTES de invocar el
// interpreter. El interpreter NUNCA hace I/O ni accede a globals.
//
// Notas:
//   · `now` es Date inyectada (no Date.now() interno) para idempotency
//     — re-ejecutar la misma run con el mismo ctx produce el mismo valor.
//   · `otRow` puede ser `null` para casos como inbound batch sin OT scope.
//   · `executionId` es el id de la action_type_execution row (audit).
//
export interface ResolverContext {
  /** Fila del object_type que driva la operación (null en inbound batch). */
  otRow:       Record<string, unknown> | null;
  /** Usuario que dispara la operación. */
  user:        { id: string; email?: string };
  /** Workspace al que pertenece la ejecución. */
  workspace:   { id: string };
  /** Reloj inyectado — no se usa Date.now() ni new Date() internamente. */
  now:         Date;
  /** ID de la action_type_execution en curso (audit/trace). */
  executionId: string;
}

// ──────────────────────────────────────────────────────────────────
// Resultado tipado del resolve
// ──────────────────────────────────────────────────────────────────
//
// Devolvemos { value } en lugar del valor pelado para dejar puerta
// abierta a metadatos (tipo runtime detectado, transforms aplicados,
// audit trace) sin breaking changes futuros.
//
export interface ResolveResult {
  value: unknown;
}

// ──────────────────────────────────────────────────────────────────
// Errores tipados
// ──────────────────────────────────────────────────────────────────
//
// Cada error apunta a una causa raíz distinta. El executor puede
// decidir comportamiento (fail / skip / warn) según `policies` del
// handshake (onMissingRequired, onTypeMismatch).
//
export class BindingSourceError extends Error {
  /** Path en el BindingSource recursivo (ej. 'transform.input.property'). */
  readonly path: string;
  /** Kind del source que originó el error. */
  readonly sourceKind: BindingSource['kind'] | 'unknown';
  constructor(message: string, path: string, sourceKind: BindingSource['kind'] | 'unknown') {
    super(message);
    this.name       = 'BindingSourceError';
    this.path       = path;
    this.sourceKind = sourceKind;
    Object.setPrototypeOf(this, BindingSourceError.prototype);
  }
}

export class UnknownPropertyError extends BindingSourceError {
  constructor(otProperty: string, path: string) {
    super(`OT property '${otProperty}' not found in row`, path, 'property');
    this.name = 'UnknownPropertyError';
    Object.setPrototypeOf(this, UnknownPropertyError.prototype);
  }
}

export class MissingContextError extends BindingSourceError {
  constructor(token: ContextualToken, path: string) {
    super(`Contextual token '${token}' not available in resolver context`, path, 'contextual');
    this.name = 'MissingContextError';
    Object.setPrototypeOf(this, MissingContextError.prototype);
  }
}

export class TransformError extends BindingSourceError {
  readonly fn: TransformFn;
  constructor(fn: TransformFn, message: string, path: string) {
    super(`Transform '${fn}' failed: ${message}`, path, 'transform');
    this.name = 'TransformError';
    this.fn   = fn;
    Object.setPrototypeOf(this, TransformError.prototype);
  }
}

export class ComputedError extends BindingSourceError {
  constructor(message: string, path: string) {
    super(`Computed expression failed: ${message}`, path, 'computed');
    this.name = 'ComputedError';
    Object.setPrototypeOf(this, ComputedError.prototype);
  }
}

export class NotImplementedError extends BindingSourceError {
  constructor(kind: BindingSource['kind'], path: string) {
    super(`BindingSource kind '${kind}' is declared but not implemented in v1`, path, kind);
    this.name = 'NotImplementedError';
    Object.setPrototypeOf(this, NotImplementedError.prototype);
  }
}

// ──────────────────────────────────────────────────────────────────
// Opciones del resolver (sandbox config para computed)
// ──────────────────────────────────────────────────────────────────
export interface ResolveOptions {
  /** Default 100ms — solo aplica a `computed`. */
  computedTimeoutMs?:    number;
  /** Default 1MB — input cap para JSONata context. */
  computedInputCapBytes?:  number;
  /** Default 256KB — output cap. */
  computedOutputCapBytes?: number;
}

// ──────────────────────────────────────────────────────────────────
// API pública
// ──────────────────────────────────────────────────────────────────

/**
 * Resuelve un BindingSource recursivamente contra un ResolverContext.
 * Lanza una subclase de `BindingSourceError` si la resolución falla.
 *
 * @param source  — el BindingSource a resolver
 * @param ctx     — contexto runtime (otRow, user, workspace, now, executionId)
 * @param opts    — opciones de sandbox para `computed`
 * @returns       — `{ value }` con el valor resuelto
 */
export async function resolveBindingSource(
  source: BindingSource,
  ctx:    ResolverContext,
  opts:   ResolveOptions = {},
): Promise<ResolveResult> {
  return resolveAt(source, ctx, opts, '$');
}

// ──────────────────────────────────────────────────────────────────
// Implementación — recursiva con path tracking
// ──────────────────────────────────────────────────────────────────

async function resolveAt(
  source: BindingSource,
  ctx:    ResolverContext,
  opts:   ResolveOptions,
  path:   string,
): Promise<ResolveResult> {
  switch (source.kind) {
    case 'property': {
      if (ctx.otRow === null) {
        throw new BindingSourceError(
          `Cannot resolve 'property' source without otRow in context`,
          path, 'property',
        );
      }
      if (!Object.prototype.hasOwnProperty.call(ctx.otRow, source.otProperty)) {
        throw new UnknownPropertyError(source.otProperty, path);
      }
      return { value: ctx.otRow[source.otProperty] };
    }

    case 'static': {
      // El literal se devuelve tal cual. literalType es informativo
      // y lo consumirá el caller para validation/normalization.
      return { value: source.value };
    }

    case 'contextual': {
      return { value: resolveContextual(source.token, ctx, path) };
    }

    case 'transform': {
      const inner = await resolveAt(source.input, ctx, opts, `${path}.input`);
      const out   = applyTransform(source.fn, inner.value, source.params, path);
      return { value: out };
    }

    case 'computed': {
      const value = await evaluateComputed(source.expression, source.inputs, ctx, opts, path);
      return { value };
    }

    case 'lookup': {
      // Declarado en types pero out of scope v1 — fail loud para que
      // ningún caller lo dispare por accidente.
      throw new NotImplementedError('lookup', path);
    }

    default: {
      // Exhaustiveness check — TS infers `never` aquí si la unión está completa.
      const exhaustive: never = source;
      throw new BindingSourceError(
        `Unknown BindingSource kind: ${JSON.stringify(exhaustive)}`,
        path, 'unknown',
      );
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Contextual token resolution
// ──────────────────────────────────────────────────────────────────

function resolveContextual(
  token: ContextualToken,
  ctx:   ResolverContext,
  path:  string,
): unknown {
  switch (token) {
    case 'user.id':
      if (!ctx.user?.id) throw new MissingContextError(token, path);
      return ctx.user.id;

    case 'user.email':
      if (!ctx.user?.email) throw new MissingContextError(token, path);
      return ctx.user.email;

    case 'workspace.id':
      if (!ctx.workspace?.id) throw new MissingContextError(token, path);
      return ctx.workspace.id;

    case 'now':
      // ISO 8601 con milisegundos y zona — compatible con Timestamp canónico.
      return ctx.now.toISOString();

    case 'today':
      // YYYY-MM-DD en UTC — compatible con Date canónico.
      return ctx.now.toISOString().slice(0, 10);

    case 'execution.id':
      if (!ctx.executionId) throw new MissingContextError(token, path);
      return ctx.executionId;

    default: {
      const exhaustive: never = token;
      throw new BindingSourceError(
        `Unknown contextual token: ${JSON.stringify(exhaustive)}`,
        path, 'contextual',
      );
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Transform functions — puras, sin side effects
// ──────────────────────────────────────────────────────────────────
//
// Si el input no encaja con la función (ej. `lower` sobre un number),
// lanzamos TransformError. El caller decide si coercer (vía `to_string`
// envolvente) o rechazar.
//
function applyTransform(
  fn:     TransformFn,
  input:  unknown,
  params: Record<string, unknown> | undefined,
  path:   string,
): unknown {
  switch (fn) {
    case 'lower':
      assertString(input, fn, path);
      return (input as string).toLowerCase();

    case 'upper':
      assertString(input, fn, path);
      return (input as string).toUpperCase();

    case 'trim':
      assertString(input, fn, path);
      return (input as string).trim();

    case 'parse_date': {
      // Acepta string ISO o number (epoch ms). Lanza si no parsea.
      if (input == null) throw new TransformError(fn, 'input is null', path);
      const d = new Date(input as string | number);
      if (Number.isNaN(d.getTime())) {
        throw new TransformError(fn, `cannot parse '${String(input)}' as date`, path);
      }
      return d.toISOString();
    }

    case 'format_date': {
      // params.format soporta dos modos:
      //   'iso'  → ISO string (default)
      //   'date' → YYYY-MM-DD
      if (input == null) throw new TransformError(fn, 'input is null', path);
      const d = new Date(input as string | number);
      if (Number.isNaN(d.getTime())) {
        throw new TransformError(fn, `cannot parse '${String(input)}' as date`, path);
      }
      const format = (params?.format as string) ?? 'iso';
      switch (format) {
        case 'iso':  return d.toISOString();
        case 'date': return d.toISOString().slice(0, 10);
        default:     throw new TransformError(fn, `unsupported format '${format}'`, path);
      }
    }

    case 'to_string':
      if (input == null) return '';
      if (typeof input === 'object') return JSON.stringify(input);
      return String(input);

    case 'to_number': {
      if (input == null || input === '') {
        throw new TransformError(fn, 'input is null or empty', path);
      }
      const n = Number(input);
      if (Number.isNaN(n)) {
        throw new TransformError(fn, `cannot coerce '${String(input)}' to number`, path);
      }
      return n;
    }

    case 'to_boolean': {
      // Más permisivo que `Boolean()` para que strings legibles funcionen.
      if (typeof input === 'boolean') return input;
      if (typeof input === 'number')  return input !== 0;
      if (typeof input === 'string') {
        const s = input.trim().toLowerCase();
        if (['true',  '1', 'yes', 'y', 'on'].includes(s)) return true;
        if (['false', '0', 'no',  'n', 'off', ''].includes(s)) return false;
        throw new TransformError(fn, `cannot coerce '${input}' to boolean`, path);
      }
      if (input == null) return false;
      // objects / arrays — error explícito
      throw new TransformError(fn, `cannot coerce ${typeof input} to boolean`, path);
    }

    case 'json_parse': {
      if (typeof input !== 'string') {
        throw new TransformError(fn, `expected string, got ${typeof input}`, path);
      }
      try {
        return JSON.parse(input);
      } catch (err) {
        throw new TransformError(fn, (err as Error).message, path);
      }
    }

    case 'json_stringify':
      try {
        return JSON.stringify(input);
      } catch (err) {
        throw new TransformError(fn, (err as Error).message, path);
      }

    default: {
      const exhaustive: never = fn;
      throw new TransformError(exhaustive as TransformFn, 'unknown transform fn', path);
    }
  }
}

function assertString(input: unknown, fn: TransformFn, path: string): void {
  if (typeof input !== 'string') {
    throw new TransformError(fn, `expected string, got ${typeof input}`, path);
  }
}

// ──────────────────────────────────────────────────────────────────
// Computed (JSONata) — sandbox-wrapped
// ──────────────────────────────────────────────────────────────────
//
// `inputs` se resuelve recursivamente primero. Cada nombre de input
// queda disponible en el scope JSONata como `$<name>`. El parsing
// mismo de la expresión es defensivo: invalid syntax → ComputedError
// inmediato sin tocar el evaluator.
//
async function evaluateComputed(
  expression: string,
  inputs:     Record<string, BindingSource>,
  ctx:        ResolverContext,
  opts:       ResolveOptions,
  path:       string,
): Promise<unknown> {
  // 1. Resolver inputs recursivamente (en paralelo — son independientes).
  const inputNames = Object.keys(inputs);
  const inputResults = await Promise.all(
    inputNames.map(async (name) => {
      const r = await resolveAt(inputs[name], ctx, opts, `${path}.inputs.${name}`);
      return [name, r.value] as const;
    }),
  );
  const resolvedInputs: Record<string, unknown> = Object.fromEntries(inputResults);

  // 2. Compile la expresión (jsonata() throws sync on syntax error).
  let expr: ReturnType<typeof jsonata>;
  try {
    expr = jsonata(expression);
  } catch (err) {
    throw new ComputedError(`syntax: ${(err as Error).message}`, path);
  }

  // 3. Bind cada input como variable $<name>.
  for (const [name, value] of Object.entries(resolvedInputs)) {
    try {
      expr.assign(name, value);
    } catch (err) {
      throw new ComputedError(`cannot bind '${name}': ${(err as Error).message}`, path);
    }
  }

  // 4. Sandbox: input size + timeout + output size.
  const inputCap   = opts.computedInputCapBytes  ?? DEFAULT_INPUT_CAP_BYTES;
  const outputCap  = opts.computedOutputCapBytes ?? DEFAULT_OUTPUT_CAP_BYTES;
  const timeoutMs  = opts.computedTimeoutMs      ?? DEFAULT_TIMEOUT_MS;

  try {
    assertInputSize(resolvedInputs, inputCap);
  } catch (err) {
    throw new ComputedError(`input size: ${(err as Error).message}`, path);
  }

  let result: unknown;
  try {
    // El root del eval (segundo arg `data`) no se usa — vinculamos vía $vars.
    // Pasamos {} para no exponer datos no-declarados.
    result = await runWithTimeout(() => expr.evaluate({}), timeoutMs);
  } catch (err) {
    throw new ComputedError((err as Error).message, path);
  }

  try {
    assertOutputSize(result, outputCap);
  } catch (err) {
    throw new ComputedError(`output size: ${(err as Error).message}`, path);
  }

  return result;
}

// ──────────────────────────────────────────────────────────────────
// Conveniencias — para callers que ya tienen otRow + identity context
// ──────────────────────────────────────────────────────────────────

/**
 * Resuelve múltiples sources contra el mismo contexto. Ejecuta en
 * paralelo (los sources son independientes entre sí). Si cualquiera
 * falla, propaga el error del primero rechazado.
 */
export async function resolveBindingSources(
  sources: BindingSource[],
  ctx:     ResolverContext,
  opts:    ResolveOptions = {},
): Promise<ResolveResult[]> {
  return Promise.all(sources.map((s) => resolveBindingSource(s, ctx, opts)));
}

/**
 * Helper de tipo — útil al construir contextos con `now` real
 * (executor) o con `now` fijo (tests/replay).
 */
export function makeResolverContext(input: {
  otRow:       Record<string, unknown> | null;
  user:        { id: string; email?: string };
  workspace:   { id: string };
  now:         Date;
  executionId: string;
}): ResolverContext {
  return { ...input };
}

// Re-export del CanonicalDataType para callers que tipan sobre
// `static.literalType` después de resolver.
export type { CanonicalDataType };
