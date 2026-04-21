// ═══════════════════════════════════════════════════════════════════
// lib/workers/canvas-data-lineage.ts
//
// Fase 8.2 — Data lineage del canvas.
//
// Responsabilidad
// ───────────────
// Empaquetar los outputs de nodos previamente ejecutados en un payload
// serializable que el siguiente nodo recibe como `__stepOutputs`.
// Habilita el contrato `stepped` (Q4): el mapping del action_type lee
// de `$step.<nodeId>.output.<field>` en vez de `$upstream.item.<field>`.
//
// Por qué nodeId (y no step_1/step_2)
// ───────────────────────────────────
// El ordinal es frágil: reordenar el canvas rompe expressions. El
// nodeId es estable a lo largo del lifecycle del workflow. Además el
// frontend conoce los nodeIds (son el identifier del nodo en el DAG)
// y puede ofrecer autocomplete sin ambigüedad.
//
// Size cap + truncation
// ─────────────────────
// El payload acumula con cada step. Cap 256KB total (default) con
// truncation marker. Cuando el cap se alcanza, las entradas más
// antiguas se drop primero (FIFO) — el step N-1 es más relevante que
// el step 1 para el siguiente nodo.
//
// Contrato de `__stepOutputs`
// ───────────────────────────
// ```
// {
//   "<nodeId>": {
//     "output":   <any[] | any>  // valor crudo del step
//     "truncated": boolean       // true si se dropeó por cap
//   },
//   ...
// }
// ```
//
// Zero-throw, pure-functional. Tests cubren truncation + shape.
// ═══════════════════════════════════════════════════════════════════

// ── Constantes ───────────────────────────────────────────────────────

/** Límite del payload `__stepOutputs` serializado (bytes JSON). */
export const DEFAULT_MAX_STEP_OUTPUTS_BYTES = 256 * 1024;   // 256KB

/** Marker para indicar truncation downstream (observable en DevTools). */
export const TRUNCATION_MARKER = '__step_outputs_truncated__';

/** Clave bajo la cual el canvas-worker inyecta el payload en cleanParams. */
export const STEP_OUTPUTS_KEY = '__stepOutputs';

// ── Types ───────────────────────────────────────────────────────────

export interface StepOutputEntry {
  /** Output crudo del nodo. `any[]` es lo normal (data of items); scalar
   *  en casos edge (errors wrapped). */
  output:    any;
  /** true si esta entrada se redujo/descartó parcialmente por cap. */
  truncated: boolean;
}

export type StepOutputsPayload = Record<string, StepOutputEntry>;

export interface BuildStepOutputsOptions {
  /** Max bytes del JSON serializado. Default 256KB. */
  maxBytes?: number;
}

export interface BuildStepOutputsResult {
  payload:        StepOutputsPayload;
  totalBytes:     number;
  droppedNodeIds: string[];      // nodeIds descartados por cap
  truncated:      boolean;       // true si se dropeó al menos uno
}

// ────────────────────────────────────────────────────────────────────
// BUILD
// ────────────────────────────────────────────────────────────────────

/**
 * Construye el payload a partir de un Map ordenado de outputs previos.
 * El orden de iteración del Map es el orden de inserción (= orden de
 * ejecución del DAG). FIFO drop: los primeros en entrar son los
 * primeros en salir si hay presión de cap.
 */
export function buildStepOutputs(
  nodeOutputs: Map<string, any>,
  opts: BuildStepOutputsOptions = {},
): BuildStepOutputsResult {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_STEP_OUTPUTS_BYTES;

  // Build entries en orden de ejecución.
  const entries: Array<[string, StepOutputEntry]> = [];
  for (const [nodeId, output] of nodeOutputs) {
    entries.push([nodeId, { output: safeClone(output), truncated: false }]);
  }

  // Serialize + measure. Si cabe, devolver directo.
  let payload: StepOutputsPayload = Object.fromEntries(entries);
  let bytes = jsonSize(payload);
  if (bytes <= maxBytes) {
    return { payload, totalBytes: bytes, droppedNodeIds: [], truncated: false };
  }

  // Over-budget: drop from FIFO hasta que quepa. Preservamos al menos
  // la última entrada (el step más reciente — el más relevante).
  const dropped: string[] = [];
  while (entries.length > 1 && bytes > maxBytes) {
    const [removedId] = entries.shift()!;
    dropped.push(removedId);
    payload = Object.fromEntries(entries);
    bytes = jsonSize(payload);
  }

  // Si aun con 1 sola entrada seguimos sobre cap, truncamos su output
  // crudo con marker para no bloquear el pipeline entero.
  if (bytes > maxBytes && entries.length === 1) {
    const [lastId, lastEntry] = entries[0];
    payload = {
      [lastId]: {
        output:    { [TRUNCATION_MARKER]: true, reason: `output exceeds ${maxBytes} bytes` },
        truncated: true,
      },
    };
    bytes = jsonSize(payload);
  }

  return {
    payload,
    totalBytes:     bytes,
    droppedNodeIds: dropped,
    truncated:      true,
  };
}

// ────────────────────────────────────────────────────────────────────
// HELPERS
// ────────────────────────────────────────────────────────────────────

/**
 * Clona defensivamente el output para aislar mutations downstream y
 * normalizar a un shape JSON-seguro. Si el clone falla (circular refs),
 * reemplaza con marker — preferible perder el step que romper el canvas.
 */
function safeClone(value: any): any {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return { [TRUNCATION_MARKER]: true, reason: 'unserializable (circular or non-JSON)' };
  }
}

/** Tamaño en bytes del JSON serializado. UTF-16 length approximation. */
function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch {
    return Number.POSITIVE_INFINITY;   // si no se serializa, asume over-cap
  }
}
