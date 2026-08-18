// app/api/sql-editor/execute/route.ts
/**
 * SQL Editor Execute API — la superficie HTTP del SQL Editor.
 *
 * POST /api/sql-editor/execute · Body: { query, mode, connectionId? }
 *
 * ⭐ M5 · N2 — EL SUJETO SALE DE LA SESIÓN. Hasta aquí, `userId` llegaba en el CUERPO
 * y esta route no tenía ni una llamada de autenticación: Clerk garantizaba que hubiera
 * sesión, pero la identidad con la que se resolvía el catálogo era la que el cliente
 * escribiera. El `userId` del body se sigue aceptando por compatibilidad y **se
 * verifica**: si no casa con la sesión, 403 — fallar ruidoso, no ignorarlo en silencio.
 *
 * Es una SUPERFICIE, no un cerebro: reconoce qué le han pedido y se lo pasa a quien
 * corresponde. Toda la semántica vive fuera, y cada pieza en su dueño:
 *
 *   · comando de CATÁLOGO  → `lib/warehouse/catalog-sql/` (gramática + handlers).
 *                            Lo contesta INDEX. El motor no sabe de quién es cada
 *                            tabla, así que no puede contestar esto (M3).
 *   · consulta o DML       → `runQuery` (Junction). La puerta resuelve catálogo,
 *                            tenencia, gobernanza y motor (F4a/F4b).
 *   · modo EXTERNAL        → la BD conectada del usuario, con sus credenciales.
 *
 * ⚠️ El docblock que había aquí describía un traductor de nombres a operadores JSONB
 * sobre `dataset_rows` — retirado en julio de 2026 con el plano de datos PG. Describir
 * un sistema que ya no existe es la fuente nº1 de confusión de este repo; por eso se
 * reescribe en el mismo commit que lo cambia, no en «una pasada de limpieza».
 *
 * @module app/api/sql-editor/execute/route
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { extractDmlTarget } from '@/lib/warehouse/query/sql-parse';
import { runQuery, QueryRejectedError, classifyForRouting, planManda } from '@/lib/compute/junction';
import {
  HEADER_IDEMPOTENCY_KEY,
  isValidIdempotencyKey,
  fingerprintJsonBody,
  lookupIdempotency,
  recordIdempotencyResponse,
  tagIdempotencyStatus,
} from '@/lib/sdk/idempotency';
// ── LA GRAMÁTICA DE CATÁLOGO (M3) ────────────────────────────────────────────
// F1 · `information_schema.columns` deja de ejecutarse como SQL contra el Postgres de
//      Index: se reconoce contra una gramática declarada y se evalúa en proceso.
// F0 · los reconocedores salen de esta route —donde eran privados y por tanto NO
//      MEDIBLES— a `lib/warehouse/catalog-sql/`. La route los CONSUME y el harness de
//      conformidad los MIDE: el mismo código, no dos.
// F3 · dejan de ser reconocedores sueltos: la gramática se DECLARA como datos
//      (`grammar.ts`) —comandos, formas, parámetros, `output` y versión— con un matcher
//      único; y los HANDLERS se van con ella (`handlers.ts`), porque una superficie HTTP
//      no es dueña de la semántica del catálogo. Lo que huele a catálogo y no casa se
//      RECHAZA declarando el motivo; no cae al motor, que contestaría con identidades
//      físicas de todos los tenants.
import { principalDeSesion } from '@/lib/warehouse/catalog-sql/principal';
import { reconocerCatalogo } from '@/lib/warehouse/catalog-sql/grammar';
import { esGobernanza } from '@/lib/governance/grant-sql';
import { esGramaticaDeConexion } from '@/lib/governance/connection-sql';
import { ejecutarConexion, ejecutarIntrospeccion } from '@/lib/governance/connection-sql-executor';
import { esGramaticaDeBaseForanea } from '@/lib/governance/foreign-database-sql';
import { ejecutarBaseForanea } from '@/lib/governance/foreign-database-executor';
import { ejecutarCopia } from '@/lib/governance/copy-sql-executor';
import { ejecutarFederado } from '@/lib/governance/federation-executor';
import { firmarToken } from '@/lib/compute/engines/spark';
import { sujetoDeSesion } from '@/lib/governance/sujeto';
import { ejecutarGobernanza } from '@/lib/governance/grant-sql-executor';
import { evaluarInfoSchema } from '@/lib/warehouse/catalog-sql/information-schema';
import { quitarComentarios as stripSqlComments } from '@/lib/warehouse/catalog-sql/tokens';
import {
  handleRenameDataset, handleCreateView, handleDropView, handleDescribe, handleShow,
  buildInfoSchemaRows,
} from '@/lib/warehouse/catalog-sql/handlers';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 5000;

/**
 * Append LIMIT if not already present.
 */
function ensureLimit(sql: string, limit: number): string {
  const upper = sql.trim().toUpperCase();
  if (upper.includes('LIMIT')) return sql;
  // Remove trailing semicolon, add LIMIT, re-add semicolon
  const clean = sql.trim().replace(/;\s*$/, '');
  return `${clean} LIMIT ${limit}`;
}

// ============================================================================
// EXTERNAL MODE: Execute against user's connected database
// ============================================================================

async function executeExternal(
  userId: string,
  connectionId: string,
  query: string,
  limit: number,
): Promise<{ success: boolean; data?: any[]; error?: string; meta?: any }> {

  // 1. Fetch credential
  const { data: cred, error: credErr } = await supabaseAdmin
    .from('user_credentials')
    .select('*')
    .eq('id', connectionId)
    .eq('created_by', userId)
    .single();

  if (credErr || !cred) {
    return { success: false, error: 'Connection not found or access denied' };
  }

  const service = cred.service?.toLowerCase() || '';

  // 2. Route to the appropriate executor endpoint
  // We call the integrations execute endpoint which already handles all DB types
  try {
    const execResp = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/integrations/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        credentialId: connectionId,
        service,
        operation: 'executeQuery',
        params: { query: ensureLimit(query, limit) },
      }),
    });

    if (!execResp.ok) {
      const err = await execResp.json().catch(() => ({ error: 'Execution failed' }));
      return { success: false, error: err.error || `${service} query failed` };
    }

    const result = await execResp.json();
    return {
      success: true,
      data: Array.isArray(result.data) ? result.data : [],
      meta: result.meta,
    };
  } catch (err: any) {
    return { success: false, error: `External execution failed: ${err.message}` };
  }
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  const start = Date.now();

  try {
    const body = await request.json();
    const { userId: userIdDelBody, query, mode, connectionId, limit: userLimit } = body;

    // ── EL SUJETO, de la sesión ────────────────────────────────────────────────
    const sujeto = await principalDeSesion();
    if (!sujeto.ok) return sujeto.response;
    const { principal } = sujeto;
    const userId = principal.userId;

    // Compatibilidad con los clientes que aún mandan `userId`: se ACEPTA y se
    // CONTRASTA. Un desajuste no se ignora — sería exactamente la suplantación que
    // esto cierra —, se rechaza con su motivo.
    if (userIdDelBody && userIdDelBody !== userId) {
      return NextResponse.json(
        { success: false, error: 'principal_mismatch: el `userId` del cuerpo no es el de la sesión.' },
        { status: 403 },
      );
    }

    if (!query) {
      return NextResponse.json({ success: false, error: 'query is required' }, { status: 400 });
    }

    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return NextResponse.json({ success: false, error: 'Empty query' }, { status: 400 });
    }

    const limit = Math.min(Math.max(1, userLimit || DEFAULT_LIMIT), MAX_LIMIT);

    // ══════════════════════════════════════════════════════════════
    // MODE: EXTERNAL — proxy to user's connected database
    // ══════════════════════════════════════════════════════════════
    if (mode === 'external') {
      if (!connectionId) {
        return NextResponse.json({ success: false, error: 'connectionId is required for external mode' }, { status: 400 });
      }

      const result = await executeExternal(userId, connectionId, trimmedQuery, limit);
      const execTime = Date.now() - start;

      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error, executionTimeMs: execTime }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        data: result.data,
        totalRows: result.data?.length || 0,
        executionTimeMs: execTime,
        mode: 'external',
        meta: result.meta,
      });
    }

    // ══════════════════════════════════════════════════════════════
    // MODE: INTERNAL — SQL against user's datasets (default)
    // ══════════════════════════════════════════════════════════════

    // Comentarios SQL (`-- línea` / `/* bloque *​/`) fuera ANTES de clasificar y
    // ejecutar — así un query/DDL/DESCRIBE que empieza por un comentario (como
    // los bloques que pega el usuario) se reconoce, y un `FROM` dentro de un
    // comentario no se detecta como tabla. La versión con comentarios se usa
    // solo en el modo external (la BD del usuario los maneja).
    const internalQuery = stripSqlComments(trimmedQuery).trim();

    // ── ⭐⭐⭐ G·6·4 · EL CARRIL DE GOBERNANZA — antes que nada ────────────────
    //
    // `GRANT`, `REVOKE`, `CREATE ROLE` y `SHOW ROLES` son operaciones de GOBIERNO, no de
    // datos. Si llegaran al motor escribirían permisos en el catálogo — un segundo plano
    // de autorización que Index no conoce, y la divergencia que este repositorio lleva
    // evitando desde el primer día.
    //
    // Hoy se rechazan **por accidente**: el clasificador de enrutado ya lista `GRANT` y
    // `REVOKE` como escritura y `SHOW` como lectura, así que van al motor por el carril
    // equivocado y contestan `plan-failed`, `unresolved-table` (¡interpreta el rol como
    // una tabla!) o `no-tables`. Mensajes que mandan a buscar una tabla que nunca existió.
    //
    // ⚠️ Va ANTES de la gramática de catálogo porque comparten prefijo (`SHOW`): si
    // aquélla mirase primero, `SHOW ROLES` caería en su reconocedor de objetos.
    //
    // ⭐ Y la autorización es la MISMA que la de la API: `decideGrantAuthority` sobre la
    // cadena del objeto, `assertGrantable` para el vocabulario, catalog_role dedicado como
    // destino. **Escribirlo en SQL no lo hace más permitido** — si lo hiciera, el editor
    // sería la forma de saltarse la puerta.
    if (esGobernanza(internalQuery)) {
      const r = await ejecutarGobernanza(internalQuery, {
        // ⭐ El sujeto sale del MISMO sitio que en `/api/governance` desde el 08-16.
        // Antes eran dos caminos que llegaban al mismo string por rutas distintas; que
        // coincidieran era una casualidad que nadie vigilaba.
        principal: sujetoDeSesion(userId),
        workspaceId: principal.workspaceId,
      });
      const execTime = Date.now() - start;
      if (!r.ok) {
        return NextResponse.json(
          { success: false, error: r.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true, data: r.filas, totalRows: r.filas.length,
        executionTimeMs: execTime, mode: 'internal', ddl: r.sentencia,
      });
    }

    // ── ⭐⭐ C·2 · LA GRAMÁTICA DE CONEXIONES ─────────────────────────────────
    //
    // `CREATE CONNECTION` / `DROP CONNECTION` / `SHOW CONNECTIONS`. Declarar de dónde
    // vienen los datos es un acto del CATÁLOGO, no de los datos: no necesita plan, ni
    // ledger, ni compensación. La contesta Index.
    //
    // ⚠️ EL ORDEN ES UN REQUISITO, no un detalle de estilo — es la lección de G·6·5:
    // esta gramática comparte el prefijo `SHOW` con la de catálogo, así que si aquélla
    // mirase primero, `SHOW CONNECTIONS` caería en su reconocedor de objetos y el
    // usuario vería un error sobre una tabla que nunca escribió.
    // `connection-sql.test.ts` rompe si alguien reordena estos bloques.
    //
    // ⭐ Y autoriza con `decidePrivilege` sobre la cadena real, igual que todo lo demás:
    // una gramática nueva con criterio propio sería un segundo plano de permisos.
    if (esGramaticaDeConexion(internalQuery)) {
      const r = await ejecutarConexion(internalQuery, {
        principal: sujetoDeSesion(userId),
        workspaceId: principal.workspaceId,
      });
      const execTime = Date.now() - start;
      if (!r.ok) {
        return NextResponse.json(
          { success: false, error: r.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true, data: r.filas ?? [], totalRows: (r.filas ?? []).length,
        executionTimeMs: execTime, mode: 'internal', ddl: r.sentencia,
      });
    }

    // ── ⭐⭐⭐ FD·1 · LA BASE FORÁNEA ──────────────────────────────────────────
    //
    // `CREATE FOREIGN DATABASE` / `DROP FOREIGN DATABASE` / `SHOW FOREIGN DATABASES`.
    //
    // ⭐ A diferencia de C·4, C·5 y F·1, esta gramática **NO es ambigua**: no comparte
    // forma con nada del Warehouse, así que se reconoce por el TEXTO y no hay que ir a
    // preguntarle a la base si un nombre existe. Por eso puede `return` en seco.
    //
    // ⚠️ Va antes que la introspección por la misma razón de orden que C·2: comparte el
    // prefijo `SHOW`, y si el reconocedor de conexiones mirase primero,
    // `SHOW FOREIGN DATABASES` no le casaría y caería al catálogo con un error sobre una
    // tabla que nadie escribió.
    if (esGramaticaDeBaseForanea(internalQuery)) {
      const r = await ejecutarBaseForanea(internalQuery, {
        principal: sujetoDeSesion(userId),
        workspaceId: principal.workspaceId,
      });
      const execTime = Date.now() - start;
      if (!r.ok) {
        return NextResponse.json(
          { success: false, error: r.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true, data: r.filas ?? [], totalRows: (r.filas ?? []).length,
        executionTimeMs: execTime, mode: 'internal', ddl: r.sentencia,
      });
    }

    // ── ⭐⭐ C·4 · LA INTROSPECCIÓN de un origen externo ───────────────────────
    //
    // `SHOW SCHEMAS IN <conexión>` · `SHOW TABLES IN <conexión>.<schema>`.
    //
    // ⚠️⚠️ ESTAS FORMAS SON AMBIGUAS: la gramática de catálogo ya reclama `SHOW TABLES
    // IN <schema>` para el warehouse. La desambiguación **no es sintáctica, es de
    // EXISTENCIA** — si no hay una conexión con ese nombre, `ejecutarIntrospeccion`
    // devuelve `noEsConexion` y el flujo SIGUE hasta el catálogo, que era su dueño.
    //
    // ⇒ Por eso este bloque no puede `return` en el caso negativo: hacerlo le quitaría
    // `SHOW TABLES IN main` al warehouse. Hay test que lo fija.
    //
    // ⭐ O·2 · Y desde el 08-17 lleva `token` + `faceUrl`, como la copia y la
    // federación: la introspección ya no abre su propia red hacia el origen — se la pide
    // al MOTOR con la misma vista JDBC. Medido: contra un origen de IP privada, el
    // camino viejo daba `timeout expired` sobre la misma conexión que sí federaba.
    const introspeccion = await ejecutarIntrospeccion(internalQuery, {
      principal: sujetoDeSesion(userId),
      workspaceId: principal.workspaceId,
      token: firmarToken(principal.workspaceId, userId, process.env.SPARK_BRIDGE_JWT_SECRET ?? ''),
      faceUrl: process.env.CARBON_FACE_URL ?? new URL(request.url).origin,
    });
    if (introspeccion && !('noEsConexion' in introspeccion)) {
      const execTime = Date.now() - start;
      if (!introspeccion.ok) {
        return NextResponse.json(
          { success: false, error: introspeccion.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true, data: introspeccion.filas ?? [], totalRows: (introspeccion.filas ?? []).length,
        executionTimeMs: execTime, mode: 'internal', ddl: introspeccion.sentencia,
      });
    }

    // ── ⭐⭐⭐ F·1 · CONSULTAR SIN COPIAR ──────────────────────────────────────
    //
    // `SELECT … FROM <conexión>.<esquema>.<tabla>` — y el JOIN con tablas del
    // Warehouse en la misma sentencia, que es el caso que vale.
    //
    // ⚠️⚠️ VA ANTES QUE LA COPIA y ANTES QUE EL CATÁLOGO, y el orden es un requisito:
    // una copia empieza por `CREATE TABLE` y esto por `SELECT`/`WITH`, así que no
    // compiten — pero la gramática de catálogo sí reclamaría el `SELECT`, y entonces
    // la coordenada federada moriría como «tabla que no existe en tu Warehouse».
    //
    // ⭐ Y la desambiguación es de EXISTENCIA por tercera vez (C·4, C·5, F·1): si el
    // primer segmento no es una conexión declarada, devuelve `noEsFederado` y el flujo
    // SIGUE. En una puerta que habla el mismo dialecto que el motor no puede ser de
    // otra manera.
    const federado = await ejecutarFederado(internalQuery, {
      principal: sujetoDeSesion(userId),
      workspaceId: principal.workspaceId,
      token: firmarToken(principal.workspaceId, userId, process.env.SPARK_BRIDGE_JWT_SECRET ?? ''),
      faceUrl: process.env.CARBON_FACE_URL ?? new URL(request.url).origin,
    });
    if (federado && !('noEsFederado' in federado)) {
      const execTime = Date.now() - start;
      if (!federado.ok) {
        return NextResponse.json(
          { success: false, error: federado.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true,
        data: federado.resultado.rows ?? [],
        columns: federado.resultado.columns,
        totalRows: federado.resultado.totalRows ?? (federado.resultado.rows ?? []).length,
        executionTimeMs: execTime,
        mode: 'internal',
        // ⭐ Se DICE de dónde salió. Una lectura federada que se presenta igual que una
        // del warehouse esconde que los bytes son de otro sistema.
        federatedFrom: federado.origenes,
      });
    }

    // ── ⭐⭐⭐ C·5 · LA COPIA desde una conexión ────────────────────────────────
    //
    // `CREATE TABLE dst AS SELECT * FROM <conexión>.<esquema>.<tabla>`.
    //
    // ⚠️⚠️ MISMA AMBIGÜEDAD QUE C·4, y por eso va aquí y no antes: esa forma es
    // también un **CTAS legítimo del warehouse** (`… FROM main.default.ventas`). La
    // desambiguación es **de EXISTENCIA** — si no hay conexión con ese nombre,
    // `ejecutarCopia` devuelve `noEsConexion` y el flujo SIGUE hasta la gramática de
    // catálogo, que era su dueña. ⇒ este bloque tampoco puede `return` en el negativo.
    //
    // ⭐ El token que se le pasa es el MISMO que firma el puente: viaja en las opciones
    // de la vista JDBC para que el proveedor de Spark canjee la credencial contra la
    // cara **en el instante de conectar**. La contraseña del origen no entra aquí.
    const copia = await ejecutarCopia(internalQuery, {
      principal: sujetoDeSesion(userId),
      workspaceId: principal.workspaceId,
      token: firmarToken(principal.workspaceId, userId, process.env.SPARK_BRIDGE_JWT_SECRET ?? ''),
      faceUrl: process.env.CARBON_FACE_URL ?? new URL(request.url).origin,
    });
    if (copia && !('noEsConexion' in copia)) {
      const execTime = Date.now() - start;
      if (!copia.ok) {
        return NextResponse.json(
          { success: false, error: copia.error, executionTimeMs: execTime, mode: 'internal' },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true, data: copia.filas ?? [], totalRows: (copia.filas ?? []).length,
        executionTimeMs: execTime, mode: 'internal', ddl: copia.sentencia,
      });
    }

    // ── LA GRAMÁTICA DE CATÁLOGO — UN solo reconocedor ────────────────────────
    //
    // Aquí había una cadena de seis `if`s, cada uno llamando a su regex privada de
    // este módulo. Privada quiere decir **no medible**: para ejercitarla había que
    // copiarla, y un instrumento que mide una copia no mide el sistema (F0). Hoy la
    // gramática está DECLARADA como datos y la reconoce un matcher genérico (F3);
    // `npm run check:catalog-sql` mide **este mismo código**, no una copia.
    //
    // Lo que no case ninguna forma declarada y huela a catálogo se RECHAZA con su
    // motivo. No cae al motor: el motor sólo ve identidades físicas, así que
    // contestaría con las tablas de todos los tenants (H·B).
    const cmd = reconocerCatalogo(trimmedQuery);

    // Curated Warehouse DDL: `ALTER TABLE … RENAME TO …` — the ONE write
    // statement allowed. Renames the dataset + stamps the medallion tier from
    // the new name's prefix. Any OTHER write falls through to the read-only
    // gate below (still rejected). This is how a user opts a normal table into
    // the medallion from the SQL console (… RENAME TO bronze_ventas).
    if (cmd.tipo === 'rename') {
      const renames = cmd.lote;
      const rows: any[] = [];
      // Sequential — each ALTER is independent (like a real DB running a script).
      // On the first failure we stop and report it, noting what already applied.
      for (let i = 0; i < renames.length; i++) {
        const r = await handleRenameDataset(principal, renames[i].oldRef, renames[i].newTable);
        if (!r.success) {
          const execTime = Date.now() - start;
          const note = rows.length ? ` (${rows.length} statement(s) applied before this one)` : '';
          return NextResponse.json({
            success: false, error: `${r.error}${note}`, data: rows, executionTimeMs: execTime,
          }, { status: 400 });
        }
        rows.push(...r.data);
      }
      const execTime = Date.now() - start;
      return NextResponse.json({
        success: true, data: rows, totalRows: rows.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'rename',
      });
    }

    // Curated Warehouse DDL: CREATE [OR REPLACE] VIEW … AS SELECT — persiste una
    // VISTA como objeto del catálogo (fila `datasets` con `view_definition`). Debe
    // interceptarse ANTES del gate read-only (CREATE es un write). El `ddl` en la
    // respuesta dispara `warehouse:changed` en el cliente para refrescar el árbol.
    if (cmd.tipo === 'create_view') {
      const r = await handleCreateView(principal, cmd.parsed);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'create_view',
      });
    }

    // Curated Warehouse DDL: DROP VIEW [IF EXISTS] — borra la fila-vista.
    if (cmd.tipo === 'drop_view') {
      const r = await handleDropView(principal, cmd.parsed);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'drop_view',
      });
    }

    // Curated metadata command: DESCRIBE [TABLE|EXTENDED] / DESCRIBE HISTORY —
    // answered from the metadata plane (schema/tier/row_count + ledger), not run
    // as SQL. Anything else falls through to the query engine below.
    if (cmd.tipo === 'describe') {
      const r = await handleDescribe(principal, cmd.parsed);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', describe: cmd.parsed.kind,
      });
    }

    // Curated discovery command: SHOW SCHEMAS/TABLES/TABLE EXTENDED [IN …] [LIKE …]
    // — answered from the metadata plane. (information_schema.columns is handled
    // in the SELECT path below, since it's a queryable virtual table.)
    if (cmd.tipo === 'show') {
      const r = await handleShow(principal, cmd.parsed);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', show: cmd.parsed.kind,
      });
    }

    // Comando de catálogo: `information_schema.columns` (M3 · F1). Es una PREGUNTA
    // AL CATÁLOGO, así que la contesta Index — igual que SHOW y DESCRIBE, y por el
    // mismo motivo (el motor no sabe quién pregunta). Se reconoce sobre TOKENS, no
    // sobre texto: un `SELECT 'information_schema.columns' … FROM ventas` es una
    // lectura normal y ya no cae aquí.
    //
    // ⚠️ Lo que se ha ido es la EJECUCIÓN: antes esta rama le mandaba el SQL del
    // usuario a `executeReadOnlyQuery` (el Postgres de Index, rol `postgres`) con un
    // guard que sólo miraba posiciones de tabla. Ver H·A en carbon-sql-m3-approach.md.
    // M5 · N5 · un `alMotor` NO es un rechazo: es una forma que contesta el motor
    // (cruzar `information_schema` con tablas reales). Sigue al camino de lectura, y
    // allí la relación de metadata viaja como CTE literal — ver `inline-relation.ts`.
    if (cmd.tipo === 'rechazado' && !cmd.alMotor) {
      return NextResponse.json(
        { success: false, error: cmd.error, executionTimeMs: Date.now() - start },
        { status: 400 },
      );
    }
    if (cmd.tipo === 'info_schema') {
      const filas = await buildInfoSchemaRows(principal, cmd.relacion);
      const data = evaluarInfoSchema(cmd.consulta, filas, limit);
      return NextResponse.json({
        success: true, data, totalRows: data.length,
        executionTimeMs: Date.now() - start, mode: 'internal', infoSchema: true,
      });
    }

    // ══════════════════════════════════════════════════════════════
    // DML GOBERNADO (Junction · F4b, 2026-07-29)
    // ══════════════════════════════════════════════════════════════
    // La superficie DECLARA el destino; la puerta lo autoriza contra el catálogo
    // del principal y su tenencia; el motor lo IMPONE (duck-server rechaza con
    // 403 si el DML escribe otra tabla). Sigue apagado salvo que el dataset
    // destino tenga `sql-editor.dml` flipeado a iceberg_native — el mismo canary
    // por dataset que gobierna al resto de escritores.
    //
    // `isReadOnly` NO es el punto de control (F4a ya lo degradó a hint): quien
    // clasifica para enrutar es `classifyForRouting`, que mira a profundidad de
    // paréntesis 0 y por eso ve el `WITH … INSERT`.
    const esEscritura = classifyForRouting(internalQuery) === 'write';

    // ⭐⭐⭐ P·4 · EL PLAN DEJA DE SER SUPLENTE Y PASA A SER LA FUENTE.
    //
    // Aquí el destino se sacaba SIEMPRE con `extractDmlTarget` y sólo si la regex fallaba
    // entraba el plan (`dmlTarget ?? undefined` más abajo). Es decir: el mecanismo nuevo
    // existía, estaba medido y encendido en producción (`planManda: true`)… y **cedía el
    // paso al viejo cada vez que el viejo acertaba**. Un paradigma que sólo actúa cuando
    // el otro falla no está asentado: está de guardia.
    //
    // ⇒ Con `PLAN_MANDA` encendido, el destino lo da el PLAN y sólo el plan. La lista de
    // cinco verbos no vuelve a decidir nada — y con ella se van sus dos lagunas medidas:
    // `ALTER TABLE … ADD COLUMN` y `INSERT OVERWRITE` (que ni siquiera es DDL: no lleva
    // la palabra `INTO`).
    //
    // ⚠️ La regex **no se borra**: sigue siendo el camino cuando `PLAN_MANDA` está
    // apagado, que es el estado de los despliegues locales. Retirarla del todo es otra
    // decisión, y exige que la bandera no se pueda apagar.
    //
    // ⚠️ Y esto NO retira `locateDmlCommand`: `qualifyWriteTarget` la sigue necesitando
    // para REESCRIBIR el nombre por su FQN física — saber DÓNDE está el nombre en la
    // cadena es manipulación de texto por naturaleza, y ningún plan te lo dice. Son dos
    // usos distintos de la misma pieza, y sólo uno era legacy.
    const dmlTarget = esEscritura && !planManda()
      ? extractDmlTarget(stripSqlComments(internalQuery))
      : null;

    // ⭐⭐⭐ P·4 · EL DESTINO YA NO TIENE QUE SALIR DEL TEXTO.
    //
    // `extractDmlTarget` se apoya en una lista de cinco verbos escrita a mano
    // (`INSERT INTO · UPDATE · DELETE FROM · MERGE INTO · CREATE TABLE`). Medido en
    // P·1 contra el motor real: **28 de 28 formas planifican**, así que esa lista no
    // limitaba el lenguaje — nos limitaba a nosotros. Y su fallo culpaba al usuario:
    // «tu sentencia no declara un destino reconocible», cuando lo declaraba
    // perfectamente y quien no sabía leerlo éramos nosotros.
    //
    // Los dos que caían por la misma laguna: `ALTER TABLE … ADD COLUMN`, y
    // `INSERT OVERWRITE` — que ni siquiera es DDL: simplemente no lleva la palabra
    // `INTO`.
    //
    // ⇒ Con `PLAN_MANDA` encendido, Junction le pregunta el destino al PLAN del motor
    // (`destinoDelPlan`), que no tiene lista de verbos: tiene el árbol que va a
    // ejecutar. Aquí sólo se deja de cortar el paso. Y si no hay destino ni el plan
    // sabe darlo, Junction **falla cerrado** — el rechazo no desaparece, se mueve a
    // donde hay información para darlo bien.
    if (esEscritura && (dmlTarget || planManda())) {
      // ⭐⭐ W3·d · IDEMPOTENCIA DEL DML — se REUSA el mecanismo del SDK, no se
      // inventa otro.
      //
      // ── EL CASO QUE CUBRE, Y ESTÁ MEDIDO ──────────────────────────────────
      // El adaptador de Spark corta a los 45 s (`wait_timeout_s`) y devuelve *«la
      // query no terminó dentro del tiempo de espera»*. El usuario ve un error… y la
      // sentencia **puede haber terminado después**. Si reintenta —o si hace doble
      // clic en «ejecutar»— escribe dos veces. Un `DELETE` ejecutado dos veces suele
      // ser inocuo; un `MERGE` o un `UPDATE` acumulativo, no.
      //
      // ── POR QUÉ AQUÍ Y NO EN LA PUERTA ────────────────────────────────────
      // La spec lo planteaba en la puerta, consultando `getOperationStatus` antes de
      // re-ejecutar. Al ir a hacerlo apareció por qué no puede ser: **la puerta abre
      // una transacción NUEVA en cada llamada**, así que un reintento nunca comparte
      // `txn.id` y no habría nada que deduplicar. La idempotencia necesita una clave
      // que sobreviva al reintento, y ésa **sólo la puede poner el cliente** — que es
      // exactamente lo que hace `Idempotency-Key`, el patrón de Stripe que este repo
      // ya implementó para el SDK.
      //
      // ⚠️ Sin cabecera se ejecuta como siempre, sin caché (punto 4 del contrato).
      // Los clientes que aún no la mandan no cambian de comportamiento.
      const idemKey = request.headers.get(HEADER_IDEMPOTENCY_KEY);
      const usaIdem = isValidIdempotencyKey(idemKey) && Boolean(principal.workspaceId);
      // La huella cubre el SQL **y** el destino: la misma clave con otra sentencia es
      // un error del llamante, no un reintento, y el contrato lo distingue con 409.
      //
      // ⚠️ Con `PLAN_MANDA` el destino ya no se conoce AQUÍ —lo resuelve el plan dentro de
      // Junction—, así que la huella queda sobre el SQL. No pierde nada: el destino de un
      // DML **sale de la propia sentencia**, así que dos SQL idénticos tienen el mismo
      // destino. Lo que se va es un campo redundante, no una garantía.
      const idemFp = usaIdem ? fingerprintJsonBody({ sql: internalQuery, target: dmlTarget }) : '';

      if (usaIdem) {
        const previo = await lookupIdempotency({
          scope: 'sql-dml',
          scopeId: principal.workspaceId!,
          key: idemKey!,
          fingerprint: idemFp,
          workspaceId: principal.workspaceId!,
        });
        if (previo.outcome === 'hit') {
          // ⭐ El handler NO corre. Es el punto entero: la escritura no se repite.
          return tagIdempotencyStatus(
            NextResponse.json(previo.cachedResponse!.body, { status: previo.cachedResponse!.statusCode }),
            'replayed',
          );
        }
        if (previo.outcome === 'conflict') {
          return tagIdempotencyStatus(
            NextResponse.json(
              {
                success: false,
                error:
                  'IDEMPOTENCY_CONFLICT: esta `Idempotency-Key` ya se usó con otra sentencia. ' +
                  'Una clave identifica UNA operación; para otra sentencia, otra clave.',
              },
              { status: 409 },
            ),
            'conflict',
          );
        }
      }

      try {
        const result = await runQuery(internalQuery, { userId, workspaceId: principal.workspaceId }, { writeTarget: dmlTarget ?? undefined, maxRows: limit });
        const execTime = Date.now() - start;
        const cuerpo = {
          success: true,
          // ⭐ P·4 · el destino que se USÓ, que puede haberlo dado el plan y no el texto.
          data: [{ action: 'DML', target: result.writeTarget ?? dmlTarget, rowsAffected: result.totalRows }],
          totalRows: result.totalRows,
          executionTimeMs: execTime,
          mode: 'internal',
          engine: result.engine ?? 'duckdb',
          write: true,
          transactionId: result.commit?.transactionId ?? null,
          tablesResolved: (result.bindings ?? []).map(b => ({
            userTable: b.token, datasetId: b.datasetId, datasetName: b.datasetName,
          })),
        };
        if (usaIdem) {
          // ⚠️ Sólo se cachea el ÉXITO. Cachear un fallo convertiría un error
          // transitorio —el puente caído, un timeout— en permanente para esa clave: el
          // usuario reintentaría y recibiría el mismo error para siempre, sin haber
          // llegado a escribir nunca.
          await recordIdempotencyResponse({
            scope: 'sql-dml',
            scopeId: principal.workspaceId!,
            key: idemKey!,
            fingerprint: idemFp,
            workspaceId: principal.workspaceId!,
            statusCode: 200,
            body: cuerpo,
          });
        }
        return usaIdem
          ? tagIdempotencyStatus(NextResponse.json(cuerpo), 'stored')
          : NextResponse.json(cuerpo);
      } catch (err: any) {
        const execTime = Date.now() - start;
        if (err instanceof QueryRejectedError) {
          return NextResponse.json(
            { success: false, error: err.message, rejection: err.reason, executionTimeMs: execTime },
            { status: 403 },
          );
        }
        return NextResponse.json(
          { success: false, error: err?.message ?? 'DML failed', executionTimeMs: execTime },
          { status: 400 },
        );
      }
    }

    // ── M2b · UNA sola heurística en Node, y ya no es la que manda ──────────────
    //
    // Aquí había un SEGUNDO gate propio (`isReadOnly`) que exigía empezar por
    // `SELECT`/`WITH`/`EXPLAIN`. Era más estrecho que `classifyForRouting`, y esa
    // estrechez tenía dos costes medidos:
    //
    //   · rechazaba lecturas legítimas antes de que nadie las mirara — `PIVOT … IN
    //     (…)`, `UNPIVOT`, `SUMMARIZE`, la sintaxis `FROM`-primero;
    //   · y, sobre todo, **hacía la sombra de M2a incapaz de informar**: al filtrar
    //     el input a `SELECT`/`WITH`/`EXPLAIN` —donde los dos clasificadores
    //     coinciden por construcción— el instrumento medía su propio filtro.
    //
    // Se retira. Queda `classifyForRouting` como **pista de enrutado**, y el veredicto
    // lo da el PARSER DEL MOTOR en duck-server (M2b), que tipa la sentencia con la
    // gramática que va a ejecutarla y falla cerrado. Esto NO abre la mano: el motor
    // rechaza más y mejor que este regex — cerró la familia `PRAGMA`, que éste dejaba
    // pasar. Ver docs/architecture/carbon-sql-milestones.md §M2b.
    if (esEscritura) {
      return NextResponse.json({
        success: false,
        error: 'Esta sentencia escribe y no declara un destino reconocible. Usa el modo externo para escribir contra tus bases conectadas.',
      }, { status: 403 });
    }

    // ⚠️ Aquí se pelaba el prefijo EXPLAIN (`selectBody`/`withExplain`). Sólo lo
    // necesitaba el camino de PG, que ya no existe: `runQuery` separa el EXPLAIN y lo
    // normaliza al dialecto del motor, que es donde toca (sql-parse.ts:257).

    // ══════════════════════════════════════════════════════════════
    // EL PATH DE MOTOR — POR LA PUERTA (Junction · F4a, 2026-07-28)
    // ══════════════════════════════════════════════════════════════
    // Antes esta rama alcanzaba DuckDB *a pelo* (buildCatalog + buildDuckReadPlan +
    // duckQuery aquí mismo), saltándose la puerta: un PDP al que su mayor consumidor
    // bypasea no es un punto de control. Ahora declara QUÉ quiere y `runQuery`
    // resuelve catálogo, binding físico, TENENCIA POR TABLA, gobernanza y motor.
    //
    // Lo que la route CONSERVA (y debe conservar): las ramas de CATÁLOGO de arriba
    // —RENAME / CREATE-DROP VIEW / DESCRIBE / SHOW / information_schema—. La regla
    // de frontera de junction.md §0 es explícita: el catálogo NO es la puerta.
    // Meterlas por `runQuery` sería violar la arquitectura, no completarla.
    try {
      const result = await runQuery(internalQuery, { userId, workspaceId: principal.workspaceId }, { maxRows: limit });
      const execTime = Date.now() - start;
      return NextResponse.json({
        success: true,
        data: result.rows,
        totalRows: result.totalRows,
        columns: result.columns, // [{name, type}] TIPADO desde el schema Arrow
        executionTimeMs: execTime,
        mode: 'internal',
        // ⭐ 2026-08-10 · antes: `result.engine ?? 'duckdb'`. El `??` era una
        // MENTIRA por defecto: si el motor no se identificaba, la UI mostraba
        // «duckdb» sin que nadie hubiera servido nada por DuckDB. Ahora que la
        // lectura es de Spark, ese default habría hecho aún más difícil ver el
        // cambio — el campo que responde «¿quién sirvió esto?» no puede tener una
        // respuesta inventada. Sin motor identificado, se dice.
        engine: result.engine ?? 'desconocido',
        explain: !!result.explain,
        // El envelope que la UI ya consumía, ahora derivado del CatalogBinding que
        // construye la puerta (antes se re-derivaba aquí del catálogo local).
        tablesResolved: (result.bindings ?? []).map(b => ({
          userTable: b.token, datasetId: b.datasetId, datasetName: b.datasetName,
        })),
      });
    } catch (err: any) {
      const execTime = Date.now() - start;
      // RECHAZO DE LA PUERTA (gobernanza/resolución) ≠ error del MOTOR (SQL). La
      // acción del usuario es distinta —corregir el nombre o no cruzar workspaces,
      // vs corregir la query—, así que no se colapsan en el mismo mensaje.
      if (err instanceof QueryRejectedError) {
        return NextResponse.json({
          success: false, error: err.message, rejected: err.reason, executionTimeMs: execTime,
        }, { status: err.reason === 'unresolved-table' ? 404 : 400 });
      }
      // Error ESTRUCTURADO del motor — `line` ancla el marker de Monaco.
      const info = err?.info;
      return NextResponse.json({
        success: false,
        error: info?.message ?? err?.message ?? 'Query execution failed',
        errorType: info?.errorType,
        line: info?.line ?? null,
        executionTimeMs: execTime,
      }, { status: 400 });
    }

  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err.message || 'Execution failed',
      executionTimeMs: Date.now() - start,
    }, { status: 500 });
  }
}
