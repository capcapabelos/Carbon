// scripts/governance/m0-censo-de-la-malla.ts
//
// ⭐⭐⭐ M·0 · LA MALLA DE GOBERNANZA, OBJETO A OBJETO — ¿qué existe de verdad?
//
// La pregunta del owner: *«quiero ver toda la malla —etiquetas, políticas, grants,
// conexiones, credenciales— como objetos de PRIMERA CLASE, por encima del catálogo,
// donde se definen los permisos»*. Y sharing.
//
// ⚠️ Esta sonda distingue TRES estados que se confunden todo el rato, y confundirlos
// es lo que hace que un plano parezca más hecho o menos hecho de lo que está:
//
//   ⛔ NO EXISTE   · no hay tabla. Hay que construir la primitiva
//   🟡 VACÍA       · la primitiva EXISTE y nadie la ha poblado ⇒ el coste es poblarla
//   🏁 POBLADA     · hay filas. Queda comprobar si algo las APLICA (otra pregunta)
//
// La diferencia entre ⛔ y 🟡 es la diferencia entre «construir» y «cablear», y en
// este repo ya ha pasado dos veces que se planificara construir lo que ya estaba.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/governance/m0-censo-de-la-malla.ts

import { workerDb } from '@/lib/db/worker-pool';

interface Pieza {
  plano: string;
  concepto: string;
  tabla: string | null;
  /** Qué la haría de primera clase, si no lo es. */
  nota?: string;
}

// Los cinco planos de autoridad de `index-gobernanza-mapa.md` §2, más lo que el
// estándar añadió el 08-13 (la fuente como securable) y lo que NADIE ha mirado
// todavía (sharing).
const MALLA: Pieza[] = [
  // ① IDENTIDAD — autoridad externa; el catálogo la referencia, no la administra
  { plano: '① identidad', concepto: 'membresía (la proyecta Clerk)', tabla: 'workspace_members' },
  { plano: '① identidad', concepto: 'sujetos de la retícula', tabla: 'principal_roles' },
  { plano: '① identidad', concepto: 'quién es de qué rol', tabla: 'principal_role_members' },

  // ② RETÍCULA — declarativa y aditiva, grano grueso
  { plano: '② retícula', concepto: 'roles de catálogo', tabla: 'catalog_roles' },
  { plano: '② retícula', concepto: 'binding rol↔rol', tabla: 'catalog_role_bindings' },
  { plano: '② retícula', concepto: '⭐ EL GRANT', tabla: 'privilege_grants' },

  // TAXONOMÍA — qué objetos existen (sobre los que todo lo demás se adjunta)
  { plano: '· taxonomía', concepto: 'catálogos', tabla: 'catalogs' },
  { plano: '· taxonomía', concepto: 'esquemas', tabla: 'schemas' },
  { plano: '· taxonomía', concepto: 'datasets', tabla: 'datasets' },
  { plano: '· taxonomía', concepto: 'warehouses por inquilino', tabla: 'tenant_warehouses' },

  // ③ POLÍTICA — restrictiva; se define aquí y se aplica en el motor
  { plano: '③ política', concepto: '⭐ la ENTIDAD política', tabla: 'policies' },
  { plano: '③ política', concepto: 'adjunto a un securable', tabla: 'policy_attachments' },
  { plano: '③ política', concepto: 'legacy · retención', tabla: 'retention_policies', nota: 'colapsa en policies' },
  { plano: '③ política', concepto: 'legacy · egress', tabla: 'egress_policies', nota: 'colapsa en policies' },
  { plano: '③ política', concepto: 'legacy · egress de credencial', tabla: 'credential_egress_policies', nota: 'colapsa en policies' },
  { plano: '③ política', concepto: 'legacy · acceso a fichero', tabla: 'file_access_grants', nota: 'colapsa en policies' },

  // ⭐ ETIQUETAS — el multiplicador. Sin ellas, N tablas = N políticas
  { plano: '⭐ etiquetas', concepto: 'taxonomía (qué etiquetas existen)', tabla: 'tags' },
  { plano: '⭐ etiquetas', concepto: 'aplicación (qué objeto lleva cuál)', tabla: 'tag_assignments' },
  { plano: '⭐ etiquetas', concepto: 'alternativas de nombre', tabla: 'labels' },
  { plano: '⭐ etiquetas', concepto: 'alternativas de nombre', tabla: 'classifications' },

  // ④ CONTRATO — nace en la ingesta, alimenta las etiquetas y define el tipo
  { plano: '④ contrato', concepto: 'contrato de activo (ODCS)', tabla: 'data_contracts' },
  { plano: '④ contrato', concepto: 'versiones de esquema (lo más cercano que hay)', tabla: 'dataset_schema_versions' },

  // ⭐ LA FUENTE COMO OBJETO — lo que el estándar exige (08-13)
  { plano: '⭐ conexión', concepto: 'la CONNECTION como securable', tabla: 'connections', nota: 'UC: securable con USE CONNECTION' },
  { plano: '⭐ conexión', concepto: 'el SECRET como objeto gobernado', tabla: 'secrets', nota: 'Snowflake: READ sobre el secret' },
  { plano: '⭐ conexión', concepto: 'lo que HAY hoy: una fila cifrada', tabla: 'user_credentials' },

  // ⭐ SHARING — lo que NO está en el mapa de gobernanza
  { plano: '⭐ sharing', concepto: 'share (Delta Sharing / Iceberg)', tabla: 'shares' },
  { plano: '⭐ sharing', concepto: 'destinatario del share', tabla: 'share_recipients' },
  { plano: '⭐ sharing', concepto: 'dataspace (Gaia-X / EDC)', tabla: 'dataspaces' },
  { plano: '⭐ sharing', concepto: 'contrato de dataspace', tabla: 'dataspace_contracts' },
  { plano: '⭐ sharing', concepto: 'activo publicado', tabla: 'dataspace_assets' },

  // ⑤ APLICACIÓN — el único plano que puede decir NO. Su rastro:
  { plano: '⑤ uso', concepto: '⭐ el asiento de cada decisión', tabla: 'access_events' },
  { plano: '⑤ uso', concepto: 'ledger de escritura', tabla: 'dataset_transactions' },

  // ⚠️ ONTOLOGÍA LEGACY — el segundo modelo de permisos que se rehace
  { plano: '⚠️ ontología', concepto: 'tipos', tabla: 'object_types' },
  { plano: '⚠️ ontología', concepto: '⛔ su PROPIO permiso', tabla: 'action_types', nota: 'can_execute_action_type ≠ privilege_grants' },
  { plano: '⚠️ ontología', concepto: 'la copia materializada', tabla: 'objects' },
];

async function main(): Promise<void> {
  // Qué tablas existen de verdad — `information_schema`, no la suposición del código.
  const { rows: existentes } = await workerDb.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  const hay = new Set(existentes.map((r) => r.table_name));

  // Y de paso: ¿hay alguna tabla de etiquetas/sharing/conexión que yo no haya
  // adivinado? Buscar por nombre es la mitad barata de no dar nada por supuesto.
  const sospechosas = [...hay].filter((t) =>
    /(^|_)(tag|label|classif|share|sharing|contract|connection|secret|policy|policies|grant)/i.test(t),
  ).sort();

  let planoActual = '';
  const faltan: Pieza[] = [];
  const vacias: Pieza[] = [];

  console.log('═'.repeat(78));
  console.log('  M·0 · LA MALLA DE GOBERNANZA — objeto a objeto');
  console.log('═'.repeat(78));

  for (const p of MALLA) {
    if (p.plano !== planoActual) {
      planoActual = p.plano;
      console.log(`\n${planoActual}`);
    }
    if (!p.tabla || !hay.has(p.tabla)) {
      faltan.push(p);
      console.log(`  ⛔ NO EXISTE  ${p.concepto.padEnd(42)} ${p.tabla ?? ''}${p.nota ? `   · ${p.nota}` : ''}`);
      continue;
    }
    const { rows } = await workerDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${p.tabla}`);
    const n = Number(rows[0]?.n ?? 0);
    if (n === 0) vacias.push(p);
    const marca = n === 0 ? '🟡 VACÍA  ' : '🏁 POBLADA';
    console.log(`  ${marca}    ${p.concepto.padEnd(42)} ${p.tabla} = ${n}${p.nota ? `   · ${p.nota}` : ''}`);
  }

  console.log(`\n${'─'.repeat(78)}`);
  console.log(`  ⛔ primitivas que NO EXISTEN (hay que CONSTRUIR) ....... ${faltan.length}`);
  console.log(`  🟡 primitivas VACÍAS (hay que POBLAR/CABLEAR) .......... ${vacias.length}`);
  console.log(`\n  ⇒ Y ésa es la distinción que decide el plan: lo 🟡 ya está diseñado,`);
  console.log(`    probado y sin consumidores. Construir lo que ya existe es el error`);
  console.log(`    que este censo evita.\n`);

  console.log('  🔎 tablas del esquema que suenan a gobernanza (por si adiviné mal):');
  console.log(`     ${sospechosas.join(' · ')}\n`);

  // ⭐ Y las que NO estaban en mi lista se abren, porque una pieza que existe y no
  // se mira es exactamente cómo se acaba construyendo lo que ya está.
  const noPrevistas = sospechosas.filter((t) => !MALLA.some((p) => p.tabla === t));
  if (noPrevistas.length) {
    console.log('  🔬 LAS QUE NO PREVÍ — su forma decide si son la pieza o un homónimo:');
    for (const t of noPrevistas) {
      const { rows: cols } = await workerDb.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,
        [t],
      );
      const { rows: c } = await workerDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${t}`);
      console.log(`     ${t} (${c[0]?.n}) · ${cols.map((x) => x.column_name).join(', ')}`);
    }
    console.log('');
  }

  // ⭐ La pregunta que ninguna tabla contesta: ¿ALGUIEN LEE las políticas?
  const { rows: consumidores } = await workerDb.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM public.policy_attachments`,
  ).catch(() => ({ rows: [{ n: 'n/a' }] }) as never);
  console.log(`  ⚠️ policy_attachments = ${consumidores[0]?.n} · el aplicador de celda NO existe:`);
  console.log(`     una política sin punto de aplicación es decoración (mapa §2).\n`);

  await workerDb.shutdown();
}

main().then(
  () => process.exit(0),
  (e) => { console.error(e); process.exit(1); },
);
