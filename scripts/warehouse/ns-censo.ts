/**
 * CENSO DEL PARADIGMA DE NAMESPACES — ¿cuántos niveles hay de verdad, y quién los crea?
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/ns-censo.ts
 *
 * La pregunta que contesta: si un usuario crea el catálogo `org` y el esquema
 * `supplychain`, ¿puede escribir `UPDATE org.supplychain.chain1`? Eso depende de tres
 * cosas que **no se pueden suponer**: qué hay en Index, qué namespaces existen de verdad
 * en el catálogo Iceberg, y si el nombre de catálogo es un dato o una constante.
 */
import supabaseAdmin from '../../lib/db/client';

async function main() {
  console.log('\n⭐ Censo del paradigma de namespaces\n');

  const { data: cats } = await supabaseAdmin
    .from('catalogs').select('id, name, workspace_id').order('name');
  console.log(`  catálogos en Index: ${cats?.length ?? 0}`);
  for (const c of cats ?? []) console.log(`    · ${(c as any).name}   ws=${String((c as any).workspace_id).slice(0, 8)}`);

  const { data: schs } = await supabaseAdmin
    .from('schemas').select('id, name, catalog_id').order('name');
  console.log(`\n  esquemas en Index: ${schs?.length ?? 0}`);
  // ⚠️ Se agrupa por ID, no por NOMBRE: hay OCHO catálogos llamados `main` (uno por
  // workspace) y agrupar por nombre los funde en uno. La primera versión de esta sonda
  // lo hizo, y enseñaba 14 esquemas colgando de un único `main` inexistente.
  const porCat = new Map<string, string[]>();
  for (const s of schs ?? []) {
    const cat = (cats ?? []).find((c: any) => c.id === (s as any).catalog_id) as any;
    const k = `${cat?.name ?? '(?)'}  [ws ${String(cat?.workspace_id ?? '?').slice(0, 8)}]`;
    porCat.set(k, [...(porCat.get(k) ?? []), (s as any).name]);
  }
  for (const [c, ss] of porCat) console.log(`    · ${c} → {${ss.join(', ')}}`);
  const sinEsquemas = (cats ?? []).filter((c: any) => !(schs ?? []).some((s: any) => s.catalog_id === c.id));
  if (sinEsquemas.length) console.log(`    ⚠️ catálogos SIN ningún esquema: ${sinEsquemas.map((c: any) => c.name).join(', ')}`);

  // ⭐ Lo que de verdad decide: el namespace ESTAMPADO en cada dataset. Si la pareja
  // catalog.schema de Index no coincide con él, hay dos verdades y una miente.
  const { data: ds } = await supabaseAdmin
    .from('datasets').select('iceberg_namespace').limit(2000);
  const cuenta = new Map<string, number>();
  for (const d of ds ?? []) {
    const k = (d as any).iceberg_namespace ?? '(NULL ⇒ usa el fallback)';
    cuenta.set(k, (cuenta.get(k) ?? 0) + 1);
  }
  console.log('\n  namespaces ESTAMPADOS en datasets:');
  for (const [k, n] of [...cuenta].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(4)}  ${k}`);
  }

  console.log(`\n  LAKEHOUSE_NAMESPACE (colocación, Node) = ${process.env.LAKEHOUSE_NAMESPACE ?? '(sin fijar)'}`);
}

main().catch((e) => { console.error(e); process.exit(2); });
