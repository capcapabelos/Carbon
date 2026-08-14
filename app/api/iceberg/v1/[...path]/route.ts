// ═══════════════════════════════════════════════════════════════════
// app/api/iceberg/v1/[...path]/route.ts
//
// C5 · N·3a — LA CARA ICEBERG REST DE INDEX CATALOG.
//
// Un solo fichero para toda la superficie, y es a propósito: la puerta debe ser
// **una**. Un endpoint por operación garantiza que el que se añada mañana nazca
// sin autorizar; con un despachador, lo que no se sabe traducir se rechaza.
//
//   ① autenticar (token de Keycloak — los MISMOS que acepta Lakekeeper)
//   ② traducir la ruta a una operación gobernada
//   ③ AUTORIZAR con la cadena de C3 (y registrar el intento con C2)
//   ④ DELEGAR en Lakekeeper con la credencial del servicio
//
// ⚠️ **INERTE por defecto.** Sin `ENABLE_INDEX_REST_CATALOG` esto devuelve 404:
// la cara no existe. Encenderla no basta para gobernar — mientras los motores
// puedan seguir apuntando a Lakekeeper directamente, esto es una puerta con la
// pared al lado. Cerrar la red es infraestructura, y es la parte que se olvida.
//
// ⚠️ **El commit NO se ejecuta aquí.** `updateTable` se autoriza y se reenvía
// íntegro: el CAS sigue siendo de Lakekeeper (invariante nº4 — Index nunca
// serializa escrituras).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { authorizeCatalogRequest, resolveDatasetTarget, CATALOG_OPS } from '@/lib/governance/catalog-authz';
import { principalFromRequest, workspaceFromNamespace } from '@/lib/governance/catalog-principal';
import { endpointsPara, icebergError, requestsDelegation, routeCatalogRequest, scanPlanningEnabled, splitTenantPrefix } from '@/lib/governance/catalog-route';
import { flushAccessEvents, recordAccessEvent } from '@/lib/governance/access-event';
import { resolveDatasetSecurableChain } from '@/lib/governance/policy-queries';
import { upstreamBase, upstreamPrefix, upstreamToken, upstreamUrl } from '@/lib/governance/catalog-upstream';
import { parseLossless } from '@/lib/governance/lossless-json';
import { completarPlan, tieneResidualPendiente } from '@/lib/governance/scan-plan';
import { columnasDeExpresion, consejoDeParticion } from '@/lib/governance/partition-fit';
import { conRobustez } from '@/lib/governance/table-robustness';
import { decidirVending, gobernarPlan } from '@/lib/governance/scan-policy';
import { politicasEfectivasDe, rolesDelPrincipal } from '@/lib/governance/scan-policy-queries';
import { tenantUpstreamPrefix } from '@/lib/storage/tenant-warehouse';
import {
  filterNamespacesResponse,
  governedNamespaces,
  tenantPrefix,
  workspaceFromPrefix,
} from '@/lib/governance/catalog-tenant';
import {
  tableLocationFromMetadata,
  withVendedCredential,
} from '@/lib/governance/storage-vending';
import { esNombreFisico, logicalFromPhysical, physicalFromLogical, normalizeNamespace, namespaceToSegment } from '@/lib/governance/catalog-names';
import { añadeSnapshot, firmarCommit } from '@/lib/governance/commit-signature';
import { operacionEnVuelo } from '@/lib/governance/write-claim';
import {
  materializeTable,
  compensateMaterialise,
  compensateIfPhantom,
  reconcileDropInIndex,
  MaterializeError,
} from '@/lib/governance/table-materialise';
import { vendCredential } from '@/lib/governance/credential-vending';

export const dynamic = 'force-dynamic';

const habilitado = () => process.env.ENABLE_INDEX_REST_CATALOG === 'true';

/**
 * El `/v1/config` que ve un motor al conectar: dónde pedir el token y **en
 * nombre de qué inquilino va a hablar**. Se contesta sin autorizar — es el
 * saludo, no un dato: lo único que devuelve es lo que el propio motor preguntó.
 *
 * ⭐ El `prefix` es la pieza que hace gobernable todo lo demás. El motor
 * configura `warehouse=w_<workspace>`, la cara se lo devuelve como prefijo, y a
 * partir de ahí **todas** sus rutas dicen de quién hablan — incluida
 * `listNamespaces`, que no tiene ningún otro sitio donde llevarlo.
 */
function config(req: NextRequest) {
  const pedido = (req.nextUrl.searchParams.get('warehouse') ?? '').trim();
  const ws = workspaceFromPrefix(pedido);
  const overrides: Record<string, string> = {
    // El motor sigue pidiendo el token a KEYCLOAK: no emitimos identidad.
    'oauth2-server-uri': process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '',
    scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
  };
  if (ws) {
    overrides.prefix = tenantPrefix(ws)!;
    overrides.warehouse = overrides.prefix;

    // ⭐⭐⭐ S·2 · **ANUNCIAR EL ENDPOINT NO BASTA — hay que DECIRLE al cliente que delegue.**
    //
    // Medido: con los 13 endpoints publicados y el del plan entre ellos, Spark **siguió
    // planificando en cliente** (el catálogo no registró ni un `Plan table scan`, ni
    // siquiera con sesión recién creada tras reiniciar el bridge).
    //
    // La propiedad que lo activa es `scan-planning-mode`, y **no está en el
    // `rest-catalog-open-api.yaml`** —por eso no aparecía consultando la spec—: vive en el
    // CLIENTE. Se encontró abriendo su jar, junto a `rest-scan-planning.poll-timeout-ms`
    // y `rest-scan-plan-id` (`RESTCatalogProperties`), con dos valores: `client` y `server`.
    //
    // ⚠️ Va en `overrides` y no en `defaults` a propósito: `defaults` lo puede pisar la
    // configuración del motor, y aquí quien decide si se delega es **la puerta**, no quien
    // la llama. Es la misma razón por la que `prefix` va aquí.
    if (scanPlanningEnabled(ws)) overrides['scan-planning-mode'] = 'server';
  }
  return NextResponse.json({
    defaults: {},
    overrides,
    // ⭐⭐ S·2 · Se declara lo que la cara SIRVE de verdad — antes iba `[]`, que dejaba al
    // motor sin forma de saber que puede delegar la planificación. La lista vive junto al
    // enrutador y un test ata que cada entrada se enrute. Ver `ENDPOINTS_SERVIDOS`.
    endpoints: endpointsPara(ws),
    // Sin inquilino no se falla aquí —la spec no lo contempla— pero se dice, y
    // el 403 de la primera operación repetirá exactamente lo mismo.
    ...(ws ? {} : { 'index-catalog': 'declara el inquilino con `warehouse=w_<workspace sin guiones>`' }),
  });
}


// ── ⭐ N·3·b · LOS DOS AYUDANTES DE LA TRADUCCIÓN DE NAMESPACE ───────────────
//
// La cara ya traducía el NOMBRE de tabla; esto es lo mismo para el otro segmento.


/**
 * Asegura que el namespace existe en el catálogo destino, **con sus padres**.
 *
 * ⭐ No es defensivo: es lo que hace que N·3·b resuelva el caso del owner. El motor
 * pide `test.test1`, Index decide que los bytes van al opaco del inquilino, y ese
 * namespace puede no existir todavía — la primera tabla de un workspace lo estrena.
 *
 * Se crean también los niveles PADRE, igual que `_ensure_namespace` del writer
 * (`writer.py:908`): Iceberg no los crea implícitamente, y sin ellos el hijo falla.
 *
 * ⚠️ Un 409 es ÉXITO —ya existía—, y cualquier otro fallo **se ignora a propósito**:
 * si el namespace de verdad no se puede crear, el `createTable` que viene detrás
 * fallará con el error del estándar, que es más preciso que uno inventado aquí.
 */
async function asegurarNamespace(
  base: string,
  prefijo: string,
  ns: string,
  headers: Record<string, string>,
): Promise<void> {
  const partes = ns.split('.').filter(Boolean);
  for (let i = 1; i <= partes.length; i++) {
    try {
      await fetch(upstreamUrl(base, prefijo, ['namespaces'], ''), {
        method: 'POST',
        headers: { 'content-type': headers['content-type']!, authorization: headers.authorization! },
        body: JSON.stringify({ namespace: partes.slice(0, i), properties: {} }),
      });
    } catch {
      // ver el docblock: el error preciso lo dará el createTable.
    }
  }
}

async function handle(req: NextRequest, path: string[]): Promise<NextResponse> {
  if (!habilitado()) {
    return NextResponse.json(icebergError(404, 'NotFound', 'catálogo no habilitado'), { status: 404 });
  }
  if (path.length === 1 && path[0] === 'config') return config(req);

  // ① quién pregunta
  const auth = await principalFromRequest(req.headers.get('authorization'));
  if (!auth) {
    return NextResponse.json(icebergError(401, 'NotAuthorizedException', 'token ausente o inválido'), { status: 401 });
  }

  // ② qué pide — y en nombre de quién. El prefijo se separa ANTES de traducir:
  // el resto de la ruta es la spec tal cual.
  const { prefix, rest } = splitTenantPrefix(path);
  const routed = routeCatalogRequest(req.method, rest);
  if (!routed) {
    return NextResponse.json(
      icebergError(404, 'NotFound', `operación no gobernada: ${req.method} /v1/${path.join('/')}`),
      { status: 404 },
    );
  }

  // El inquilino, por orden de fiabilidad: el prefijo que el motor DECLARA, el
  // namespace opaco (N·1) si lo hubiera, o el propio dataset. Sin inquilino no
  // se autoriza nada.
  const declarado = workspaceFromPrefix(prefix);
  let workspaceId = declarado ?? (routed.namespace ? workspaceFromNamespace(routed.namespace) : null);

  // ⭐⭐ LA RESOLUCIÓN DE NOMBRES — `diets` → `ds_6bfc4167…`, AQUÍ Y NO ARRIBA.
  //
  // Es el patrón de Unity Catalog y de Polaris: el cliente pide la tabla POR
  // NOMBRE y el catálogo resuelve la identidad física. Hasta hoy la hacía
  // duck-server con su propio AST (M2c), y por eso Spark —que no tiene ese
  // resolutor— respondía `TABLE_OR_VIEW_NOT_FOUND` a `SELECT * FROM diets`.
  // Traducir aquí lo arregla para TODOS los motores a la vez.
  //
  // Tres cosas que esto NO cambia, y son deliberadas:
  //   · `ds_<hex>` sigue pasando intacto — `warehouse-writer` lo usa;
  //   · un nombre que no resuelve **se reenvía tal cual** y muere en el catálogo
  //     destino con su `NoSuchTableException`. Convertirlo en 403 aquí diría «no
  //     puedes» cuando lo cierto es «no está»;
  //   · **no autoriza nada**: la decisión sigue siendo de `catalog-authz`, abajo y
  //     sobre el nombre YA físico. Un permiso decidido en dos sitios acaba
  //     divergiendo, y gana el equivocado.
  //
  // ⚠️ LÍMITE CONOCIDO: sólo se traduce el segmento de TABLA. Las tablas de
  // metadata (`…/namespaces/main␟test␟ds_bc8c/tables/snapshots`) llevan la tabla
  // base DENTRO del namespace, y ahí no se traduce: hoy quien las usa es el
  // mantenimiento Iceberg, que ya trabaja con nombres físicos. Se dice en vez de
  // dejarlo a medias.
  let restFisico = rest;
  if (routed.table && routed.namespace && workspaceId && !esNombreFisico(routed.table)) {
    let fisico: string | null = null;
    try {
      fisico = await physicalFromLogical(workspaceId, routed.namespace, routed.table);
    } catch (e) {
      // Que Index no conteste NO es «esa tabla no existe»: es que la cara no puede
      // resolver. Un 404 aquí mandaría a revisar el nombre, que está bien.
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', `no se pudo resolver el nombre de la tabla: ${(e as Error).message}`),
        { status: 502 },
      );
    }
    if (fisico) {
      routed.table = fisico;
      // La URL de destino tiene que llevar YA el nombre físico. Se reescribe el
      // segmento por POSICIÓN comprobada —`namespaces/{ns}/{kind}/{tabla}`— y no
      // por búsqueda-y-reemplazo: un nombre lógico puede coincidir con `tables` o
      // con el namespace, y sustituir a ciegas cambiaría el segmento equivocado.
      // ⭐ S·1 · Se admite un tramo MÁS después de la tabla (`…/{tabla}/scan`), y se
      // conserva tal cual. Sin esto, un scan viajaría con el nombre LÓGICO —la condición
      // era `length === 4` exacta— y el catálogo devolvería 404 sobre una tabla que
      // existe: el fallo se leería como «no está» cuando lo que pasa es que no se tradujo.
      const soloTabla = restFisico.length === 4;
      const tablaConSufijo = restFisico.length === 5
        && (restFisico[4] === 'scan' || restFisico[4] === 'plan');
      if (restFisico[0] === 'namespaces' && (soloTabla || tablaConSufijo)) {
        restFisico = [
          restFisico[0]!, restFisico[1]!, restFisico[2]!, encodeURIComponent(fisico),
          ...restFisico.slice(4),
        ];
      }
    }
  }

  // ⭐⭐ S·2 · **EL SUFIJO DEL PLAN TAMBIÉN SE TRADUCE — y va aparte a propósito.**
  //
  // El cliente Iceberg 1.11 manda `/plan` (la ruta de la spec) y Gravitino sólo registra
  // `/scan`. La cara habla **spec hacia fuera y ruta real hacia dentro**; sin esto,
  // delegar la planificación moriría en un 404 del catálogo y parecería que el motor pide
  // algo que no existe.
  //
  // ⚠️ **Fuera del bloque de traducción de NOMBRE, y por eso importa**: ese bloque sólo
  // entra si el nombre es lógico. Un motor que pida con nombre ya físico —`warehouse-writer`
  // lo hace— se habría quedado sin traducir el sufijo, y el fallo sólo aparecería para ese
  // llamante. Dos traducciones independientes porque son dos preguntas independientes.
  if (restFisico.length === 5 && restFisico[0] === 'namespaces' && restFisico[4] === 'plan') {
    restFisico = [...restFisico.slice(0, 4), 'scan'];
  }

  // ⭐ La tabla dice de quién es, y si contradice al prefijo se NIEGA. Sin esta
  // comprobación, un principal con permisos en su inquilino podría nombrar la
  // tabla de otro bajo su propio prefijo: los grants no casarían y la decisión
  // sería la correcta por accidente, pero el evento quedaría anotado contra el
  // workspace equivocado — una auditoría que miente es peor que no tenerla.
  if (routed.table) {
    // Con `resolveDatasetTarget`, la comprobación de pertenencia cubre TAMBIÉN las
    // tablas de metadata: sin esto, `…/tables/snapshots` se saltaría el control de
    // inquilino por no resolver a dataset — y el hueco estaría justo en la
    // superficie que expone rutas de fichero e historial.
    const dsId = resolveDatasetTarget(routed.table, routed.namespace)?.datasetId ?? null;
    if (dsId) {
      try {
        const chain = await resolveDatasetSecurableChain(dsId);
        const dueño = chain[0]?.id ?? null;
        if (dueño && workspaceId && dueño !== workspaceId) {
          // Este intento es el que más vale de todos los denegados: alguien
          // nombró la tabla de otro inquilino. Se anota contra el inquilino que
          // DECLARÓ ser —que es de quien queremos saberlo— y se espera el
          // volcado, igual que el resto del camino de decisión.
          recordAccessEvent({
            workspaceId,
            actorKind: auth.principal.kind,
            actorId: auth.principal.id,
            securable: { kind: 'workspace', id: workspaceId },
            operation: CATALOG_OPS[routed.operation].operation,
            surface: 'iceberg-rest',
            engine: req.headers.get('user-agent'),
            outcome: 'denied',
            deniedReason: `cross-tenant:${dueño}`,
            requestId: req.headers.get('x-request-id'),
          });
          await flushAccessEvents().catch(() => {});
          return NextResponse.json(
            icebergError(403, 'ForbiddenException',
              `la tabla no es del inquilino declarado (${prefix ?? routed.namespace})`),
            { status: 403 },
          );
        }
        workspaceId = workspaceId ?? dueño;
      } catch { /* se resuelve abajo como 403 */ }
    }
  }

  if (!workspaceId) {
    return NextResponse.json(
      icebergError(403, 'ForbiddenException',
        'no se pudo determinar el inquilino: pide `/v1/config?warehouse=w_<workspace sin guiones>` ' +
          'y usa el `prefix` que devuelve en todas las rutas'),
      { status: 403 },
    );
  }

  // ③ autorizar — y que quede constancia, sobre todo si se niega
  const decision = await authorizeCatalogRequest({
    principal: auth.principal,
    workspaceId,
    operation: routed.operation,
    namespace: routed.namespace,
    table: routed.table,
    delegatesCredentials: requestsDelegation(req.headers.get('x-iceberg-access-delegation')),
    engine: req.headers.get('user-agent'),
    requestId: req.headers.get('x-request-id'),
  });

  // La telemetría de una decisión de autorización SÍ se espera: es el único
  // caso donde perder el evento por un apagado del proceso sería perder la
  // auditoría de una denegación.
  await flushAccessEvents().catch(() => {});

  if (!decision.allowed) {
    // ⭐⭐ W4·0 · «NO ESTÁ» DEJA DE SER «NO PUEDES».
    //
    // `unknown-table` no es una negativa de permiso: significa que el objeto **no se
    // pudo resolver a un dataset de Index**, o sea que para el control-plane NO
    // EXISTE. La spec de Iceberg REST es explícita —404 `NoSuchTableException` para
    // la tabla que no está, 403 para el permiso que falta— y devolver 403 aquí no
    // era un matiz de purismo:
    //
    //   ⇒ **es lo que impedía crear una tabla.** Medido: un `CREATE TABLE` muere en
    //     el `loadTable` PREVIO que el cliente hace para comprobar existencia. Con
    //     403 aborta; con 404 procede a crearla. Los tres intentos —tabla vacía,
    //     CTAS y namespace inexistente— fallaban en el mismo sitio, y `createTable`
    //     no llegaba a intentarse nunca.
    //
    // ⭐ Y el principio ya estaba escrito arriba, en la resolución de nombres: *«un
    // nombre que no resuelve se reenvía tal cual y muere con `NoSuchTableException`.
    // Convertirlo en 403 diría "no puedes" cuando lo cierto es "no está"»*. Esta
    // línea lo contradecía tres capas más abajo. Un principio en un comentario no es
    // un gate (§12·10).
    //
    // ⚠️ NO relaja el aislamiento, y el orden es lo que lo garantiza: la comprobación
    // de que la tabla no contradiga el prefijo del inquilino ya se hizo ANTES (y
    // sigue devolviendo 403), igual que la de workspace. Lo único que llega aquí como
    // `unknown-table` es un objeto que este control-plane no conoce — y decir que no
    // existe algo que no existe no revela nada.
    if (decision.reason === 'unknown-table') {
      return NextResponse.json(
        icebergError(404, 'NoSuchTableException',
          `la tabla no existe en este catálogo (${routed.namespace ?? '?'}.${routed.table ?? '?'})`),
        { status: 404 },
      );
    }
    return NextResponse.json(
      icebergError(403, 'ForbiddenException',
        `${auth.clientId} no puede ${routed.operation}` +
          (decision.missing ? ` — falta ${decision.missing}` : ` (${decision.reason})`)),
      { status: 403 },
    );
  }

  // ④ delegar
  //
  // ⚠️ La credencial y el prefijo se resuelven ANTES de reenviar, y su fallo es
  // un 502 NUESTRO. Reenviar sin token produce un 401 de Lakekeeper que el motor
  // lee como «no me dejan», cuando lo que pasa es que la cara está mal
  // configurada — y ese diagnóstico se paga en horas. Ver `catalog-upstream.ts`.
  const base = upstreamBase();
  if (!base) {
    return NextResponse.json(icebergError(502, 'ServiceUnavailable', 'catálogo destino sin configurar'), { status: 502 });
  }

  let token: string;
  let prefijoDestino: string;
  try {
    // ⭐ P2 · El prefijo se resuelve **POR INQUILINO**, no una vez para todos.
    //
    // Hasta aquí la cara cacheaba UN prefijo —el del warehouse compartido— y eso
    // ataba la plataforma a un solo espacio de almacenamiento. Ahora cada
    // organización con espacio propio se dirige al suyo, y quien no lo tenga
    // sigue exactamente como estaba: `tenantUpstreamPrefix` devuelve `null` y se
    // cae al compartido.
    //
    // Ese respaldo no es provisional: es lo que permite que P2 entre sin migrar
    // nada. Ver docs/architecture/storage-tenancy-approach.md §6·P2.
    const [tok, propio, compartido] = await Promise.all([
      upstreamToken(),
      tenantUpstreamPrefix(workspaceId),
      upstreamPrefix(),
    ]);
    token = tok;
    prefijoDestino = propio ?? compartido;
  } catch (e) {
    return NextResponse.json(
      icebergError(502, 'ServiceUnavailable', `la cara no puede hablar con el catálogo: ${(e as Error).message}`),
      { status: 502 },
    );
  }

  // ⭐ El prefijo del motor NO se reenvía: se SUSTITUYE por el del catálogo
  // destino. Son dos espacios de direcciones distintos —el nuestro nombra al
  // inquilino, el suyo al warehouse— y traducir entre ambos es precisamente lo
  // que hace que un motor configurado contra Index no sepa nada de Lakekeeper.
  // `restFisico`, no `rest`: el catálogo destino sólo conoce `ds_<hex>`.
  // ⚠️ `let`, no `const`: N·3·b puede tener que RECALCULARLA. La materialización pasa
  // más abajo (necesita el body ya leído) y es la que decide el namespace físico; si
  // esta URL se congelara aquí, el `createTable` se reenviaría al namespace que pidió
  // el motor mientras Index apunta a otro — una huérfana instantánea.
  let upstream = upstreamUrl(base, prefijoDestino, restFisico, req.nextUrl.search);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${token}`,
  };
  const deleg = req.headers.get('x-iceberg-access-delegation');
  if (deleg) headers['x-iceberg-access-delegation'] = deleg;

  let body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();

  // ⭐⭐⭐ S·3 · LA POLÍTICA SE INYECTA EN EL PLAN — aquí deja de depender del motor.
  //
  // Medido (`s3a-premisa-filtro.ts`): el catálogo **honra el `filter`** —podó 1 tarea a 0
  // con un predicado imposible— y lo devuelve como `residual-filter` cuando el fichero
  // puede contener filas que casen. Así que el filtro viaja al motor **dentro del plan**, y
  // cualquier motor con cliente Iceberg 1.11 lo hereda sin implementar nada.
  //
  // ⚠️ **Y lo que no se sabe aplicar DENIEGA.** Servir el plan sin el filtro que la política
  // pedía no daría error: dejaría ver lo prohibido. Son dos casos, los dos «no sé»:
  // un `row_filter` sin `expression` (sólo trae SQL, que es para el otro punto de
  // aplicación) y cualquier `column_mask` (medido: el `select` no recorta el esquema).
  /** ⭐ S·3 · ¿se inyectó filtro de política en ESTA petición? Decide si el residual del
   *  plan que vuelva es un problema de gobierno o asunto del motor. */
  let planFiltrado = false;
  /** ⭐ P·2 · El filtro inyectado, guardado para poder NOMBRAR la columna si hay que
   *  denegar. Sin él, el aviso dice «particiona por esa columna» y deja al usuario
   *  adivinando cuál — que es el consejo justo antes de ser útil. */
  let filtroDePolitica: unknown = null;
  if (routed.operation === 'planTableScan' && routed.table && workspaceId) {
    const dsId = resolveDatasetTarget(routed.table, routed.namespace)?.datasetId ?? null;
    if (dsId) {
      try {
        const [politicas, roles] = await Promise.all([
          politicasEfectivasDe(dsId),
          rolesDelPrincipal(auth.principal.kind === 'user' ? auth.principal.id : null, workspaceId),
        ]);
        const plan = gobernarPlan(
          { userId: auth.principal.id, roles },
          dsId,
          routed.table,
          politicas,
        );

        if (plan.denegar) {
          console.warn(`[s3] plan DENEGADO · dataset ${dsId} · ${plan.motivo}`);
          return NextResponse.json(icebergError(403, 'NotAuthorized', plan.motivo ?? 'política no aplicable'), { status: 403 });
        }

        if (plan.filter) {
          // El filtro de la política se combina con el que traiga el motor: los dos
          // restringen, así que van con `and`. Sustituir el suyo sería devolverle un plan
          // que no pidió — y ampliar el nuestro, un agujero.
          const cuerpo = (body ? parseLossless(body) : {}) as Record<string, unknown>;
          cuerpo.filter = cuerpo.filter
            ? { type: 'and', left: cuerpo.filter, right: plan.filter }
            : plan.filter;
          body = JSON.stringify(cuerpo);
          planFiltrado = true;
          filtroDePolitica = plan.filter;
          console.info(
            `[s3] plan filtrado · dataset ${dsId} · ${plan.procedencia.filter((p) => !p.descartada).length} política(s)`,
          );
        }
      } catch (e) {
        // ⚠️ No poder LEER la política no es «no hay política»: es no saber si la hay. Y
        // en un punto de aplicación, no saber deniega.
        console.warn(`[s3] no se pudieron resolver las políticas de ${dsId}: ${(e as Error).message}`);
        return NextResponse.json(
          icebergError(503, 'ServiceUnavailable', 'no se pudo resolver la política de esta tabla; el plan no se sirve'),
          { status: 503 },
        );
      }
    }
  }

  // ⭐⭐⭐ W4·2 · LA CARA MATERIALIZA — la tabla nace primero en INDEX.
  //
  // El motor pide `createTable {name: "ventas", schema: {…}}`. Index no conoce
  // `ventas`, así que hay que darla de alta AQUÍ y reenviar con su nombre físico —
  // es la misma asimetría que ya resolvió la lectura: *el usuario nombra, el catálogo
  // identifica*.
  //
  // ⭐ Y se hace en la cara, no en la puerta, por una razón medida: **la puerta no
  // tiene el esquema** (está dentro del DDL, y parsear SQL es justo lo que este repo
  // no hace). Aquí llega ya estructurado en el body.
  //
  // ⚠️ **Index PRIMERO, almacenamiento después.** Es la lección de W5·c: las 55 tablas
  // huérfanas existen porque alguien creó el fichero sin que el control-plane se
  // enterara. Al revés, un fallo deja una fila de más —visible y compensable— en vez
  // de datos que nadie gobierna. Por eso `compensateMaterialise` se llama abajo si el
  // catálogo rechaza.
  let materializado: string | null = null;
  /** ⭐ G·1 · El nombre FÍSICO con el que se reenvió el `createTable`. Se guarda porque
   *  abajo hay que poder preguntarle al catálogo **por esa tabla** cuando contesta error:
   *  el nombre lógico no sirve para eso, y reconstruirlo sería preguntar por otra cosa. */
  let fisicoCreado: string | null = null;
  if (routed.operation === 'createTable' && body && routed.namespace) {
    try {
      const cuerpo = parseLossless(body) as { name?: unknown; schema?: unknown; properties?: Record<string, unknown> };
      const nombre = typeof cuerpo?.name === 'string' ? cuerpo.name : '';
      // Un nombre YA físico no se materializa: es `warehouse-writer` creando su tabla
      // por el camino de siempre, y romperle eso para estrenar W4 sería cambiar dos
      // cosas a la vez (la misma regla que en la resolución de nombres).
      if (nombre && !esNombreFisico(nombre)) {
        const r = await materializeTable({
          workspaceId,
          namespace: routed.namespace,
          logicalName: nombre,
          icebergSchema: cuerpo.schema,
          // ⚠️ La cara sólo conoce al principal de SERVICIO. Hasta que la puerta
          // declare al usuario (W4·1b), el autor es el conducto — y queda dicho en
          // la fila, no disimulado con un usuario inventado.
          createdBy: auth.principal.id,
        });
        materializado = r.datasetId;
        fisicoCreado = r.physicalName;
        cuerpo.name = r.physicalName;

        // ── ⭐⭐⭐ S·5·② · LA TABLA NACE CON SU ROBUSTEZ DECLARADA ──────────
        //
        // Los cuatro parámetros del reintento de commit y los tres del aislamiento venían
        // del **defecto del motor**, sin que nadie los eligiera (§4·2 y §4·3). Medido:
        // ninguna tabla declaraba una sola de las siete.
        //
        // ⭐ Van en la TABLA y no en la configuración de Spark por la misma razón que la
        // política viaja en el plan: **lo que vive en el catálogo lo hereda cualquier
        // motor**; lo que vive en un motor hay que volver a pagarlo en el siguiente.
        //
        // ⚠️ Rellena, no pisa: quien declaró la suya en el DDL se la queda.
        cuerpo.properties = conRobustez(cuerpo.properties);

        body = JSON.stringify(cuerpo);

        // ── ⭐⭐ N·3·b · Y EL NAMESPACE TAMBIÉN SE TRADUCE ──────────────────
        //
        // La cara ya traducía el NOMBRE (`diets` → `ds_<hex>`). Esto es la misma
        // idea aplicada al otro segmento: el motor pide `test.test1`, Index decide
        // dónde viven los bytes, y la ruta de destino se reescribe. Sin esto, con el
        // canary encendido la tabla nacería en el namespace que tecleó el usuario
        // mientras Index apunta al opaco — **una huérfana en el mismo commit**.
        //
        // ⭐ Y desaparece el motivo por el que `CREATE TABLE test.test1.x` fallaba:
        // el namespace de destino ya no es el que el usuario inventó, sino uno que
        // existe (o que se asegura justo debajo).
        if (r.physicalNamespace && r.physicalNamespace !== normalizeNamespace(routed.namespace)) {
          await asegurarNamespace(base, prefijoDestino, r.physicalNamespace, headers);
          if (restFisico.length >= 2 && restFisico[0] === 'namespaces') {
            restFisico = [restFisico[0]!, namespaceToSegment(r.physicalNamespace), ...restFisico.slice(2)];
            upstream = upstreamUrl(base, prefijoDestino, restFisico, req.nextUrl.search);
          }
        }
        console.log(`[w4] tabla materializada · ${routed.namespace}.${nombre} → ${r.physicalNamespace}.${r.physicalName} (ds=${r.datasetId})`);
      }
    } catch (e) {
      // Los errores del estándar se devuelven CON SU TIPO: el cliente decide por el
      // tipo, no por el número, y un 502 genérico aquí mandaría a mirar la red.
      if (e instanceof MaterializeError) {
        const [code, tipo] =
          e.reason === 'duplicate'
            ? ([409, 'AlreadyExistsException'] as const)
            : e.reason === 'no-namespace'
              ? ([404, 'NoSuchNamespaceException'] as const)
              : ([400, 'BadRequestException'] as const);
        return NextResponse.json(icebergError(code, tipo, e.message), { status: code });
      }
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', `no se pudo registrar la tabla en Index: ${(e as Error).message}`),
        { status: 502 },
      );
    }
  }

  // ⭐⭐ W2 · LA FIRMA DEL COMMIT — `carbon.operation-id` DENTRO del mismo commit.
  //
  // S5·1 demostró que la procedencia puede viajar con el dato y no desincronizarse
  // nunca. Lo hizo con `DataFrameWriterV2.option("snapshot-property.…")` — pero el
  // SQL Editor manda SQL, y **desde SQL no hay forma de firmar**: se midieron tres
  // vías (`snapshot-property` por catálogo, su variante `.write.`, y `spark.wap.id`)
  // y las tres devuelven `SUCCEEDED` dejando el summary limpio. La API que serviría,
  // `CommitMetadata.withCommitProperties`, es Java/Scala y el puente va sobre Spark
  // Connect, que no expone la JVM.
  //
  // ⇒ Se firma AQUÍ, que además es mejor: vale para **cualquier motor** sin tocarlo,
  // y la cara es el único sitio que sabe **quién** pregunta. No es un commit nuevo:
  // se modifica el que ya viaja, así que la propiedad de S5·1 se conserva entera.
  //
  // ⚠️ `parseLossless`, NUNCA `JSON.parse`: el cuerpo lleva los `snapshot-id` de 64
  // bits y un round-trip normal los redondea EN SILENCIO (…768 → …700), que es el
  // bug que ya costó un bloqueante de escritura entero.
  let operationId: string | null = null;
  if (routed.operation === 'updateTable' && body) {
    try {
      const cuerpo = parseLossless(body);
      if (añadeSnapshot(cuerpo)) {
        // ⭐⭐ W3 · EL ID LO PONE LA PUERTA SI PUEDE, y sólo si no, la cara.
        //
        // W2 lo generaba siempre aquí, y bastaba para atribuir. Pero **no basta para
        // RATIFICAR**: `ratify.ts` busca el snapshot cuyo `carbon.operation-id` sea
        // el **id de la transacción del ledger** (`getOperationStatus(dataset, txn.id)`).
        // Un uuid nacido aquí nunca casa con ése, así que las transacciones se
        // quedarían `open` para siempre — que es exactamente el estado medido: 10
        // colgadas, la más vieja del 01-08.
        //
        // ⇒ La puerta manda su `transactionId` en `x-carbon-operation-id`, y la cara
        // firma con ÉL. Un solo identificador para las tres cosas: el snapshot, el
        // asiento del ledger y el `access_event`. Con ids distintos, la trazabilidad
        // existe en cada tramo y no se puede recorrer entera.
        //
        // ⚠️ El respaldo NO es cosmético: un motor que escriba por la cara sin pasar
        // por la puerta (el `warehouse-writer`, el mantenimiento) sigue firmado. Sin
        // él, «no vino de la puerta» se convertiría en «no queda rastro».
        const declarado = (req.headers.get('x-carbon-operation-id') ?? '').trim();
        // Se acota la forma: lo que viene de fuera acaba en la metadata de una tabla
        // y en el registro de auditoría, así que no entra cualquier cadena.
        let origen = 'cabecera';
        operationId = /^[A-Za-z0-9_.:-]{8,128}$/.test(declarado) ? declarado : null;

        // ⭐⭐⭐ W3·c · SI NO VIENE DECLARADA, SE BUSCA LA OPERACIÓN EN VUELO.
        //
        // Spark no puede mandar la cabecera —fija las del catálogo al CREAR la sesión,
        // medido—, así que para el camino del editor el id hay que ir a buscarlo. Y no
        // hay que inventarse dónde: **la puerta ya abrió la transacción del ledger
        // ANTES de ejecutar**, es durable, y su `id` es exactamente el que `ratify`
        // busca. El claim ya existía; lo que faltaba era leerlo.
        //
        // Es el patrón del sector —Delta comprueba `txnAppId`/`txnVersion` ANTES de
        // escribir; Unity Catalog asigna el `statement_id` en el plano de control—, y
        // la diferencia con «observar el snapshot después» es la que importa: así el
        // id correcto queda DENTRO del commit, que es lo único que permite reconciliar
        // cuando el proceso muere entre el commit y el asiento. Ver `write-claim.ts`.
        if (!operationId) {
          const dsId = resolveDatasetTarget(routed.table!, routed.namespace)?.datasetId ?? null;
          if (dsId) {
            const vuelo = await operacionEnVuelo(dsId);
            operationId = vuelo.operationId;
            origen = `en-vuelo:${vuelo.motivo}`;
            // ⛔ `ambigua` NO elige. Dos escrituras concurrentes sobre el mismo dataset
            // no se pueden desambiguar desde aquí, y firmar con una de las dos sería
            // una atribución FALSA — peor que una anónima, porque se lee como prueba.
            if (vuelo.motivo === 'ambigua') {
              console.warn(
                `[w3c] ${vuelo.candidatas} operaciones en vuelo sobre ds=${dsId}: se firma ANÓNIMO ` +
                  `en vez de elegir una. Las txn implicadas quedarán 'open' y las cierra la reconciliación.`,
              );
            }
          }
        }

        // El respaldo se queda: un motor que escriba por la cara sin pasar por la
        // puerta sigue firmado. Sin él, «no vino de la puerta» se volvería «no queda
        // rastro».
        if (!operationId) {
          operationId = crypto.randomUUID();
          if (origen === 'cabecera') origen = 'uuid-propio';
          else origen += '→uuid-propio';
        }

        const { firmados } = firmarCommit(cuerpo, operationId, auth.principal.id);
        body = JSON.stringify(cuerpo);
        console.log(
          `[w2] commit firmado · op=${operationId} origen=${origen} snapshots=${firmados} principal=${auth.principal.id}`,
        );
      }
    } catch (e) {
      // ⛔ Un fallo al firmar NO deja pasar el commit sin firma: sería exactamente
      // el agujero que W2 cierra —un dato en el warehouse cuya procedencia nadie
      // puede probar— y encima silencioso. Mejor rechazar la escritura.
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', `no se pudo firmar el commit: ${(e as Error).message}`),
        { status: 502 },
      );
    }
  }

  const res = await fetch(upstream, { method: req.method, headers, body });
  const text = await res.text();

  // ⛔⛔ W4·3 · LA COMPENSACIÓN — y NO es opcional.
  //
  // Index registró el dataset ANTES de que existiera la tabla física (§W4·2: primero
  // el control-plane, luego el almacenamiento). Si el catálogo destino rechaza, esa
  // fila se queda sin nada detrás — un FANTASMA, y W5·c contó 20 de ésos. Sin esta
  // compensación, W4 sería la principal fábrica de la deriva que W5 acaba de censar.
  //
  // ⚠️ Se compensa y **se dice**: si además falla el borrado, el incidente se registra
  // con el id, porque una fila fantasma que nadie sabe que existe es peor que una
  // apuntada. No se lanza — el usuario ya tiene su error, que es el del catálogo.
  // ⭐⭐⭐ G·1 (2026-08-14) · **UN ERROR DE ESTE CATÁLOGO NO SIGNIFICA QUE NO SE HAYA
  // CREADO**, y por eso este bloque ya no se fía del código de estado.
  //
  // Medido contra Gravitino 1.2.0: su hook `createTable` → `importTable` → `loadTable`
  // **crea la tabla y luego falla al releerla**, porque aplana el namespace multinivel
  // (pide `prod.w_<hex>.t` y relee `prod.t`). Resultado: **500 con la tabla creada**.
  // Compensar por `!res.ok` borraba entonces la fila de Index de una tabla que SÍ
  // existía ⇒ **cada `CREATE` dejaba una huérfana en el catálogo**. Medido: una por
  // intento (`w8b-huerfanas-de-create.ts`).
  //
  // ⚠️ Esto es exactamente lo que T·1·a —treinta líneas más abajo— ya había aprendido
  // para `updateTable`: *«no se infiere del `!res.ok`: se PREGUNTA al catálogo»*. La
  // disciplina estaba escrita; sólo faltaba aplicarla aquí.
  //
  // ── Y si existe, se responde ÉXITO ──────────────────────────────────────────
  // No es maquillar un error ajeno: es que **la operación que el cliente pidió ocurrió**.
  // El fallo fue del post-proceso del catálogo (importar la entidad a su metalake), no
  // del `createTable`. Devolver el 500 dejaría al usuario sin poder crear una tabla que
  // ya está creada — y al reintentar chocaría consigo misma.
  //
  // ⚠️ **Acotado a propósito**: sólo cuando el catálogo CONFIRMA que la tabla está. Un
  // rechazo legítimo (nombre duplicado, esquema inválido, permiso) no crea nada, así que
  // la comprobación devuelve 404 y el error sigue su camino intacto.
  // ⚠️ **No arregla el CTAS**: un `stage-create` no crea nada hasta el commit, así que no
  // hay tabla que encontrar. Ese sigue roto — ver `escrituras-sustrato-debilidades.md`.
  if (materializado && !res.ok) {
    let existe: boolean | null = null; // `null` = no se pudo preguntar
    let cuerpoTabla: string | null = null;

    if (fisicoCreado) {
      try {
        // `upstream` apunta al namespace (`POST …/tables`); la tabla cuelga de ahí. Se
        // deriva de la MISMA url que se usó para crear, no se reconstruye: reconstruirla
        // es cómo se preguntan dos cosas distintas creyendo que son la misma (T·1·a).
        const urlTabla = `${upstream.split('?')[0]}/${encodeURIComponent(fisicoCreado)}`;
        const comprobar = await fetch(urlTabla, { method: 'GET', headers });
        existe = comprobar.ok;
        if (comprobar.ok) cuerpoTabla = await comprobar.text();
      } catch (e) {
        console.warn(`[g1] no se pudo comprobar si ${fisicoCreado} existe: ${(e as Error).message}`);
      }
    }

    if (existe && cuerpoTabla) {
      console.warn(
        `[g1] el catálogo devolvió ${res.status} en createTable PERO la tabla existe ` +
          `(${fisicoCreado}) · dataset ${materializado} conservado y respuesta convertida en 200`,
      );
      return new NextResponse(cuerpoTabla, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (existe === false) {
      const ok = await compensateMaterialise(materializado);
      console.warn(
        `[w4] el catálogo rechazó el createTable (${res.status}) · dataset ${materializado} ` +
          `${ok ? 'compensado' : '🛑 NO se pudo compensar: queda una fila fantasma'}`,
      );
    } else {
      // ⚠️ La duda NO borra. Sin poder preguntar, compensar podría destruir el gobierno
      // de una tabla que sí existe — el daño irreversible frente a una fila de más, que
      // es visible y compensable después.
      console.warn(
        `[g1] createTable falló (${res.status}) y NO se pudo comprobar si la tabla existe · ` +
          `dataset ${materializado} CONSERVADO a propósito: la duda no borra`,
      );
    }
  }

  // ⛔⛔ T·1·a · LA OTRA MITAD DE LA COMPENSACIÓN — los fallos POSTERIORES.
  //
  // W4·3 (arriba) cubre el rechazo del `createTable`, y sólo eso: `materializado` vive
  // dentro de ESTA petición. Pero un CTAS atómico son tres operaciones —escenificar,
  // escribir los ficheros, commitear lo escenificado— y el canary T·1 murió en la
  // tercera, que es otra petición HTTP. Ahí `materializado` es null, no se compensaba
  // nada, y la fila huérfana además **bloqueaba el reintento** (el `CREATE` siguiente
  // choca con ella).
  //
  // ⚠️ **No se infiere del `!res.ok`: se PREGUNTA al catálogo.** Un fallo puede ser un
  // conflicto de requisitos, un permiso o un corte de red, y borrar la fila ante
  // cualquiera de ellos convertiría un error transitorio en pérdida de gobierno. Sólo
  // se compensa lo que el catálogo confirma que NO EXISTE.
  //
  // ⚠️ Y sólo sobre tablas que nació la cara (`compensateIfPhantom` → acotado por
  // `service`): una tabla de ingesta cuyo commit falla no es un fantasma de este
  // camino, y su ledger tiene su propio reconciliador.
  if (!materializado && !res.ok && routed.operation === 'updateTable' && routed.table) {
    const dsId = resolveDatasetTarget(routed.table, routed.namespace)?.datasetId ?? null;
    if (dsId) {
      try {
        // `upstream` ya apunta a la tabla física: un GET sobre esa misma URL ES el
        // `loadTable`. No se reconstruye la ruta — reconstruirla es cómo se preguntan
        // dos cosas distintas creyendo que son la misma.
        const comprobar = await fetch(upstream, { method: 'GET', headers });
        if (comprobar.status === 404) await compensateIfPhantom(dsId, false);
      } catch (e) {
        // Si ni siquiera se puede preguntar, NO se compensa: la duda no borra.
        console.warn(`[t1a] no se pudo comprobar si ${dsId} existe en el catálogo: ${(e as Error).message}`);
      }
    }
  }

  // ⭐⭐ T·1·b · SOLTAR TAMBIÉN SUELTA DE INDEX.
  //
  // Sin esto el `DROP` se llevaba la tabla y dejaba la fila, así que el `CREATE`
  // siguiente chocaba con un fantasma — una deriva que el motor creaba y no podía
  // deshacer. Medido en el canary T·1: `TABLE_OR_VIEW_ALREADY_EXISTS` después de un
  // `DROP TABLE IF EXISTS` que no había lanzado.
  //
  // Sólo si el catálogo dijo que sí: reconciliar un DROP que falló borraría la fila de
  // una tabla que sigue existiendo, que es el fantasma al revés y peor.
  if (routed.operation === 'dropTable' && res.ok && routed.table) {
    const dsId = resolveDatasetTarget(routed.table, routed.namespace)?.datasetId ?? null;
    if (dsId) await reconcileDropInIndex(dsId);
  }

  // La firma sólo vale si el commit ENTRÓ. Se anota después del `fetch` y sólo si
  // fue bien: registrar una operación que el catálogo rechazó sería auditoría falsa.
  if (operationId && res.ok) {
    recordAccessEvent({
      workspaceId,
      actorKind: auth.principal.kind,
      actorId: auth.principal.id,
      securable: { kind: 'workspace', id: workspaceId },
      operation: CATALOG_OPS[routed.operation].operation,
      surface: 'iceberg-rest',
      engine: req.headers.get('user-agent'),
      outcome: 'ok',
      requestId: operationId,
    });
    await flushAccessEvents().catch(() => {});
  }

  // ⭐ La respuesta de `listNamespaces` se FILTRA a lo que es del inquilino.
  // El catálogo destino es uno solo para todos, y su listado trae namespaces que
  // no son de quien pregunta (`bench`, `datasets`…). Autorizar la operación y
  // reenviar el listado entero sería gobernar el acceso y regalar el mapa.
  //
  // (El filtrado tabla a tabla de `listTables` sigue pendiente — cuesta una
  // consulta por lote y entra cuando el namespace deje de ser mono-inquilino.)
  if (routed.operation === 'listNamespaces' && res.ok) {
    try {
      // Aquí hoy sólo viajan cadenas, pero se usa el parser sin pérdida por la
      // misma razón que arriba: el día que la respuesta gane un entero grande,
      // el fallo no avisaría. La regla es «la cara nunca re-serializa con
      // `JSON.parse`», no «excepto donde ahora mismo no duele».
      const filtrado = filterNamespacesResponse(parseLossless(text), await governedNamespaces(workspaceId));
      return NextResponse.json(filtrado, { status: res.status });
    } catch {
      // Un fallo al filtrar NO puede degradar en «te lo enseño todo».
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', 'no se pudo acotar el listado al inquilino'),
        { status: 502 },
      );
    }
  }

  // ⭐ `listTables` se devuelve con los nombres LÓGICOS.
  //
  // Es la otra mitad de la resolución de arriba, y sin ella el catálogo mentiría a
  // medias: aceptaría `diets` al pedirla y contestaría `ds_6bfc4167…` al listarla,
  // así que un `SHOW TABLES` seguido de un `SELECT` no casaría. Un catálogo tiene
  // que nombrar las cosas igual en las dos direcciones.
  //
  // ⚠️ Las tablas físicas que Index NO conoce se dejan con su nombre físico, a
  // propósito: son la DERIVA entre catálogo y almacenamiento (medida el
  // 2026-08-10). Ocultarlas aquí las haría desaparecer del único sitio donde se
  // notan, y esconder una deriva es peor que enseñarla fea.
  if (routed.operation === 'listTables' && res.ok) {
    try {
      const cuerpo = parseLossless(text) as { identifiers?: { namespace?: unknown; name?: string }[] };
      const fisicos = (cuerpo.identifiers ?? []).map((i) => i?.name ?? '').filter(Boolean);
      const nombres = await logicalFromPhysical(workspaceId, fisicos);
      return NextResponse.json(
        {
          ...cuerpo,
          identifiers: (cuerpo.identifiers ?? []).map((i) => ({
            ...i,
            name: (i?.name && nombres.get(i.name)) || i?.name,
          })),
        },
        { status: res.status },
      );
    } catch {
      // No se degrada a «te lo doy en crudo»: un listado con ids físicos es un
      // listado que el usuario no puede usar, y lo descubriría una query después.
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', 'no se pudieron resolver los nombres del listado'),
        { status: 502 },
      );
    }
  }

  // ⭐⭐⭐ S·2·b · EL PLAN SE COMPLETA AQUÍ — y esta es la pieza que desbloquea S·3.
  //
  // El scan planning de la spec son dos llamadas: `/plan` planifica y `/tasks` canjea los
  // *tokens* por ficheros. **Gravitino 1.2.0 sirve la primera y no la segunda**, así que
  // con la delegación encendida el motor muere pidiendo `/tasks` (medido: las lecturas del
  // inquilino se caen). Pero sus tokens **no son opacos**: llevan dentro el `file-scan-task`
  // entero, así que la cara puede devolver el plan COMPLETO —la forma que la spec ya
  // contempla— y el cliente nunca necesita la segunda llamada.
  //
  // ⚠️ Es TODO O NADA: si un token no se puede materializar, `completarPlan` devuelve la
  // respuesta intacta. Un plan a medias no daría error — daría MENOS FILAS, que es el fallo
  // de corrección silencioso que este repositorio persigue desde el principio.
  //
  // ⏭️ **S·3 entra justo aquí**: quien ya tiene las tareas del plan en la mano es quien
  // podrá recortarlas con la política de celda.
  if (routed.operation === 'planTableScan' && res.ok) {
    try {
      const plan = completarPlan(parseLossless(text));

      // ⭐⭐⭐ S·3 · **UN PLAN CON RESIDUAL PENDIENTE NO ESTÁ GOBERNADO.**
      //
      // Medido: Spark aplica el residual de los filtros que ÉL pidió; el que le llega en
      // el plan sin haberlo pedido lo ignora. Con `cliente_id > 1000` (podable) salieron
      // 0 filas; con `cliente_id = 1` (residual) salieron las 3 — incluidas las que la
      // política prohibía, y sin un solo error.
      //
      // ⇒ Si se inyectó política y el plan vuelve con residuo, **no se sirve**. Es la
      // diferencia entre una política y una decoración.
      //
      // ⭐ P·2 · **Y AL DENEGAR SE DICE QUÉ COLUMNA**, que es lo que convierte el rechazo
      // en algo accionable. Medido (P·0 / P·0·b): con `identity(cliente_id)` el residual
      // vuelve resuelto y el plan se sirve filtrado; con `bucket(4, cliente_id)` —o sin
      // partición— vuelve pendiente y se deniega. Las dos podan: podar no es lo que
      // protege. Por eso el consejo dice `identity` y desaconseja `bucket` por su nombre.
      if (planFiltrado && plan.convertido
        && tieneResidualPendiente(plan.cuerpo['file-scan-tasks'] as unknown[])) {
        const columnas = columnasDeExpresion(filtroDePolitica);
        console.warn(`[s3] plan DENEGADO · queda residual sin aplicar · columnas=${columnas.join(',') || '?'}`);
        return NextResponse.json(
          icebergError(403, 'NotAuthorized',
            'la política de fila de esta tabla no se puede garantizar en el plan: el filtro no ' +
            'se resuelve y el motor no aplica el residuo. '
            + (columnas.length > 0
              ? consejoDeParticion(columnas)
              : 'Particiona la tabla por la columna de la política (partición de identidad), o '
                + 'lee por un camino que aplique la política en el motor.')),
          { status: 403 },
        );
      }

      if (plan.convertido) {
        return NextResponse.json(plan.cuerpo, { status: res.status });
      }
      console.warn(`[s2b] el plan NO se completó (${plan.motivo}) · se reenvía intacto`);
    } catch (e) {
      // No se degrada a inventar un plan: se devuelve lo que dijo el catálogo.
      console.warn(`[s2b] no se pudo leer el plan: ${(e as Error).message}`);
    }
  }

  // ⭐ EL VENDING: si el motor pidió la llave y se le autorizó `TABLE_READ_DATA`,
  // la PUERTA la acuña — acotada a esta tabla y con caducidad.
  //
  // Es el único sitio donde puede hacerse bien, porque es el único que sabe las
  // tres cosas a la vez: quién pregunta, qué tabla es, y si tiene derecho al
  // DATO y no sólo a la metadata. Lakekeeper no puede (su vending contra R2 está
  // roto) y un motor con llave estática no debería.
  //
  // ⚠️ Un fallo al acuñar NO degrada en «te la mando sin llave»: sería un 200
  // que el motor traduce en un error de almacenamiento tres capas más abajo.
  if (routed.operation === 'loadTable' && res.ok && requestsDelegation(deleg)) {
    try {
      // ⭐⭐ `parseLossless`, NO `JSON.parse` — y la diferencia es un bloqueante
      // de escritura entero. Los `snapshot-id` de Iceberg son enteros de 64 bits
      // y en JS todo número es un double: `JSON.parse` los redondea EN SILENCIO
      // (…768 → …700), el motor commitea afirmando el id mutilado, y Lakekeeper
      // responde `CatalogCommitConflicts` sin que exista concurrencia alguna.
      // Sólo mordía en esta rama —la de delegación—, porque el camino por
      // defecto devuelve el texto crudo. Ver `lib/governance/lossless-json.ts`.
      const cuerpo = parseLossless(text) as { 'metadata-location'?: string };
      const location = tableLocationFromMetadata(cuerpo['metadata-location'] ?? '');
      if (!location) {
        return NextResponse.json(
          icebergError(502, 'ServiceUnavailable',
            'no se pudo acotar la credencial a la tabla: forma de `metadata-location` desconocida'),
          { status: 502 },
        );
      }
      // ⭐ P4-bis · F2 · aquí ya no se acuña: **se PIDE a la máquina**, que es
      // quien decide (`TABLE_READ_DATA`), quien comprueba que la tabla cae en el
      // espacio de su inquilino, y quien lo anota. `loadTable` pasa a ser un
      // cliente más — el writer y duck serán los otros.
      // Idem aquí: una tabla de metadata resuelve al dataset BASE, así que el
      // vending acuña la credencial de esa tabla — que es la correcta, porque los
      // ficheros de metadata viven bajo la misma ubicación que sus datos.
      const dsId = resolveDatasetTarget(routed.table, routed.namespace)?.datasetId ?? null;

      // ⭐⭐⭐ S·4 · LA CONMUTACIÓN DEL VENDING — la puerta de atrás de S·3.
      //
      // De nada sirve un plan filtrado si el motor puede pedir la llave y leerse los
      // Parquet enteros. F·1 lo dejó escrito citando a UC: *«tables with row filters are
      // NOT supported when using credential vending»*.
      //
      // ⚠️ Pero cortarlo sin más rompe la lectura, y está medido: **Spark pide `loadTable`
      // con credencial ANTES del plan**, así que sin ella no leería ni los ficheros que la
      // poda SÍ autorizó. Por eso la regla no es «no vender», sino **no vender a quien no
      // pasa por el plan** — ver `decidirVending`.
      if (dsId) {
        try {
          const politicas = await politicasEfectivasDe(dsId);
          const decision = decidirVending(politicas, {
            // Hoy el único motor que planifica por la puerta es el del editor. Cuando haya
            // otro, se añade aquí — y su entrada tendrá que ganarse igual: planificar por
            // la puerta, no llamarse de una forma concreta.
            esMotorDePuerta: auth.principal.kind === 'service',
            planActivo: scanPlanningEnabled(workspaceId),
          });
          if (!decision.permitir) {
            console.warn(`[s4] vending DENEGADO · dataset ${dsId} · ${decision.motivo}`);
            return NextResponse.json(
              icebergError(403, 'NotAuthorized', decision.motivo ?? 'credencial no disponible'),
              { status: 403 },
            );
          }
        } catch (e) {
          // No poder leer la política no es «no hay política»: en un punto de aplicación,
          // no saber DENIEGA. Vender aquí sería entregar la llave por si acaso.
          console.warn(`[s4] no se pudo resolver la política de ${dsId}: ${(e as Error).message}`);
          return NextResponse.json(
            icebergError(503, 'ServiceUnavailable', 'no se pudo resolver la política de esta tabla; no se entrega credencial'),
            { status: 503 },
          );
        }
      }

      const vend = dsId
        ? await vendCredential({
            principal: auth.principal,
            workspaceId,
            datasetId: dsId,
            // ⭐ `auto`: el modo lo decide el PRIVILEGIO del que pregunta, no la
            // operación. `loadTable` es la ÚNICA vía por la que un escritor puede
            // recibir credencial —la spec de Iceberg REST no tiene forma de
            // declarar intención de escritura— así que pedir `read` aquí, como se
            // hacía, dejaba a todos los motores sin poder escribir por la puerta:
            // un `INSERT` moría con 403 al cerrar el Parquet, DESPUÉS de que la
            // puerta hubiera autorizado. Ver `VendMode` en credential-vending.ts.
            mode: 'auto',
            location,
            engine: req.headers.get('user-agent'),
            requestId: req.headers.get('x-request-id'),
          })
        : { allowed: false as const, reason: 'unknown-table' as const };
      await flushAccessEvents().catch(() => {});
      if (!vend.allowed || !vend.credential) {
        return NextResponse.json(
          icebergError(502, 'ServiceUnavailable',
            `no se pudo entregar credencial para esta tabla (${vend.reason ?? 'desconocido'})`),
          { status: 502 },
        );
      }
      const cred = vend.credential;
      return NextResponse.json(withVendedCredential(cuerpo, location, cred), { status: res.status });
    } catch (e) {
      return NextResponse.json(
        icebergError(502, 'ServiceUnavailable', `no se pudo acuñar la credencial: ${(e as Error).message}`),
        { status: 502 },
      );
    }
  }

  return new NextResponse(text, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
}

type Ctx = { params: Promise<{ path: string[] }> };
const run = async (req: NextRequest, ctx: Ctx) => handle(req, (await ctx.params).path ?? []);

export const GET = run;
export const POST = run;
export const DELETE = run;
export const HEAD = run;
