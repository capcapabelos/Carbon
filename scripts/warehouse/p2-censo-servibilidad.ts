#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ P·2 · CENSO — ¿qué tablas con política se pueden SERVIR, y cuáles están en el limbo?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/p2-censo-servibilidad.ts
//
// Hasta hoy la única forma de saber si una tabla con política de fila se puede leer era
// **intentar leerla**: si el filtro dejaba residuo, la cara denegaba y ahí te enterabas.
// Eso convierte un requisito de diseño en una sorpresa de producción, y hace imposible
// contestar la pregunta que importa antes de prometer nada: *¿cuántas tablas están así?*
//
// Este censo la contesta sin leer un solo dato: cruza **la política efectiva** de cada
// dataset (por su cadena de securables, con el código real) contra la **partition-spec
// vigente** que devuelve el catálogo.
//
// ── ⚠️ LA TRAMPA DEL CENSO, QUE YA COSTÓ UNA VEZ ────────────────────────────
// Los namespaces **no se descubren**: Gravitino no enumera hijos, así que un censo que
// intente recorrer el catálogo da 0 sin un solo error. Se le preguntan a **Index**, que es
// quien lo sabe. Por eso esto parte de `datasets` y va tabla por tabla.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { politicasEfectivasDe } from '@/lib/governance/scan-policy-queries';
import { effectivePoliciesOfType } from '@/lib/governance/policy';
import { diagnosticarServibilidad, columnasDeExpresion } from '@/lib/governance/partition-fit';
import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NIVEL = '\x1F';
const LOTE = 6;

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

interface Fila { id: string; name: string; ns: string }

interface Veredicto {
  tabla: string;
  columnas: string[];
  particion: string;
  estado: 'servible' | 'limbo' | 'deniega-igual' | 'ilegible';
  detalle: string;
}

/** La spec y el esquema VIGENTES — no una cualquiera de la lista. */
function vigentes(metadata: Record<string, unknown> | undefined): {
  campos: Array<{ transform?: unknown; 'source-id'?: unknown }>;
  esquema: { fields?: Array<{ id?: unknown; name?: unknown }> };
  etiqueta: string;
} {
  const specs = (metadata?.['partition-specs'] ?? []) as Array<{ 'spec-id'?: number; fields?: any[] }>;
  const idSpec = metadata?.['default-spec-id'];
  // ⚠️ Coger «la primera» daría por buena una spec RETIRADA: Iceberg conserva las
  // antiguas en la lista, y una tabla puede haber estado particionada y ya no estarlo.
  const spec = specs.find((s) => s['spec-id'] === idSpec) ?? specs[0];
  const campos = (spec?.fields ?? []) as Array<{ transform?: unknown; 'source-id'?: unknown }>;

  const esquemas = (metadata?.schemas ?? []) as Array<{ 'schema-id'?: number; fields?: any[] }>;
  const idEsq = metadata?.['current-schema-id'];
  const esquema = esquemas.find((s) => s['schema-id'] === idEsq) ?? esquemas[0] ?? { fields: [] };

  const etiqueta = campos.length === 0
    ? '(sin partición)'
    : campos.map((c) => String(c.transform)).join(', ');
  return { campos, esquema, etiqueta };
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const base = upstreamBase();

  const { rows } = await c.query(
    `select id, name, iceberg_namespace as ns from datasets
     where workspace_id = $1 and iceberg_namespace is not null order by name`, [WS]);
  const datasets = rows as Fila[];

  console.log(`\n⭐⭐ P·2 · censo de servibilidad · ${datasets.length} tabla(s) en Index\n`);

  const veredictos: Veredicto[] = [];
  let sinPolitica = 0;

  for (let i = 0; i < datasets.length; i += LOTE) {
    await Promise.all(datasets.slice(i, i + LOTE).map(async (d) => {
      // ── ① ¿tiene política de fila EFECTIVA? (por la cadena, con el código real) ──
      let filtros;
      try {
        filtros = effectivePoliciesOfType(await politicasEfectivasDe(d.id), 'row_filter');
      } catch (e) {
        veredictos.push({ tabla: d.name, columnas: [], particion: '?', estado: 'ilegible',
          detalle: `no se pudo resolver la política: ${(e as Error).message.slice(0, 60)}` });
        return;
      }
      if (filtros.length === 0) { sinPolitica++; return; }

      // ── ② las columnas que la política restringe ────────────────────────────
      //
      // ⚠️ Una política sin `expression` DENIEGA por otro motivo (S·3), y ninguna
      // partición lo arregla: se dice aparte para no mandar a nadie a particionar en vano.
      const exprs = filtros.map((f) => (f.policy.content as { expression?: unknown } | null)?.expression);
      if (exprs.some((e) => !e || typeof e !== 'object')) {
        veredictos.push({ tabla: d.name, columnas: [], particion: '—', estado: 'deniega-igual',
          detalle: 'hay una política sin `expression`: deniega por S·3, particionar no lo arregla' });
        return;
      }

      // ── ③ la partición vigente, según el catálogo ───────────────────────────
      const fisico = `ds_${d.id.replace(/-/g, '').toLowerCase()}`;
      const ns = encodeURIComponent(d.ns.split('.').join(NIVEL));
      const r = await fetch(`${base}/v1/${cat}/namespaces/${ns}/tables/${fisico}`,
        { headers: { authorization: `Bearer ${tok}` } });
      if (!r.ok) {
        veredictos.push({ tabla: d.name, columnas: exprs.flatMap(columnasDeExpresion), particion: '?',
          estado: 'ilegible', detalle: `el catálogo devolvió ${r.status}` });
        return;
      }
      const { campos, esquema, etiqueta } = vigentes(((await r.json()) as any).metadata);

      // ── ④ el diagnóstico, con la MISMA función que redacta el 403 ───────────
      const filtro = exprs.length === 1 ? exprs[0]
        : exprs.reduce((izq, der) => ({ type: 'and', left: izq, right: der }));
      const d2 = diagnosticarServibilidad(filtro, campos, esquema);
      veredictos.push({
        tabla: d.name,
        columnas: columnasDeExpresion(filtro),
        particion: etiqueta,
        estado: d2.servible ? 'servible' : 'limbo',
        detalle: d2.servible ? 'el plan se sirve filtrado' : `faltan: ${d2.faltan.join(', ')}`,
      });
    }));
  }
  await c.end();

  veredictos.sort((a, b) => a.estado.localeCompare(b.estado) || a.tabla.localeCompare(b.tabla));
  const icono = { servible: '✅', limbo: '⛔', 'deniega-igual': '⚠️', ilegible: '🟡' } as const;

  if (veredictos.length === 0) {
    console.log('   (ninguna tabla tiene política de fila efectiva)');
  } else {
    for (const v of veredictos) {
      console.log(`   ${icono[v.estado]} ${v.tabla}`);
      console.log(`        política sobre: ${v.columnas.join(', ') || '—'} · partición: ${v.particion}`);
      console.log(`        ${v.detalle}`);
    }
  }

  const n = (e: Veredicto['estado']) => veredictos.filter((v) => v.estado === e).length;
  console.log(`\n── RESUMEN`);
  console.log(`   sin política de fila:  ${sinPolitica}`);
  console.log(`   ✅ servibles:          ${n('servible')}`);
  console.log(`   ⛔ en el LIMBO:        ${n('limbo')}   (tienen política y NO se pueden leer)`);
  console.log(`   ⚠️ deniegan por S·3:   ${n('deniega-igual')}`);
  console.log(`   🟡 no se pudo mirar:   ${n('ilegible')}`);
  console.log(
    n('limbo') > 0
      ? `\n⛔ Hay ${n('limbo')} tabla(s) con política que hoy NO se sirven. Cada una necesita\n`
        + '   `PARTITIONED BY (columna)` de identidad, o leerse por un camino que aplique la\n'
        + '   política en el motor.\n'
      : '\n⭐ Ninguna tabla con política está en el limbo.\n',
  );
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
