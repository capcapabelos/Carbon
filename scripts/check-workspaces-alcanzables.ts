#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// 🔒 TRINQUETE · ningún workspace se queda SIN MIEMBROS
//
//   npm run check:workspaces
//
// ── EL FALLO QUE ESTE TRINQUETE VIGILA, Y CÓMO SE DESCUBRIÓ ────────
// El 2026-08-15 se limpiaron de `workspace_members` las cuentas «que la instancia live de
// Clerk no conoce», por considerarlas residuo de desarrollo escrito en la base de
// producción. La regla parecía sólida. La premisa era falsa:
//
//   ⛔ **El workspace PRINCIPAL de la plataforma pertenece a una organización de la
//      instancia de DESARROLLO.** Sus cinco miembros no eran residuo: eran todos los que
//      tenía. Al borrarlos, la aplicación empezó a devolver 404 en su dashboard.
//
// ── ⭐ POR QUÉ ESTE INVARIANTE Y NO EL OTRO ────────────────────────
// El trinquete que se escribió primero vigilaba **la procedencia del sujeto** («todos de
// la misma instancia de Clerk»). Habría dado ROJO sobre un estado legítimo y pedido
// exactamente la limpieza que rompió el sistema.
//
// Éste vigila **el efecto**, no la procedencia:
//
//   ⇒ **Un workspace sin miembros es inalcanzable.** No hay nadie que pueda entrar en él,
//     ni conceder permisos, ni recuperarlo — y sus datos siguen ahí.
//
// Ese enunciado no depende de qué instancia de identidad esté de moda, ni de cuántas
// haya, ni de si alguien decide mañana que el workspace principal se muda. Un invariante
// que sobrevive al cambio de premisa es el único que sirve de trinquete.
//
// 🪤 La lección general: **una regla de limpieza correcta puede tener una premisa
//    equivocada.** Lo que salva no es afinar la regla, es vigilar el DAÑO que puede hacer.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

interface Fila {
  id: string;
  slug: string;
  miembros: number;
  datasets: number;
}

async function main(): Promise<void> {
  if (!conn) {
    console.log('⚠️  sin DATABASE_URL: el trinquete se ABSTIENE (no aprueba)');
    process.exit(4);
  }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows } = await c.query<Fila>(`
    select w.id, w.slug,
           (select count(*)::int from workspace_members m where m.workspace_id = w.id) as miembros,
           (select count(*)::int from datasets d        where d.workspace_id = w.id) as datasets
      from workspaces w
     order by 3 asc, 4 desc`);
  await c.end();

  console.log(`\n🔒 trinquete · workspaces alcanzables\n`);
  console.log(`   workspaces: ${rows.length}`);

  // ⚠️ Un workspace vacío de datos y de gente es un borrador, no una pérdida. Lo que
  // duele es el que TIENE datos y no tiene a nadie que pueda entrar: sus tablas siguen
  // ahí y nadie puede ni mirarlas ni concederse permiso para hacerlo.
  const huerfanos = rows.filter((r) => r.miembros === 0 && r.datasets > 0);
  const vacios = rows.filter((r) => r.miembros === 0 && r.datasets === 0);

  for (const r of rows) {
    const marca = r.miembros === 0 ? (r.datasets > 0 ? '⛔' : '⚪') : '✅';
    console.log(`   ${marca} ${r.slug.padEnd(24)} miembros=${String(r.miembros).padStart(2)}  datasets=${r.datasets}`);
  }

  if (vacios.length) {
    console.log(`\n   ⚪ ${vacios.length} sin miembros y SIN datos — borradores, no se vigilan`);
  }

  if (huerfanos.length === 0) {
    console.log(`\n🔒 VERDE — todo workspace con datos tiene a alguien dentro\n`);
    return;
  }

  console.log(`\n   ⛔ ${huerfanos.length} workspace(s) CON DATOS y SIN NADIE que pueda entrar:`);
  for (const h of huerfanos) console.log(`      · ${h.slug} — ${h.datasets} datasets, 0 miembros`);
  console.log(`\n   Nadie puede abrirlo, ni concederse permiso para hacerlo. Restaurar la`);
  console.log(`   membresía es lo único que lo devuelve: scripts/governance/k5e-restaurar-membresias.ts`);
  console.log(`\n🔒 ROJO\n`);
  process.exit(1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
