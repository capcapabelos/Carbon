// ═══════════════════════════════════════════════════════════════════
// lib/transformations/sandbox.ts
//
// Fase 5.3 — Guards del runtime de evaluación de expresiones.
//
// Responsabilidades
// ─────────────────
// 1. `runWithTimeout(fn, timeoutMs)` — envuelve una promesa con un
//    setTimeout que rechaza si excede el deadline.
// 2. `assertInputSize(value, capBytes)` — verifica que el context no
//    excede el cap antes de evaluar (evita ataques DoS por input).
// 3. `assertOutputSize(value, capBytes)` — verifica que el resultado
//    no excede el cap tras evaluar (cota de memory footprint).
// 4. Errores tipados (`ExpressionTimeoutError`, `ExpressionSizeError`)
//    que el engine clasifica en status buckets.
//
// Limitación conocida
// ───────────────────
// `runWithTimeout` es **cooperativo**: si JSONata hace cómputo puramente
// síncrono dentro de un tick, el setTimeout no preempta. Defense:
//   · Cap de `complexity` en compiler.ts rechaza expresiones con >500
//     nodos AST. JSONata built-ins no tienen unbounded loops excepto
//     via `$reduce` (limitado por la size del array, que ya cappeamos).
//   · Input cap (1MB) previene que se procesen datasets gigantes.
//
// Para aislamiento real contra código malicioso, habría que usar
// worker_threads o isolated-vm — out of scope para MVP (JSONata es
// un DSL cerrado, no JS arbitrario).
// ═══════════════════════════════════════════════════════════════════

export const DEFAULT_TIMEOUT_MS       = 100;
export const DEFAULT_INPUT_CAP_BYTES  = 1 * 1024 * 1024;   // 1MB
export const DEFAULT_OUTPUT_CAP_BYTES = 256 * 1024;         // 256KB

export class ExpressionTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`Expression evaluation exceeded ${timeoutMs}ms`);
    this.name      = 'ExpressionTimeoutError';
    this.timeoutMs = timeoutMs;
    Object.setPrototypeOf(this, ExpressionTimeoutError.prototype);
  }
}

export class ExpressionSizeError extends Error {
  readonly kind: 'input' | 'output';
  constructor(message: string, kind: 'input' | 'output') {
    super(message);
    this.name = 'ExpressionSizeError';
    this.kind = kind;
    Object.setPrototypeOf(this, ExpressionSizeError.prototype);
  }
}

/**
 * Ejecuta `fn()` con timeout. Si `fn` resuelve antes del deadline,
 * limpia el timer y devuelve el valor. Si no, rechaza con
 * ExpressionTimeoutError.
 */
export async function runWithTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new ExpressionTimeoutError(timeoutMs));
      }
    }, timeoutMs);

    fn()
      .then(value => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(err => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

/**
 * Rechaza contexts que exceden el cap o son no-serializables. Se llama
 * ANTES de pasar el context a JSONata.
 */
export function assertInputSize(input: unknown, capBytes: number): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(input) ?? '';
  } catch {
    throw new ExpressionSizeError('Context is not JSON-serializable (circular reference?)', 'input');
  }
  const size = Buffer.byteLength(serialized, 'utf8');
  if (size > capBytes) {
    throw new ExpressionSizeError(
      `Context exceeds input cap (${size} bytes > ${capBytes} bytes)`,
      'input',
    );
  }
}

/**
 * Rechaza outputs que exceden el cap. Se llama DESPUÉS de evaluar, antes
 * de devolver el valor al caller.
 */
export function assertOutputSize(output: unknown, capBytes: number): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(output) ?? '';
  } catch {
    // Output no-serializable (Function, Symbol, circular) — rechazamos.
    throw new ExpressionSizeError('Output is not JSON-serializable', 'output');
  }
  const size = Buffer.byteLength(serialized, 'utf8');
  if (size > capBytes) {
    throw new ExpressionSizeError(
      `Output exceeds cap (${size} bytes > ${capBytes} bytes)`,
      'output',
    );
  }
}
