// lib/lakehouse/warehouse-token.ts
//
// ⭐⭐ I·1 · QUÉ `warehouse` MANDA LA INGESTA — y por qué depende de con quién
// habla el escritor.
//
// ══════════════════════════════════════════════════════════════════════════════
// DOS ESPACIOS DE NOMBRES CON EL MISMO NOMBRE
//
// El campo se llama `warehouse` en los dos sitios y significa cosas distintas:
//
//   · **Lakekeeper** quiere el ESPACIO DE ALMACENAMIENTO (`carbon-{env}-w-{hex}`),
//     y `null` significa «el compartido». Hoy `null` es la respuesta para el
//     inquilino que tiene el 100 % del dato: es el que sigue sin mudar.
//
//   · **La cara** (`/api/iceberg`) quiere el INQUILINO (`w_{hex}`). Lo tiene
//     SIEMPRE —tenga el cliente espacio propio o no—, y es ella quien resuelve
//     el destino (`tenantUpstreamPrefix`, con el compartido como respaldo). Está
//     dicho en `lib/governance/catalog-tenant.ts` §20-21.
//
// ── ⛔ POR QUÉ NO DA IGUAL EQUIVOCARSE — medido en I·0 (2026-08-13) ──────────
//
// `scripts/warehouse/i0-ingesta-por-la-cara.ts`, contra la cara en producción:
//
//     loadTable   (ámbito TABLA)      · sin prefijo → 200
//     listTables  (ámbito NAMESPACE)  · sin prefijo → 403 «no se pudo determinar
//                                                          el inquilino»
//
// Las de ámbito TABLA se salvan porque la cara saca el inquilino del propio
// `ds_<hex>` resolviéndolo en Index. Las de ámbito NAMESPACE no tienen tabla que
// resolver — **y `createTable` es de ese ámbito**.
//
// ⇒ Mandar el token equivocado NO tira la ingesta: la deja **medio viva**. Todo
// lo que ya existe sigue commiteando, y sólo revienta la tabla que NACE. Es el
// peor reparto posible, porque el síntoma aparece el día que alguien conecta una
// fuente nueva, lejos del cambio que lo causó.
//
// ── ⭐ Y POR ESO NO HAY INTERRUPTOR: SE DERIVA ───────────────────────────────
//
// La tentación era `INGESTA_POR_LA_CARA=true` y listo. Pero entonces el MISMO
// hecho —a qué catálogo apunta el escritor— viviría en dos sitios: aquí y en el
// `LAKEHOUSE_REST_URI` del servicio. Dos copias de un hecho divergen, y el día
// que diverjan gana la equivocada (§2 de `plano-gobernado-approach.md`: derivar,
// no declarar).
//
// El escritor ya PUBLICA a quién apunta (`GET /lakehouse/config` → `rest_uri_host`,
// writer.py:1206), así que se le pregunta. Un solo hecho, en su dueño.
//
// ⚠️ **Y ante la duda se queda como está hoy.** Si no se puede averiguar el
// destino, se manda el token de Lakekeeper — que es lo desplegado. Un respaldo
// que adivinara «la cara» convertiría un fallo de red en tablas que no nacen.
// ══════════════════════════════════════════════════════════════════════════════

import { warehouseWriterConfig } from './runner-fetch';
import { tenantWarehouseNameForDataset } from '@/lib/storage/tenant-warehouse';
import { tenantPrefix } from '@/lib/governance/catalog-tenant';
import supabaseAdmin from '@/lib/db/client';

/** El destino del escritor, cacheado: es un hecho de despliegue, no de petición. */
let destinoCache: { esLaCara: boolean; host: string | null; expiresAt: number } | null = null;

/** 5 min — la misma vida que el resto de cachés de inquilino. Cambiar el destino
 *  del escritor es un redespliegue, así que la ventana es holgada de sobra. */
const TTL_MS = 5 * 60_000;

/**
 * Un inquilino de mentira con la forma exacta que la cara sabe leer. Se le manda a
 * `/v1/config` y **sólo nuestra cara lo devuelve como `prefix`** — es su firma.
 * No existe ni puede existir: 32 ceros no son un workspace.
 */
const INQUILINO_SONDA = 'w_00000000000000000000000000000000';

/**
 * ¿El escritor apunta a NUESTRA cara, o a Lakekeeper directo?
 *
 * ── ⚠️ POR QUÉ NO SE COMPARA CONTRA `NEXT_PUBLIC_APP_URL` ────────────────────
 *
 * Era la primera versión, y **estaba rota donde importa**: medido el 2026-08-13,
 * el servicio `Carbon Jobs` de Railway —donde corre la ingesta— no tiene ni
 * `NEXT_PUBLIC_APP_URL` ni `VERCEL_URL`. La comparación habría dado siempre «no
 * es la cara», así que apuntar el escritor no habría cambiado nada y la tabla
 * nueva habría muerto con 403 sin que nada explicara por qué.
 *
 * ⇒ La lección, que ya está en el repo con otro nombre: **un hecho derivado de un
 * env sólo vale donde ese env existe.** Un derivador que asume el entorno del web
 * server no es un derivador, es una declaración con más pasos.
 *
 * ── LO QUE SE HACE EN SU LUGAR: SE LE PREGUNTA AL PROPIO DESTINO ─────────────
 *
 *   1. el escritor dice a qué HOST apunta (`GET /lakehouse/config` →
 *      `rest_uri_host`; sólo el host, porque el reporte es no-secreto por diseño);
 *   2. se le pide a ese host el `/v1/config` de la cara **con un inquilino de
 *      sonda**. La cara devuelve el prefijo que le pidas (`catalog-tenant.ts`);
 *      Lakekeeper, que no tiene esa ruta, contesta 404.
 *
 * Es exacto, no necesita ningún env, y funciona igual desde el worker, desde una
 * ruta de Next y desde un script. `/v1/config` se contesta SIN token —lo manda la
 * spec— así que la sonda no necesita credencial.
 *
 * ⚠️ **Límite conocido, dicho:** si alguien apuntara el escritor a otra ruta del
 * MISMO host que sirve la cara, esto diría «la cara» sin serlo. No se defiende
 * porque no se puede desde aquí (el reporte no da la ruta) y porque ese despliegue
 * no existe; se dice para que no se lea como una garantía que no es.
 */
export async function escritorApuntaALaCara(): Promise<boolean> {
  const ahora = Date.now();
  if (destinoCache && destinoCache.expiresAt > ahora) return destinoCache.esLaCara;

  let host: string | null = null;
  let esLaCara = false;
  try {
    const { url, token } = warehouseWriterConfig();
    const r = await fetch(`${url}/lakehouse/config`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (r.ok) {
      const cfg = (await r.json()) as { rest_uri_host?: string | null };
      host = cfg.rest_uri_host ?? null;
    }

    if (host) {
      const sonda = await fetch(
        `https://${host}/api/iceberg/v1/config?warehouse=${INQUILINO_SONDA}`,
        { signal: AbortSignal.timeout(5_000) },
      );
      if (sonda.ok) {
        const cfg = (await sonda.json()) as { overrides?: { prefix?: string } };
        esLaCara = cfg.overrides?.prefix === INQUILINO_SONDA;
      }
    }
  } catch {
    // Ver la cabecera: no saberlo NO se resuelve adivinando. Se cae al
    // comportamiento desplegado, que es Lakekeeper.
  }

  destinoCache = { esLaCara, host, expiresAt: ahora + TTL_MS };
  return esLaCara;
}

/** Vacía la caché del destino. Sólo para tests y para el gate de I·1. */
export function olvidarDestinoDelEscritor(): void {
  destinoCache = null;
}

/**
 * El `warehouse` que debe viajar en el meta de `/lakehouse/ingest` para ESTE
 * dataset, resuelto según con quién hable el escritor.
 *
 * `null` = no se manda el campo (que es lo que significa hoy «el compartido»).
 */
export async function warehouseTokenForDataset(datasetId: string): Promise<string | null> {
  if (!(await escritorApuntaALaCara())) {
    // El camino de siempre, intacto: el nombre del warehouse de Lakekeeper.
    return tenantWarehouseNameForDataset(datasetId);
  }

  // Por la cara, el token es el INQUILINO — y existe aunque el cliente no tenga
  // espacio propio, que es justo el caso de todo el dato de hoy.
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('workspace_id')
    .eq('id', datasetId)
    .maybeSingle();
  // ⚠️ Aquí NO se traga el error. Devolver `null` mandaría la petición sin
  // inquilino, y la cara contestaría 403 al CREAR — el fallo medio-vivo de la
  // cabecera. Mejor romper en voz alta y en el sitio.
  if (error) {
    throw new Error(`[warehouse-token] no se pudo resolver el inquilino de ${datasetId}: ${error.message}`);
  }
  const ws = data?.workspace_id as string | undefined;
  if (!ws) {
    throw new Error(
      `[warehouse-token] el dataset ${datasetId} no tiene workspace: por la cara, ` +
        `una escritura sin inquilino no se puede autorizar (403 en createTable).`,
    );
  }
  const prefijo = tenantPrefix(ws);
  if (!prefijo) {
    throw new Error(
      `[warehouse-token] el workspace ${ws} no tiene la forma de un uuid, así que no ` +
        `hay prefijo de inquilino que mandar a la cara.`,
    );
  }
  return prefijo;
}
