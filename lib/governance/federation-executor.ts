// ═══════════════════════════════════════════════════════════════════
// lib/governance/federation-executor.ts
//
// ⭐⭐⭐ F·1 · CONSULTAR SIN COPIAR — `SELECT … FROM <conexión>.<esquema>.<tabla>`
//
//   SELECT * FROM pg_ventas.public.ventas WHERE anio > 2025 LIMIT 100
//   SELECT v.cliente, c.segmento
//     FROM pg_ventas.public.ventas v
//     JOIN main.default.clientes c ON c.id = v.cliente_id
//
// **Cero copia**: los bytes no se mueven. La puerta autoriza, monta una relación del
// origen dentro de la sesión del motor y reescribe la consulta para que lea de ahí.
//
// ── ⭐⭐⭐ POR QUÉ ESTO ES FEDERACIÓN GOBERNADA Y UN `FOREIGN CATALOG` NO ─
//
// Un catálogo federado de verdad es un catálogo que **el motor ve directamente**, y eso
// lo deja fuera de la cara — que es el punto de aplicación. La federación dejaría de
// estar gobernada; no se debilitaría, desaparecería.
//
// Una vista TEMPORAL no es un catálogo: la crea la puerta **después** de autorizar,
// vive en la sesión y muere con ella. **No queda nada persistente que alguien pueda
// usar para esquivarnos**, y aun así el motor lee del origen sin intermediarios.
//
// ── ⚠️⚠️ LA AMBIGÜEDAD, otra vez, y otra vez de EXISTENCIA ──────────
//
// `SELECT * FROM main.default.ventas` es una consulta legítima del warehouse y tiene
// **exactamente la misma forma**. Interceptar por sintaxis se la quitaría. ⇒ se mira si
// el primer segmento es una conexión DECLARADA; si no lo es, esto no es nuestro y el
// flujo sigue. Es la tercera vez que aparece esta regla (C·4, C·5, F·1) y ya no es una
// casualidad: **en una puerta que habla el mismo dialecto que el motor, la
// desambiguación nunca puede ser sintáctica.**
//
// ── ⛔⛔ Y EL TEXTO NO SE SUSTITUYE POR BÚSQUEDA ────────────────────
//
// M2c ya pagó eso: sustituir un nombre reescribía **también dentro de los literales**
// —`SELECT 'ventas' FROM ventas` devolvía la coordenada física en el literal; no
// fallaba, MENTÍA—. Aquí las referencias se localizan sobre el texto ENMASCARADO
// (`refsCualificadas`, que neutraliza literales conservando posiciones) y se reemplazan
// **por rango**. Un literal no puede ser alcanzado ni por accidente.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { runQuery } from '@/lib/compute/junction';
import { refsCualificadas, reemplazarRangos } from '@/lib/warehouse/query/sql-parse';
import { vendConnectionCredential } from './connection-credential';
import {
  fontaneria, sentenciaDeVista, nombreDeVista, q,
  type ContextoDeMotor,
} from './jdbc-vista';
import type { PrincipalRef } from './privilege';
import type { QueryResult } from '@/lib/compute/contract';

/** `null` = ni tiene la forma · `noEsFederado` = la tiene, pero no hay tal conexión. */
export type ResultadoFederado =
  | { noEsFederado: true }
  | { ok: true; resultado: QueryResult; origenes: string[] }
  | { ok: false; error: string };

/** Sólo se federan LECTURAS. Escribir en el origen es otra decisión, y no está tomada. */
const ES_LECTURA = /^\s*(WITH|SELECT)\b/i;

export async function ejecutarFederado(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string; token: string; faceUrl: string },
): Promise<ResultadoFederado | null> {
  if (!ES_LECTURA.test(sql)) return null;

  // ① Las referencias de TRES segmentos. Con menos no puede nombrar una conexión, así
  //    que ni se consulta la base — el mismo filtro barato que C·5.
  const refs = refsCualificadas(sql).filter((r) => r.segmentos.length === 3);
  if (!refs.length) return null;

  // ② ¿Alguno de los primeros segmentos es una conexión DECLARADA?
  const candidatos = [...new Set(refs.map((r) => r.segmentos[0]!))];
  const { data: conexiones } = await supabaseAdmin
    .from('connections').select('name')
    .eq('workspace_id', ctx.workspaceId).is('deleted_at', null).in('name', candidatos);
  const nombres = new Set((conexiones ?? []).map((c) => String((c as { name: string }).name)));
  if (!nombres.size) return { noEsFederado: true };

  const federadas = refs.filter((r) => nombres.has(r.segmentos[0]!));
  const motor: ContextoDeMotor = {
    workspaceId: ctx.workspaceId, userId: ctx.principal.id,
    faceUrl: ctx.faceUrl, token: ctx.token,
  };

  // ③ Una vista por REFERENCIA, no por conexión: la misma tabla puede aparecer dos
  //    veces con alias distintos, y dos referencias distintas del mismo origen son dos
  //    relaciones. Compartir una vista entre ellas ataría sus planes sin motivo.
  const cambios: Array<{ inicio: number; fin: number; texto: string }> = [];
  const vistas: string[] = [];
  const origenes: string[] = [];

  for (const r of federadas) {
    const [conexion, esquema, tabla] = r.segmentos as [string, string, string];

    // ⭐ La autorización va ANTES de tocar el motor, y el motivo lo da el plano de
    // permisos: «falta CONNECTION_USE», no «authentication failed» del driver.
    const cred = await vendConnectionCredential(conexion, {
      principal: ctx.principal, workspaceId: ctx.workspaceId, surface: 'sql-editor.federado',
    });
    if (!cred.ok) return { ok: false, error: cred.motivo };

    const vista = nombreDeVista();
    try {
      await fontaneria(sentenciaDeVista({
        nombre: vista,
        conexion,
        // ⚠️ Se nombra la tabla del ORIGEN tal cual. Los predicados y la proyección los
        // empuja Spark al JDBC: meterlos aquí a mano sería reimplementar el pushdown
        // que el motor ya hace, y hacerlo peor.
        dbtable: `${esquema}.${tabla}`,
        destino: cred.destino,
      }, motor), motor);
    } catch (e) {
      return {
        ok: false,
        error: `no se pudo abrir «${esquema}.${tabla}» en «${conexion}»: ` +
          `${(e as Error).message.slice(0, 240)}`,
      };
    }

    cambios.push({ inicio: r.inicio, fin: r.fin, texto: q(vista) });
    vistas.push(vista);
    origenes.push(`${conexion}.${esquema}.${tabla}`);
  }

  // ④ La consulta reescrita entra por `runQuery` COMO CUALQUIER OTRA.
  //
  // ⭐ Eso es lo que hace que esto sea federación gobernada y no un atajo: las tablas
  // del Warehouse que aparezcan en la misma consulta siguen resolviéndose y
  // autorizándose igual, el plan se construye igual, y el ledger la registra igual. Lo
  // único que la puerta sabe de más es que ciertos nombres ya son relaciones del motor.
  const reescrito = reemplazarRangos(sql, cambios);
  try {
    const resultado = await runQuery(
      reescrito,
      { userId: ctx.principal.id, workspaceId: ctx.workspaceId },
      { workspaceId: ctx.workspaceId, fuentesDeMotor: vistas },
    );
    return { ok: true, resultado, origenes };
  } catch (e) {
    return { ok: false, error: (e as Error).message.slice(0, 400) };
  }
}
