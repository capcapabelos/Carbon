// ═══════════════════════════════════════════════════════════════════
// lib/governance/scan-plan.ts
//
// ⭐⭐⭐ S·2·b · EL PLAN, COMPLETADO EN LA CARA — de `plan-tasks` a `file-scan-tasks`.
//
// ── EL PROBLEMA, MEDIDO ─────────────────────────────────────────────
// El scan planning de la spec son DOS llamadas:
//
//   ①  `POST …/tables/{t}/plan`   → el servidor planifica
//   ②  `POST …/tables/{t}/tasks`  → el cliente canjea cada *token* por sus ficheros
//
// La spec permite que ① conteste el plan ENTERO (`status: completed` + `file-scan-tasks`)
// y entonces ② sobra. **Gravitino 1.2.0 elige lo otro**: devuelve `plan-tasks` (tokens) y
// **no sirve `/tasks`** — sus únicos sufijos son `{table}`, `/metrics`, `/credentials` y
// `/scan`, comprobado en su jar. Da tokens y no tiene ventanilla donde canjearlos.
//
// Medido el 2026-08-14: con la delegación encendida, Spark falla con
// `UnsupportedOperationException: Server does not support endpoint: POST …/tables/{table}/tasks`
// y **las lecturas del inquilino se caen**.
//
// ── LA SALIDA, Y POR QUÉ ES LA ELEGANTE ─────────────────────────────
// El `plan-task` de Gravitino **no es un token opaco**: es un `file-scan-task` de la spec
// serializado como string —`task-type`, `schema`, `spec`, `data-file`, `start`, `length`,
// `delete-files`, `residual-filter`—. Así que la cara puede **completar el plan** y
// devolverle al cliente la forma que la spec ya contempla:
//
//   {status: completed, plan-tasks: ["{…}"]}   →   {status: completed, file-scan-tasks: [{…}]}
//
// El cliente recibe el plan entero y **nunca llama a `/tasks`**. Una llamada en vez de dos.
//
// ⭐ Y no es un parche: es **el mismo oficio que la cara ya hace** —traducir entre el
// vocabulario del motor y el del catálogo, como con el nombre, el namespace y el sufijo—.
// Además es **exactamente el punto donde S·3 inyectará la política**: quien ya toca las
// tareas del plan es quien podrá filtrarlas.
//
// ── ⚠️ LA REGLA QUE GOBIERNA ESTE MÓDULO: TODO O NADA ───────────────
// Si un solo token no se puede materializar, **no se convierte ninguno**. Un plan a medias
// no da error: da MENOS FILAS. Sería un fallo de corrección silencioso — la peor clase, y
// la que este repositorio persigue desde el primer día. Ante la duda se devuelve la
// respuesta intacta y que el cliente falle ruidosamente pidiendo `/tasks`.
// ═══════════════════════════════════════════════════════════════════

/** Lo que el catálogo devuelve, en la parte que nos importa. */
interface RespuestaPlan {
  status?: unknown;
  'plan-tasks'?: unknown;
  'file-scan-tasks'?: unknown;
  [k: string]: unknown;
}

export interface PlanCompletado {
  /** `true` si se materializaron tokens en tareas. */
  convertido: boolean;
  /** Cuántas tareas tiene el plan resultante. */
  tareas: number;
  /** El cuerpo a devolverle al cliente. */
  cuerpo: Record<string, unknown>;
  /** Por qué NO se convirtió, cuando no se convirtió. Para el log, no para el usuario. */
  motivo?: string;
}

/** Un `file-scan-task` mínimamente creíble: sin `data-file` no hay nada que leer. */
function esTareaDeFichero(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object') return false;
  const t = v as Record<string, unknown>;
  return t['task-type'] === 'file-scan-task' && Boolean(t['data-file']);
}

/**
 * ⭐ Completa un plan de escaneo: materializa los `plan-tasks` en `file-scan-tasks`.
 *
 * Función **pura**. No sabe quién la llama ni habla con nadie — igual que
 * `policy-applier`, y por el mismo motivo: es la pieza que S·3 tendrá que envolver.
 *
 * No toca la respuesta cuando:
 *   · el plan no está `completed` (es asíncrono: el cliente preguntará luego);
 *   · ya trae `file-scan-tasks` (el catálogo hizo el trabajo entero);
 *   · **algún token no se puede materializar** — ver la regla del todo-o-nada.
 */
export function completarPlan(cuerpo: unknown): PlanCompletado {
  if (!cuerpo || typeof cuerpo !== 'object') {
    return { convertido: false, tareas: 0, cuerpo: {}, motivo: 'la respuesta no es un objeto' };
  }
  const r = cuerpo as RespuestaPlan;
  const salida = { ...r } as Record<string, unknown>;

  const yaHechas = Array.isArray(r['file-scan-tasks']) ? (r['file-scan-tasks'] as unknown[]) : null;
  if (yaHechas && yaHechas.length > 0) {
    return { convertido: false, tareas: yaHechas.length, cuerpo: salida, motivo: 'el catálogo ya devolvió file-scan-tasks' };
  }

  // ⚠️ `submitted` / `failed` / `cancelled` NO se tocan: convertir un plan que aún no
  // existe sería inventarlo.
  if (r.status !== 'completed') {
    return { convertido: false, tareas: 0, cuerpo: salida, motivo: `status=${String(r.status)}` };
  }

  const tokens = Array.isArray(r['plan-tasks']) ? (r['plan-tasks'] as unknown[]) : null;
  if (!tokens) {
    return { convertido: false, tareas: 0, cuerpo: salida, motivo: 'sin `plan-tasks`' };
  }
  // Un plan completado y vacío es legítimo: una tabla sin ficheros que leer. Se
  // convierte igual —a una lista vacía— para que el cliente no vaya a `/tasks` a por nada.
  if (tokens.length === 0) {
    delete salida['plan-tasks'];
    salida['file-scan-tasks'] = [];
    return { convertido: true, tareas: 0, cuerpo: salida };
  }

  const tareas: Record<string, unknown>[] = [];
  for (const t of tokens) {
    let parsed: unknown = t;
    if (typeof t === 'string') {
      try { parsed = JSON.parse(t); } catch {
        // TODO O NADA: un token opaco de verdad significa que este catálogo espera que
        // se le pregunte por `/tasks`, y adivinar el resto daría un plan incompleto.
        return { convertido: false, tareas: 0, cuerpo: salida, motivo: 'hay tokens opacos (no JSON)' };
      }
    }
    if (!esTareaDeFichero(parsed)) {
      return { convertido: false, tareas: 0, cuerpo: salida, motivo: 'un token no es un `file-scan-task`' };
    }
    tareas.push(parsed);
  }

  delete salida['plan-tasks'];
  salida['file-scan-tasks'] = tareas;
  return { convertido: true, tareas: tareas.length, cuerpo: salida };
}
