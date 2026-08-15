// app/api/model/auto-detect/route.ts
//
// ⭐ SUP·1 · LA RUTA QUE `AutoDetectWizard` LLAMA Y NUNCA EXISTIÓ.
//
// El censo de superficie (`sup0-censo-de-superficie.ts`) la encontró como **huérfana**:
// `AutoDetectWizard.tsx` hace `POST /api/model/auto-detect` para encolar un trabajo y
// luego `GET …?jobId=` para sondearlo, y **no hay nada al otro lado** — ni esta ruta, ni
// una acción en `/api/model`, ni un worker. La funcionalidad no está construida.
//
// ── POR QUÉ UNA RUTA QUE DICE «NO» EN VEZ DE NINGUNA RUTA ───────────
//
// Sin ella, Next contesta **404 con HTML**, y el wizard hace `await res.json()` sobre esa
// página. El usuario no ve «esto no está disponible»: ve `Unexpected token '<'`, que
// parece un fallo de red o un bug del navegador y manda a depurar donde no es.
//
// ⇒ Un **501 con cuerpo JSON** dice la verdad en el vocabulario que el llamante ya
// entiende: el wizard lee `data.error` y lo enseña tal cual (`AutoDetectWizard.tsx:167`).
// La pantalla deja de fingir que la función existe, que es lo que pedía SUP·1: *«nada que
// finja estar vivo»*.
//
// ⚠️ Esto **no implementa la detección**. Es el contrato del hueco, escrito para que se vea
// desde fuera. Cuando se construya, este fichero se rellena y el wizard no cambia — su
// forma (encolar → `jobId` → sondear) ya está fijada aquí.
//
// ⚠️ Y no se borra la llamada del wizard a propósito: retirarla escondería que hay una
// pantalla entera esperando un backend. El hueco tiene que ser visible.

import { NextResponse } from 'next/server';

/** Lo que el llamante espera leer cuando algo va mal. Mismo campo en las dos rutas. */
const NO_CONSTRUIDO = {
  error:
    'La detección automática todavía no está disponible: su backend no está construido. ' +
    'El asistente puede configurarse, pero no hay nada que ejecute la extracción.',
  status: 'not-implemented',
} as const;

/** Encolar un trabajo de detección. */
export async function POST(): Promise<NextResponse> {
  return NextResponse.json(NO_CONSTRUIDO, { status: 501 });
}

/** Sondear un trabajo por `?jobId=`. */
export async function GET(): Promise<NextResponse> {
  // ⚠️ El wizard llama aquí con la URL malformada
  // `…?jobId=${encodeURIComponent(jobId)})}` — con un `)}` de más pegado al final. Da
  // igual mientras la respuesta sea ésta, pero está anotado en su sitio para que no se
  // arregle a medias el día que esto se implemente.
  return NextResponse.json({ ...NO_CONSTRUIDO, progress: null, proposals: [], linkProposals: [] }, { status: 501 });
}
