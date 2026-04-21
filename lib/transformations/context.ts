// ═══════════════════════════════════════════════════════════════════
// lib/transformations/context.ts
//
// Fase 5.3 — Builders de context whitelist para el engine de
// expresiones.
//
// Principio
// ─────────
// JSONata evalúa contra un objeto de entrada arbitrario. Nosotros
// construimos ese objeto explícitamente, exponiendo SOLO lo que el
// user debe poder leer. Nunca `process`, `global`, funciones custom
// ni objetos con métodos.
//
// 3 builders:
//   · buildInputContext     — mapping de input params hacia el servicio
//   · buildOutputContext    — mapping de respuesta del servicio hacia OT
//   · buildConditionContext — eval de submission.conditions[] (Fase 4)
//
// Cada builder devuelve un plain object congelado (Object.freeze) para
// prevenir mutaciones accidentales dentro de JSONata.
// ═══════════════════════════════════════════════════════════════════

// ── Tipos públicos ─────────────────────────────────────────────────

export interface UserCtx {
  id: string;
  role?: string | null;
  email?: string | null;
}

export interface WorkspaceCtx {
  id: string;
}

// ── Input context ──────────────────────────────────────────────────

/**
 * Context para `computed` expressions en INPUT mapping.
 *
 * Exposed namespaces (siempre):
 *   · upstream  — item producido por el nodo upstream OT-scoped (null
 *                 si es root o contract='stepped')
 *   · params    — raw params del caller (sin las __internal keys)
 *   · user      — {id, role, email} del caller
 *   · workspace — {id}
 *   · now       — ISO string del momento de evaluación
 *
 * Fase 8.3 — Expuesto condicionalmente:
 *   · step      — map `{nodeId: {output, truncated}}` de outputs de
 *                 nodos previos del canvas. Solo presente cuando el
 *                 caller pasa `stepOutputs` (contract='stepped').
 *
 * Contract boundary
 * ─────────────────
 * El caller (mapping.ts) decide qué namespace pasar según el contract
 * del action_type:
 *   ontological → {upstream, ...}         (step absent)
 *   stepped     → {stepOutputs, ...}      (upstream ausente de la
 *                                          llamada → queda null en el
 *                                          frozen context, lo cual es
 *                                          el shape esperado)
 */
export function buildInputContext(input: {
  upstream?:  Record<string, any> | null;
  /** Fase 8.3 — outputs de nodos previos del canvas, indexados por
   *  nodeId. Si se pasa, el namespace `step` se expone al JSONata eval. */
  stepOutputs?: Record<string, any> | null;
  params?:    Record<string, any>;
  user?:      UserCtx;
  workspace?: WorkspaceCtx;
  now?:       Date;
}): Record<string, any> {
  const base: Record<string, any> = {
    upstream:  input.upstream ?? null,
    params:    Object.freeze({ ...(input.params ?? {}) }),
    user:      input.user
      ? Object.freeze({
          id:    input.user.id,
          role:  input.user.role  ?? null,
          email: input.user.email ?? null,
        })
      : null,
    workspace: input.workspace ? Object.freeze({ id: input.workspace.id }) : null,
    now:       (input.now ?? new Date()).toISOString(),
  };

  // Fase 8.3 — `step` namespace solo se añade si el caller lo entregó.
  // Mantener ausente por defecto evita polución del context para
  // contratos ontológicos (donde `$step` no tiene sentido).
  if (input.stepOutputs !== undefined) {
    base.step = input.stepOutputs === null
      ? null
      : freezeStepOutputs(input.stepOutputs);
  }

  return Object.freeze(base);
}

/**
 * Freeze de un nivel + shallow freeze de los entries. No vale la pena
 * un deepFreeze recursivo: los outputs pueden ser arbitrariamente
 * grandes (listas de items) y el performance cost es real. JSONata no
 * muta el input, así que shallow freeze es suficiente como guardarraíl
 * contra bugs accidentales en userland expressions.
 */
function freezeStepOutputs(outputs: Record<string, any>): Record<string, any> {
  const frozen: Record<string, any> = {};
  for (const [nodeId, entry] of Object.entries(outputs)) {
    frozen[nodeId] = typeof entry === 'object' && entry !== null
      ? Object.freeze({ ...entry })
      : entry;
  }
  return Object.freeze(frozen);
}

// ── Output context ─────────────────────────────────────────────────

/**
 * Context para `computed` expressions en OUTPUT mapping (por cada item
 * retornado por el servicio externo).
 *
 * Exposed namespaces:
 *   · item     — el item actual que se está mappeando
 *   · response — raw response del servicio (acceso a pagination, meta)
 *   · index    — posición del item en el array (0-based)
 *   · user     — {id, role, email}
 *   · workspace — {id}
 *   · now
 */
export function buildOutputContext(input: {
  item:       Record<string, any>;
  index?:     number;
  response?:  any;
  user?:      UserCtx;
  workspace?: WorkspaceCtx;
  now?:       Date;
}): Record<string, any> {
  return Object.freeze({
    item:      input.item,
    index:     typeof input.index === 'number' ? input.index : 0,
    response:  input.response ?? null,
    user:      input.user
      ? Object.freeze({
          id:    input.user.id,
          role:  input.user.role  ?? null,
          email: input.user.email ?? null,
        })
      : null,
    workspace: input.workspace ? Object.freeze({ id: input.workspace.id }) : null,
    now:       (input.now ?? new Date()).toISOString(),
  });
}

// ── Condition context (Fase 4 submission.conditions[]) ─────────────

/**
 * Context para eval de `submission.conditions[]`. Equivale a
 * buildInputContext pero sin upstream (las conditions se evalúan en
 * contexto de permiso, no de dataflow).
 */
export function buildConditionContext(input: {
  user:       UserCtx;
  workspace:  WorkspaceCtx;
  params?:    Record<string, any>;
  upstream?:  Record<string, any> | null;
  now?:       Date;
}): Record<string, any> {
  return buildInputContext(input);
}
