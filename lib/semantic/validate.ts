// lib/semantic/validate.ts
// ═══════════════════════════════════════════════════════════════════
// Normalización y traducción de errores compartidas por las rutas de escritura
// del Semantic Context Graph.
//
// Vive aquí y no en un `route.ts` a propósito: un route handler de App Router
// sólo debe exportar métodos HTTP y config reconocida — cualquier otro export
// se le atraganta al chequeo de tipos de rutas de Next.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';

/** Sinónimos: recortados, sin vacíos y sin duplicados (case-insensitive).
 *  Un duplicado sólo añade ruido a la resolución en lenguaje natural. */
export function normalizeSynonyms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of raw) {
    if (typeof s !== 'string') continue;
    const v = s.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** Los errores que puede devolver el insert/update de un término. PostgREST
 *  sólo aporta el 23505; el resto los levanta el trigger de FQN con
 *  RAISE EXCEPTION (ciclo, padre en otro glosario, referencia inexistente) —
 *  y ésos son culpa del caller, así que 400, no 500. */
export function termWriteError(error: { code?: string; message: string }, name: string) {
  if (error.code === '23505') {
    return NextResponse.json(
      { error: 'term_exists', message: `Ya existe un término "${name}" en ese nivel` },
      { status: 409 },
    );
  }
  if (/ciclo|otro glosario|no existe/i.test(error.message)) {
    return NextResponse.json({ error: 'bad_request', message: error.message }, { status: 400 });
  }
  return NextResponse.json({ error: 'term_write_failed', message: error.message }, { status: 500 });
}
