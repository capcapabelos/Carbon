/**
 * M5 · N3 · ¿QUÉ DISCRIMINA DE VERDAD ENTRE «VER» Y «LEER»?
 *
 * El approach de M5 se puso a sí mismo un riesgo (§6): *«ver ≠ leer se queda en dos
 * funciones que devuelven lo mismo»*, con su mitigación: **el test de N3 exige un caso
 * donde DIFIERAN; si no se puede construir, la separación no está hecha**.
 *
 * Así que antes de escribir los dos predicados, esto cuenta cuántos objetos REALES caen
 * hoy en cada candidato a discriminador:
 *
 *   ① SIN COORDENADA FÍSICA — `iceberg_namespace` NULL. El objeto existe en el
 *      catálogo y se enseña en `SHOW TABLES`, pero no se le puede construir un FQN:
 *      leerlo es imposible. Hoy eso NO se dice — se intenta y revienta en el motor.
 *   ② SIN ESQUEMA — `schema` vacío. Sale en `SHOW`, no sale en
 *      `information_schema.columns`, y un `SELECT *` no tiene forma conocida.
 *   ③ ESTADO — `status`: un objeto que falló su sync no es legible aunque exista.
 *   ④ VISTAS CON ATADURAS ROTAS — la vista se ve, pero su cuerpo apunta a algo que ya
 *      no está: leerla falla.
 *   ⑤ EL ROL — cuántos miembros tienen cada rol (¿hay alguno para el que «leer» deba
 *      significar algo distinto de «ver»?).
 *
 * SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-n3-discriminadores.ts
 */
import supabaseAdmin from '../../lib/db/client';

async function main(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, status, schema, iceberg_namespace, view_definition, view_bindings, workspace_id, service');
  if (error) { console.error(error.message); process.exit(1); }
  const rows = (data ?? []) as any[];

  console.log('═'.repeat(76));
  console.log(`M5 · N3 · DISCRIMINADORES REALES  (${rows.length} objetos)`);
  console.log('═'.repeat(76));

  const sinNamespace = rows.filter((r) => !r.iceberg_namespace);
  const sinEsquema = rows.filter((r) => !Array.isArray(r.schema) || r.schema.length === 0);
  const porEstado = new Map<string, number>();
  for (const r of rows) porEstado.set(String(r.status ?? '∅'), (porEstado.get(String(r.status ?? '∅')) ?? 0) + 1);

  console.log(`\n① SIN coordenada física (iceberg_namespace NULL) : ${sinNamespace.length}`);
  for (const r of sinNamespace.slice(0, 10)) console.log(`     · ${r.name}  (${r.service ?? '∅'} · status=${r.status ?? '∅'})`);
  if (sinNamespace.length > 10) console.log(`     … y ${sinNamespace.length - 10} más`);

  console.log(`\n② SIN esquema en Index                            : ${sinEsquema.length}`);
  for (const r of sinEsquema.slice(0, 10)) console.log(`     · ${r.name}  (ns=${r.iceberg_namespace ?? '∅'} · status=${r.status ?? '∅'})`);
  if (sinEsquema.length > 10) console.log(`     … y ${sinEsquema.length - 10} más`);

  console.log('\n③ ESTADOS presentes:');
  for (const [s, n] of [...porEstado.entries()].sort((a, b) => b[1] - a[1])) console.log(`     ${s.padEnd(18)} ${n}`);

  // ④ Vistas con ataduras que no resuelven contra los objetos vivos.
  const vivos = new Set(rows.map((r) => r.id));
  const vistas = rows.filter((r) => r.view_definition != null);
  let rotas = 0;
  for (const v of vistas) {
    const b = (v.view_bindings ?? {}) as Record<string, string>;
    const perdidas = Object.entries(b).filter(([, id]) => !vivos.has(id));
    if (perdidas.length) { rotas++; console.log(`\n④ vista con ataduras rotas: ${v.name} → ${perdidas.map(([n]) => n).join(', ')}`); }
  }
  console.log(`\n④ vistas: ${vistas.length} · con ataduras rotas: ${rotas}`);

  // ⑤ Roles.
  const { data: miembros } = await supabaseAdmin.from('workspace_members').select('workspace_id, role');
  const porRol = new Map<string, number>();
  for (const m of (miembros ?? []) as any[]) porRol.set(m.role, (porRol.get(m.role) ?? 0) + 1);
  console.log('\n⑤ roles en workspace_members:');
  for (const [r, n] of porRol) console.log(`     ${r.padEnd(10)} ${n}`);

  // ── El veredicto que decide N3 ────────────────────────────────────────────
  const noLegibles = new Set([...sinNamespace, ...sinEsquema].map((r) => r.id));
  console.log(`\n${'─'.repeat(76)}`);
  console.log(`OBJETOS QUE SE VEN Y NO SE PUEDEN LEER : ${noLegibles.size} / ${rows.length}`);
  console.log(
    noLegibles.size > 0
      ? '⇒ «ver ≠ leer» tiene casos REALES hoy. La separación no es teórica.'
      : '⇒ NO hay caso real: si N3 sigue adelante, los dos predicados serían el mismo.',
  );
  console.log('═'.repeat(76));
}

main().catch((e) => { console.error(e); process.exit(1); });
