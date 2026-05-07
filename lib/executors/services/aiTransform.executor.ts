// lib/executors/services/aiTransform.executor.ts
// ============================================================================
// AI Transform Executor — runs the JS code generated from natural-language
// instructions in the UI. Generation of jsCode from instructions belongs to
// a separate UI endpoint (LLM call) and is NOT performed here.
//
// If `jsCode` is missing, return an explanatory error so the user knows to
// click "Generate code" in the node UI before executing.
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

const EXEC_TIMEOUT_MS = 5_000;

function runUserCode(jsCode: string, items: any[]): any {
  // Function-constructor sandbox: no closure access, only the args we pass.
  // The generated code is expected to either return a value or set `result`.
  // Equivalent to a Code node — same trust boundary (server-side, signed-in user).
  const wrapped = `
    "use strict";
    let result;
    ${jsCode}
    return (typeof result !== 'undefined') ? result : items;
  `;
  // eslint-disable-next-line no-new-func
  const fn = new Function('items', '$input', '$json', wrapped);
  return fn(items, { all: () => items, first: () => items[0], item: items[0] }, items[0] ?? {});
}

export const aiTransformExecutor: ServiceExecutor = {
  name: 'AI Transform',

  supportedOperations: ['aiTransform:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const jsCode: string = (parameters.jsCode || '').trim();
      const instructions: string = (parameters.instructions || '').trim();

      if (!jsCode) {
        return {
          success: false,
          error: instructions
            ? "AI Transform has instructions but no generated code. Click 'Generate code' in the node UI first."
            : "AI Transform requires either jsCode or instructions. Open the node UI and write instructions, then click 'Generate code'.",
        };
      }

      const inputData = parameters.inputData;
      const items: any[] = Array.isArray(inputData)
        ? inputData
        : (inputData != null ? [inputData] : []);

      const result = await Promise.race([
        Promise.resolve().then(() => runUserCode(jsCode, items)),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`AI Transform exceeded ${EXEC_TIMEOUT_MS}ms timeout`)), EXEC_TIMEOUT_MS),
        ),
      ]);

      return {
        success: true,
        data: result,
        meta: {
          itemCount: Array.isArray(result) ? result.length : 1,
          codeLength: jsCode.length,
          hasInstructions: !!instructions,
        },
      };
    } catch (err: any) {
      return { success: false, error: `AI Transform error: ${err.message}` };
    }
  },
};
