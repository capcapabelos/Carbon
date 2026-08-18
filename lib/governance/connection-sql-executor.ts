// ═══════════════════════════════════════════════════════════════════
// lib/governance/connection-sql-executor.ts
//
// ⭐⭐ C·2 · LA PUERTA DE LA GRAMÁTICA DE CONEXIONES: parsea, autoriza, escribe.
//
// Mismo reparto que `grant-sql-executor.ts` — el parser es puro y esto hace la I/O — y,
// sobre todo, **la misma autorización que todo lo demás**: `decidePrivilege` sobre la
// cadena real. Una gramática nueva que trajera su propio criterio sería un segundo plano
// de permisos, que es exactamente lo que este repositorio lleva evitando desde el primer
// día.
//
// ── ⚠️ POR QUÉ ESTO EXISTE EN C·2 Y NO SE DEJA PARA DESPUÉS ─────────
// Una gramática que se reconoce y no hace nada es SQL que aparenta funcionar. La regla
// de la casa ya lo dice para los privilegios —«admitir SQL que aparenta proteger es peor
// que no admitirlo»— y vale igual aquí: si `CREATE CONNECTION` contestara «reconocida,
// pendiente», el usuario creería que su conexión existe.
//
// ── ⛔ LO QUE ESTE MÓDULO NO HACE, Y ES DELIBERADO ──────────────────
// **No toca el secreto.** Guarda una referencia a `user_credentials` y comprueba que
// exista y sea del inquilino. Emitir la credencial —con TTL y ámbito— es C·3, y vive en
// la cara. Aquí no hay ni un `select` de `encrypted_data`.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { parseConexion, esErrorDeConexion } from './connection-sql';
import { decidePrivilege, type PrincipalRef } from './privilege';
import { loadGrantsForPrincipal } from './privilege-queries';
import { resolveSecurableChain } from './policy-queries';
import type { SecurableRef } from './policy';

export interface ResultadoConexion {
  ok: boolean;
  filas?: Array<Record<string, unknown>>;
  error?: string;
  sentencia?: string;
}

const falla = (error: string): ResultadoConexion => ({ ok: false, error });

/** ⭐ La puerta entera: parsea, autoriza, escribe. */
export async function ejecutarConexion(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string },
): Promise<ResultadoConexion> {
  const s = parseConexion(sql);
  if (esErrorDeConexion(s)) return falla(s.motivo);

  const { principal, workspaceId } = ctx;
  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  const wsChain: SecurableRef[] = [{ kind: 'workspace', id: workspaceId }];

  switch (s.tipo) {
    // ── LECTURA ──────────────────────────────────────────────────────
    case 'show-connections': {
      // ⚠️ Se listan sólo las que se pueden USAR, no todas las del inquilino: un listado
      // que enseña lo que no se puede tocar es una filtración de la topología del cliente
      // (a qué sistemas se conecta) aunque nunca devuelva un dato.
      const { data, error } = await supabaseAdmin
        .from('connections')
        .select('id, name, type, host, port, database, description, created_at')
        .eq('workspace_id', workspaceId).is('deleted_at', null).order('name');
      if (error) return falla(error.message);

      const visibles: Array<Record<string, unknown>> = [];
      for (const c of data ?? []) {
        const chain = [...wsChain, { kind: 'connection' as const, id: c.id as string }];
        if (decidePrivilege(chain, grants, 'CONNECTION_USE').allowed) {
          const { id: _id, ...resto } = c as Record<string, unknown>;
          visibles.push(resto);
        }
      }
      return { ok: true, filas: visibles, sentencia: s.tipo };
    }

    // ── CREAR ────────────────────────────────────────────────────────
    case 'create-connection': {
      const d = decidePrivilege(wsChain, grants, 'CONNECTION_CREATE');
      if (!d.allowed) {
        return falla(
          'no puedes crear conexiones en este workspace — falta CONNECTION_CREATE. ' +
          'Traer un sistema externo al inquilino es una decisión propia: no se hereda de ' +
          'administrar contenido.',
        );
      }

      // La credencial: tiene que existir Y ser de este inquilino. Sin la segunda
      // comprobación, un id ajeno enlazaría una credencial de otro cliente.
      const { data: cred, error: eCred } = await supabaseAdmin
        .from('user_credentials').select('id, workspace_id')
        .eq('id', s.credential).maybeSingle();
      if (eCred) return falla(eCred.message);
      if (!cred || (cred.workspace_id && cred.workspace_id !== workspaceId)) {
        return falla(
          `la credencial «${s.credential}» no existe en este workspace. ` +
          'Guárdala primero: la sentencia sólo la REFERENCIA, nunca la contiene.',
        );
      }

      const { error } = await supabaseAdmin.from('connections').insert({
        workspace_id: workspaceId,
        name: s.nombre,
        type: s.tipoDeConexion.toLowerCase(),
        host: s.host,
        port: s.port,
        database: s.database,
        credential_id: cred.id,
        created_by: principal.id,
      });
      if (error) {
        // 23505 = nombre repetido. El motivo genérico de Postgres no dice qué hacer.
        if ((error as { code?: string }).code === '23505') {
          return falla(`ya existe una conexión llamada «${s.nombre}» en este workspace.`);
        }
        return falla(error.message);
      }
      return { ok: true, filas: [{ connection: s.nombre, created: true }], sentencia: s.tipo };
    }

    // ── BORRAR ───────────────────────────────────────────────────────
    case 'drop-connection': {
      const { data: cn, error: eSel } = await supabaseAdmin
        .from('connections').select('id')
        .eq('workspace_id', workspaceId).eq('name', s.nombre).is('deleted_at', null).maybeSingle();
      if (eSel) return falla(eSel.message);
      if (!cn) {
        // ⚠️ `IF EXISTS` no es un permiso: sólo cambia si la ausencia es un error.
        if (s.siExiste) return { ok: true, filas: [{ connection: s.nombre, dropped: false }], sentencia: s.tipo };
        return falla(`no existe una conexión llamada «${s.nombre}» en este workspace.`);
      }

      // ⭐ Borrar se autoriza sobre LA CONEXIÓN, no sobre el workspace: quien puede crear
      // no tiene por qué poder retirar la de otro.
      const chain = await resolveSecurableChain('connection', cn.id as string) as SecurableRef[];
      const d = decidePrivilege(chain, grants, 'CONNECTION_MANAGE_ACCESS');
      if (!d.allowed) {
        return falla(`no puedes retirar la conexión «${s.nombre}» — falta CONNECTION_MANAGE_ACCESS sobre ella.`);
      }

      // Soft-delete: una conexión retirada sigue explicando de dónde vino lo que ya se
      // copió. Borrarla de verdad dejaría datasets sin origen que nadie pueda rastrear.
      const { error } = await supabaseAdmin
        .from('connections').update({ deleted_at: new Date().toISOString() }).eq('id', cn.id);
      if (error) return falla(error.message);
      return { ok: true, filas: [{ connection: s.nombre, dropped: true }], sentencia: s.tipo };
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ C·4 · LA INTROSPECCIÓN — mirar el origen antes de copiar.
//
// ── POR QUÉ LA CONTESTA LA PUERTA Y NO EL CATÁLOGO ──────────────────
// La cara habla **Iceberg REST**, que no tiene el concepto de tabla JDBC. Exponer el
// origen como catálogo de Gravitino haría que Spark lo viera **saltándose la cara**, y
// con ella el punto de aplicación. Así que la contesta la puerta, que es donde ya está
// la autoridad.
//
// ⚠️ Esto es METADATA, no datos. Es la mitad «federada» del diseño —mirar antes de
// copiar— y no contradice la decisión del 08-11 de copiar en vez de federar: lo que no
// se hace es CONSULTAR los datos en origen.
//
// ── ⭐ Y NO TOCA EL SECRETO ─────────────────────────────────────────
// La credencial no pasa por aquí: viaja como una REFERENCIA en las opciones de la vista,
// y `CarbonJdbcConnectionProvider` la canjea contra la cara en el instante de conectar.
//
// ── ⛔⛔⛔ O·2 · POR QUÉ ESTO YA NO SE CONECTA DESDE LA PUERTA ───────
//
// La primera versión abría un `pg.Client` aquí mismo. El comentario que la defendía
// decía: *«C·4 sigue conectándose desde la puerta, y ahí es correcto: eso es NAVEGAR
// metadata sin motor»*. **Medido el 2026-08-17, y era falso**: sobre la MISMA conexión
// que federa, copia y hace `LIKE` sin un fallo, la introspección daba
// `timeout expired` a los 11 s — porque el origen vive en un Cloud SQL de **IP
// privada** que el clúster alcanza y la puerta no. Y en producción la puerta corre en
// Vercel, así que no era una peculiaridad del entorno de pruebas.
//
// ⇒ **Un solo camino de red hacia el origen**, el mismo por el que van las filas. Es
// literalmente el argumento con el que C·5 se llevó el `DESCRIBE` al motor, aplicado
// al caso que entonces se dejó fuera. Si la vista se crea, la navegación funciona;
// antes podían discrepar, y discrepaban.
//
// ⭐ Y no hace falta ninguna pieza nueva: el catálogo del origen se pide con la MISMA
// primitiva, poniendo la consulta de sistema como `dbtable`. Una subconsulta en
// `dbtable` la ejecuta **PostgreSQL**, no Spark — así que esto sigue siendo «preguntarle
// al origen por su metadata», sólo que por el cable que sí existe.
//
// ⛔ Y **no se deja el camino viejo de reserva.** Un fallback haría que la misma
// sentencia respondiera por dos redes distintas según el origen, y que el fallo
// dependiera del entorno — que es exactamente lo que costó medir esto.
// ═══════════════════════════════════════════════════════════════════

import { puedeSerIntrospeccion, type IntrospeccionDeConexion } from './connection-sql';
import { vendConnectionCredential } from './connection-credential';
// ⚠️ `q` se importa RENOMBRADO: la función de abajo ya usa `q` para la sentencia
// entendida, y dos `q` en el mismo fichero es cómo se cita un identificador donde se
// quería una consulta.
import {
  fontaneria, sentenciaDeVista, nombreDeVista, q as qIdent, type ContextoDeMotor,
} from './jdbc-vista';

/** `null` = ni siquiera tiene la forma · `noEsConexion` = la tiene, pero no hay tal conexión. */
export type ResultadoIntrospeccion =
  | { noEsConexion: true }
  | ResultadoConexion;

/**
 * ⭐ Las consultas de catálogo del ORIGEN, como `dbtable`.
 *
 * Van aquí y no interpoladas en el flujo por el mismo motivo que las gramáticas se
 * declaran: son la superficie de lo que la puerta le pregunta al sistema del cliente, y
 * tiene que poder leerse de un vistazo.
 *
 * ⚠️ El alias final (`AS x`) **no es decorativo**: `dbtable` se incrusta en un `FROM`,
 * así que una subconsulta sin alias es un error de sintaxis de PostgreSQL.
 */
const CATALOGO_DEL_ORIGEN = {
  /** Los esquemas del cliente, sin las tripas de Postgres. */
  esquemas:
    `(SELECT nspname AS schema FROM pg_namespace ` +
    `WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast') ` +
    `AND nspname NOT LIKE 'pg\\_temp\\_%' AND nspname NOT LIKE 'pg\\_toast\\_temp\\_%' ` +
    `ORDER BY 1) AS carbon_esquemas`,
  /** Las tablas de UN esquema. El nombre del esquema va como literal, ver `litPg`. */
  tablas: (esquema: string): string =>
    `(SELECT table_name AS table, table_type AS type FROM information_schema.tables ` +
    `WHERE table_schema = ${litPg(esquema)} ORDER BY 1) AS carbon_tablas`,
};

/**
 * ⛔ Un literal para el SQL que ejecuta **el origen**.
 *
 * El esquema lo escribe el usuario, así que aquí sí hay un valor de fuera dentro de una
 * sentencia. No se puede parametrizar —`dbtable` es una cadena que viaja en una opción,
 * no una consulta preparada— así que se cita, y el reconocedor ya ha exigido antes que
 * sea un identificador (`[A-Za-z_]\w*`), lo que deja esto como segunda barrera y no
 * como la única.
 */
function litPg(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

export async function ejecutarIntrospeccion(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string; token: string; faceUrl: string },
): Promise<ResultadoIntrospeccion | null> {
  const q: IntrospeccionDeConexion | null = puedeSerIntrospeccion(sql);
  if (!q) return null;

  // ⭐ La desambiguación: si no hay conexión con ese nombre, esto NO es nuestro y la
  // ruta debe seguir hasta la gramática de catálogo. Devolver un error aquí le quitaría
  // `SHOW TABLES IN main` al warehouse.
  const { data: existe } = await supabaseAdmin
    .from('connections').select('id')
    .eq('workspace_id', ctx.workspaceId).eq('name', q.conexion).is('deleted_at', null).maybeSingle();
  if (!existe) return { noEsConexion: true };

  // A partir de aquí SÍ es nuestro: autoriza y falla con motivo si no puede.
  //
  // ⭐ El vending sigue haciendo aquí sus dos trabajos, y ninguno cambió: comprueba
  // `CONNECTION_USE` **antes** de tocar el motor, y devuelve el destino para componer la
  // URL. Lo que ya no hace nadie es abrir un socket desde este proceso.
  const cred = await vendConnectionCredential(q.conexion, { ...ctx, surface: 'sql-editor.introspeccion' });
  if (!cred.ok) return falla(cred.motivo);

  const motor: ContextoDeMotor = {
    workspaceId: ctx.workspaceId, userId: ctx.principal.id,
    faceUrl: ctx.faceUrl, token: ctx.token,
  };
  const vista = nombreDeVista('c4_cat');
  const dbtable = q.tipo === 'show-schemas-in'
    ? CATALOGO_DEL_ORIGEN.esquemas
    : CATALOGO_DEL_ORIGEN.tablas(q.schema!);

  try {
    await fontaneria(
      sentenciaDeVista({ nombre: vista, conexion: q.conexion, dbtable, destino: cred.destino }, motor),
      motor,
    );
    // ⚠️ El puente devuelve FILAS POSICIONALES, no objetos: los nombres de columna se
    // ponen aquí, y son los que la subconsulta declara. Devolver `v[0]` a secas dejaría
    // al SQL Editor pintando una columna sin cabecera.
    const filas = await fontaneria(`SELECT * FROM ${qIdent(vista)}`, motor);
    return {
      ok: true,
      filas: q.tipo === 'show-schemas-in'
        ? filas.map((v) => ({ schema: String(v[0] ?? '') }))
        : filas.map((v) => ({ table: String(v[0] ?? ''), type: String(v[1] ?? '') })),
      sentencia: q.tipo,
    };
  } catch (e) {
    // ⚠️ El error del ORIGEN se pasa tal cual, acotado: es del sistema del cliente y
    // decir «no se pudo» a secas obligaría a adivinar si es red, credencial o permiso.
    // ⭐ No puede filtrar el secreto: nunca estuvo en el texto de la consulta.
    return falla(`el origen «${q.conexion}» no respondió: ${(e as Error).message.slice(0, 200)}`);
  }
}
