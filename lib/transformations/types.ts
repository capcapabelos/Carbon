// ═══════════════════════════════════════════════════════════════════
// lib/transformations/types.ts
//
// Fase 5.3 — Contratos compartidos del motor de transformaciones.
//
// Principios
// ──────────
// · Cada expresión tiene un scope canónico (input | output | condition).
// · `CompiledExpression` nunca se serializa al cliente — contiene el
//   AST crudo de JSONata y la instancia de `Expression` (no-JSON-safe).
//   Para persistencia / transporte usamos `CompileResult` (plano).
// · El sandbox clasifica outcomes en 3 buckets: success | error | timeout.
// · El type inference es best-effort — soft-warnings en mismatch, NO se
//   usan para rechazar ejecución en runtime.
// ═══════════════════════════════════════════════════════════════════

/**
 * Dónde se evalúa la expresión dentro del pipeline:
 *   · input     — mapping de params hacia el servicio externo
 *   · output    — mapping de respuesta del servicio hacia ontology properties
 *   · condition — eval booleana en Fase 4 submission.conditions[]
 */
export type ExpressionScope = 'input' | 'output' | 'condition';

/** Tipos inferidos. Alineado con OtProperty.dataType + built-ins JSONata. */
export type InferredType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'null'
  | 'array'
  | 'object'
  | 'date'
  | 'unknown';

/**
 * Schema de origen contra el que se infieren paths. Opcional — si no se
 * pasa, el inferer retorna `unknown` para paths (pero sigue inferring
 * literales, binarias y funciones built-in).
 *
 * Ejemplo:
 *   {
 *     namespaces: {
 *       upstream: { price: 'number', name: 'string' },
 *       params:   { limit: 'number' },
 *       user:     { id: 'string', role: 'string' }
 *     },
 *     targetType: 'number'
 *   }
 */
export interface SourceSchema {
  namespaces: Record<string, Record<string, InferredType>>;
  /** Tipo esperado por el caller (e.g. dataType de la OT property). */
  targetType?: InferredType;
}

/**
 * Artefacto vivo producido por `compile()` — contiene el AST crudo y la
 * Expression de JSONata. NO serializable. Vive en caché in-memory del
 * proceso; se persiste a DB la versión plana (`CompileResult`).
 */
export interface CompiledExpression {
  expression:      string;
  scope:           ExpressionScope;
  inferredType:    InferredType;
  referencedPaths: string[];
  usedFunctions:   string[];
  complexity:      number;      // cantidad de nodos AST (cap aplicado)
  /** Internal — AST crudo de JSONata (no-stable shape, no persistir). */
  _ast:            any;
  /** Internal — instancia `Expression` de JSONata (reused en evaluate). */
  _expr:           any;
}

/** Input de compile(). */
export interface CompileInput {
  expression:    string;
  scope:         ExpressionScope;
  sourceSchema?: SourceSchema;
}

/**
 * Output plano, serializable. Esto es lo que persistimos en
 * `action_types.expression_cache.entries[]` (Fase 5.2.1) y lo que
 * devuelven los endpoints de validate.
 */
export interface CompileResult {
  status:           'valid' | 'broken';
  expression:       string;
  scope:            ExpressionScope;
  /** Solo cuando status='broken'. Mensaje humano-legible. */
  error?:           string;
  /** Tipos inferidos (solo si status='valid'). */
  inferredType?:    InferredType;
  referencedPaths?: string[];
  usedFunctions?:   string[];
  complexity?:      number;
  /** Soft warnings no bloquean save — informan al user. */
  warnings?:        string[];
  /**
   * Instancia cacheada — solo cuando status='valid'. Usado internamente
   * por `evaluate()`. NUNCA enviar al cliente.
   */
  _compiled?:       CompiledExpression;
}

/** Input de evaluate(). */
export interface EvaluateInput {
  compiled: CompiledExpression;
  context:  Record<string, any>;
  opts?: {
    /** default 100ms */
    timeoutMs?:       number;
    /** default 1MB */
    inputSizeCapMB?:  number;
    /** default 256KB */
    outputSizeCapKB?: number;
  };
}

/** Output plano de evaluate(). Alineado con expression_trace.entries[]. */
export interface EvaluateResult {
  status:       'success' | 'error' | 'timeout';
  /** Solo si status='success'. Valor completo (sin cap — el cap aplica previo a retornar). */
  value?:       any;
  /** Siempre presente en success — versión truncada para persistir. */
  valuePreview?: any;
  outputType:   InferredType;
  /** True cuando outputType !== inferredType (type mismatch coerced a runtime). */
  coerced:      boolean;
  evaluationMs: number;
  /** Solo si status='error' | 'timeout'. */
  error?:       string;
}
