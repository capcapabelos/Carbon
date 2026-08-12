// app/api/diag/motor/route.ts
//
// ⚠️ **Se llama `motor` y no `engines` por una razón operativa, no de gusto:**
// el borde de Vercel **cacheó un 404** para `/api/diag/engines` cuando esa ruta
// todavía no existía (vivía en `_diag`, que el App Router no enruta), y **no
// revalida**: ni con `?query` distinta, ni con `Cache-Control: no-cache`, ni tras
// un despliegue nuevo. Se ve en las cabeceras — `Age: 409`,
// `X-Matched-Path: /404` y un `x-vercel-id` con UN solo salto (`cdg1::`) en vez
// de dos (`cdg1::iad1::`): la petición nunca llega a la función.
//
// ⇒ Un 404 servido antes de que la ruta exista puede quedarse pegado. La salida
// barata es estrenar un path que nunca se haya pedido.
//
// ⚠️ **NO se llama `_diag`, y no es estética.** En el App Router de Next.js una
// carpeta que empieza por `_` es una *private folder*: queda **fuera del
// enrutado**. La primera versión vivía en `app/api/_diag/` y devolvía el HTML de
// la app en vez de JSON — que se lee como «el deploy no ha subido el fichero»
// cuando el fichero estaba subido y **jamás fue una ruta**.
//
// ⭐ DIAGNÓSTICO: ¿qué motor sirve el SQL Editor en ESTE despliegue?
//
// ── POR QUÉ EXISTE ────────────────────────────────────────────────────────────
//
// El 2026-08-09, con `SPARK_BRIDGE_URL` puesta en Vercel y el código de B6
// desplegado, el editor **seguía sirviéndose con DuckDB** — y no había forma de
// saber por qué desde fuera: las variables son `Encrypted`, `vercel env pull` las
// devuelve vacías, y la única señal era indirecta (que no llegaran peticiones al
// puente).
//
// Diagnosticar por ausencia de tráfico es exactamente lo que esta sesión ha
// aprendido a no hacer. Esto lo convierte en una medición: el runtime **dice** qué
// ve.
//
// ── ⛔ QUÉ NO EXPONE, Y ES DELIBERADO ────────────────────────────────────────
//
// **Ningún valor de variable de entorno.** Sólo si están PRESENTES y no vacías, y
// su longitud. Un endpoint de diagnóstico que filtra un secreto es peor que el
// problema que resuelve — y `SPARK_BRIDGE_JWT_SECRET` permite acuñar tokens para
// cualquier inquilino.
//
// La URL del puente sí se muestra: es un nombre DNS público (`sql.paladio.io`) y
// sin ella el diagnóstico no sirve para nada.

import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { listEngines, availableSqlEngines } from '@/lib/compute/engines';
import { elegirMotorDeLectura, planManda } from '@/lib/compute/junction';
import { modoDelAuditor } from '@/lib/compute/plan-auditor';
import { modoDeUsuario } from '@/lib/governance/user-authz';
import { regimenDeCoordenada } from '@/lib/warehouse/query/coordenada';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Presencia y forma, NUNCA el valor. */
function pista(v: string | undefined) {
  const s = (v ?? '').trim();
  return { presente: s.length > 0, longitud: s.length };
}

/**
 * ⛔ **AUTENTICADO, y no es paranoia: es la lección de hace una hora.**
 *
 * `/healthz` del puente iba sin autenticar «porque es sólo diagnóstico», y al
 * exponerlo resultó que repartía el censo de inquilinos activos. Este endpoint
 * cuenta la topología de motores del despliegue: publicarlo abierto sería el mismo
 * error, con otro nombre.
 *
 * Se reusa `SPARK_BRIDGE_JWT_SECRET` como llave —ya es un secreto compartido entre
 * Vercel y el cluster, no se inventa uno nuevo— y **si falta, se deniega**: un
 * diagnóstico que se abre solo cuando falta una variable es peor que no tenerlo.
 */
function autorizado(req: NextRequest): boolean {
  const esperado = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();
  const dado = (req.headers.get('x-diag-key') ?? '').trim();
  if (!esperado || !dado) return false;
  const a = Buffer.from(esperado);
  const b = Buffer.from(dado);
  // Longitudes distintas ⇒ no comparar (timingSafeEqual lanza); y aun así, la
  // comparación es de tiempo constante para no filtrar el prefijo.
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  if (!autorizado(req)) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
  }
  let lectura: string;
  let escritura: string;
  try {
    lectura = elegirMotorDeLectura(false).engine;
  } catch (e) {
    lectura = `ERROR: ${(e as Error).message.slice(0, 160)}`;
  }
  try {
    escritura = elegirMotorDeLectura(true).engine;
  } catch (e) {
    escritura = `ERROR: ${(e as Error).message.slice(0, 160)}`;
  }

  return NextResponse.json({
    // ⭐ Lo que de verdad se pregunta: qué motor elige la puerta AQUÍ.
    seleccion: { lectura, escritura },
    // ⭐⭐ P·5 (2026-08-12) · LOS INTERRUPTORES, porque «está encendido en Vercel» no
    // es lo mismo que «llega al runtime», y esa diferencia ya costó una tarde.
    //
    // Un `ALTER TABLE … ADD COLUMN` rechazado con `verb-not-allowed` tiene DOS causas
    // posibles —el flag apagado, o un plan que no se pudo leer— y sin esto no hay
    // forma de distinguirlas desde fuera. Se reporta si están puestos, **nunca su
    // valor**: son `Encrypted` por algo.
    interruptores: {
      planManda: planManda(),
      auditor: modoDelAuditor(),
      coordenada: regimenDeCoordenada(),
      // ⭐ F·2·0·② · el aplicador de USUARIO. `off` | `shadow` | `enforce`.
      // Es el interruptor que separa «los grants existen» de «los grants gobiernan»,
      // y por eso tiene que poder mirarse desde fuera: en `shadow` no hay ningún
      // síntoma visible en producto — la puerta mide y calla —, así que sin esto
      // no habría forma de saber si está midiendo o si la variable no llegó.
      userAuthz: modoDeUsuario(),
      // «¿está definida?», que es la pregunta que separa «no propagó» de «mal valor».
      PLAN_MANDA_definida: process.env.PLAN_MANDA !== undefined,
      USER_AUTHZ_definida: process.env.USER_AUTHZ !== undefined,
    },
    motores: listEngines().map((a) => {
      const c = a.capabilities();
      return {
        engine: a.engine,
        available: c.available,
        sql: c.sql,
        write: c.write,
        dialect: c.dialect,
        features: c.features.length,
        // El motivo es la mitad útil: distingue «no desplegado» de «no sabe SQL».
        unavailableReason: c.unavailableReason ?? null,
      };
    }),
    disponiblesParaSql: availableSqlEngines().map((a) => a.engine),
    env: {
      // La URL sí: es un nombre público. El secreto, sólo presencia y longitud.
      SPARK_BRIDGE_URL: process.env.SPARK_BRIDGE_URL ?? null,
      SPARK_BRIDGE_JWT_SECRET: pista(process.env.SPARK_BRIDGE_JWT_SECRET),
      DUCK_SERVER_URL: pista(process.env.DUCK_SERVER_URL),
    },
  });
}
