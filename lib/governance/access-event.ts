// ═══════════════════════════════════════════════════════════════════
// lib/governance/access-event.ts
//
// C2·0 · El emisor de hechos de uso — INERTE hasta encender `ENABLE_ACCESS_EVENTS`.
// Approach: docs/architecture/index-catalog-c2-usage-approach.md · Tabla: 20261267.
//
// ── LA REGLA QUE MANDA SOBRE TODAS (R1) ────────────────────────────
//   EMITIR NUNCA PUEDE ROMPER LA LECTURA.
// Una telemetría que tumba el camino caliente se apaga en la primera incidencia,
// y entonces no hay telemetría. Por eso NADA de este módulo lanza hacia fuera:
// `recordAccessEvent` es síncrono, no devuelve promesa que haya que esperar, y
// su peor caso es **descontar un evento en un contador**.
//
// SÓLO SERVIDOR (usa el cliente de servicio y `node:crypto`).
// ═══════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import supabaseAdmin from '@/lib/db/client';
import type { SecurableRef } from './policy';

// ── El hecho ───────────────────────────────────────────────────────

export type ActorKind = 'user' | 'service' | 'agent' | 'job';
export type AccessOperation = 'resolve' | 'read' | 'query' | 'write' | 'ddl' | 'hydrate';
export type AccessOutcome = 'ok' | 'denied' | 'error';

export interface AccessEvent {
  workspaceId: string;
  actorKind: ActorKind;
  actorId?: string | null;
  /** El mismo vocabulario de securables que C1 — es lo que permite cruzar uso
   *  con política sin una tabla de traducción. */
  securable: SecurableRef;
  operation: AccessOperation;
  surface?: string | null;
  engine?: string | null;
  port?: string | null;
  outcome: AccessOutcome;
  /** R5: el intento denegado es el evento más valioso, y casi nadie lo guarda. */
  deniedReason?: string | null;
  durationMs?: number | null;
  /** ⚠️ `null`/`undefined` = **no se sabe**. NUNCA 0 para decir «no medido»:
   *  tres de nuestros cuatro motores no pueden reportarlo. */
  rowsReturned?: number | null;
  bytesScanned?: number | null;
  /** ⭐ Qué política decidió. Es lo que convierte el log en auditoría. */
  policyId?: string | null;
  txnId?: string | null;
  queryHash?: string | null;
  requestId?: string | null;
}

// ── R4 · La huella de la consulta, nunca el literal ────────────────

/**
 * Normaliza una consulta a su FORMA y devuelve su hash.
 *
 * Un `WHERE email = 'ana@x.com'` metería PII en la tabla de auditoría, así que
 * el literal no se guarda **nunca**. Lo que se guarda identifica la consulta
 * como patrón — suficiente para las tres preguntas de C2·2 («qué se lee», «quién
 * lee», «qué no toca nadie»), que no necesitan el texto.
 *
 * Función PURA: es la parte de este módulo que se puede probar sola.
 */
export function fingerprintQuery(sql: string): string {
  const normalized = sql
    .replace(/--[^\n]*/g, ' ')            // comentarios de línea
    .replace(/\/\*[\s\S]*?\*\//g, ' ')    // comentarios de bloque
    .replace(/'(?:[^']|'')*'/g, '?')      // literales de cadena (con '' escapado)
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')   // numéricos
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

// ── El buffer acotado ──────────────────────────────────────────────

/** Tope de eventos en memoria. Al llenarse se DESCARTA y se cuenta: perder
 *  telemetría es aceptable, crecer sin límite en el proceso no. */
export const BUFFER_LIMIT = 500;
/** A partir de aquí se dispara un vaciado sin esperar al siguiente tick. */
const FLUSH_AT = 100;

export interface EmitterStats {
  buffered: number;
  dropped: number;
  flushed: number;
  failed: number;
  enabled: boolean;
}

const buffer: AccessEvent[] = [];
let dropped = 0;
let flushed = 0;
let failed = 0;
let flushScheduled = false;
/**
 * Hay un vaciado EN CURSO.
 *
 * ⚠️ Sin esta guarda, `BUFFER_LIMIT` era código muerto y lo destapó su propia
 * prueba: `flushAccessEvents` hace el `splice` **antes** del primer `await`, o
 * sea de forma síncrona, así que el buffer se vaciaba en cuanto tocaba el
 * umbral y jamás llegaba al tope. El bulto no estaba en la cola sino en el
 * número de inserciones simultáneas: con la base lenta se podían apilar N
 * lotes en vuelo, que es la misma memoria sin límite por otro camino.
 * Con la guarda, la presión se acumula donde SÍ está acotada — en la cola.
 */
let flushing = false;
/** El lote en vuelo, para que el vaciado EXPLÍCITO pueda esperarlo en vez de
 *  saltárselo. Ver `flushAccessEvents`. */
let inFlight: Promise<number> | null = null;

/** Se lee en cada llamada, no una vez al importar: así una prueba (o un flip en
 *  caliente) no depende del orden de carga de los módulos. */
export function accessEventsEnabled(): boolean {
  return process.env.ENABLE_ACCESS_EVENTS === 'true';
}

export function accessEventStats(): EmitterStats {
  return { buffered: buffer.length, dropped, flushed, failed, enabled: accessEventsEnabled() };
}

/** Sólo para pruebas y para el harness. */
export function __resetEmitter(): void {
  buffer.length = 0;
  dropped = 0;
  flushed = 0;
  failed = 0;
  flushScheduled = false;
  flushing = false;
  inFlight = null;
}

/**
 * Registra un acceso. **Síncrono, y jamás lanza.**
 *
 * No devuelve promesa a propósito: si el llamante pudiera `await`-earlo, alguien
 * acabaría haciéndolo dentro del camino caliente y R1 se rompería por uso, no
 * por diseño.
 */
export function recordAccessEvent(event: AccessEvent): void {
  try {
    if (!accessEventsEnabled()) return;
    if (buffer.length >= BUFFER_LIMIT) {
      dropped += 1;
      return;
    }
    buffer.push(event);
    if (buffer.length >= FLUSH_AT) {
      backgroundFlush();
    } else if (!flushScheduled) {
      flushScheduled = true;
      // `unref` donde exista: la telemetría no debe mantener vivo el proceso.
      const t = setTimeout(() => {
        flushScheduled = false;
        backgroundFlush();
      }, 250);
      (t as unknown as { unref?: () => void }).unref?.();
    }
  } catch {
    // R1. Ni un `throw` sale de aquí, pase lo que pase.
    dropped += 1;
  }
}

/**
 * Vuelca lo acumulado. Devuelve cuántos se escribieron.
 *
 * ⚠️ **Limitación honesta, dicha aquí y no descubierta en producción:** en un
 * runtime serverless el trabajo posterior a la respuesta puede morir con la
 * invocación. El vaciado por temporizador es *best-effort*; para los puntos
 * donde el evento importe de verdad, el llamante debe `await`-ear ESTA función
 * en un sitio seguro (el final del handler), no `recordAccessEvent`.
 */
/**
 * Vaciado de FONDO: si ya hay uno en vuelo, **no hace nada**.
 *
 * Es lo que hace que `BUFFER_LIMIT` muerda de verdad — la presión se acumula en
 * la cola, que está acotada, en vez de en el número de inserciones simultáneas,
 * que no lo estaría.
 */
function backgroundFlush(): void {
  if (flushing) return;
  void drainOnce();
}

/**
 * ⭐ Vaciado EXPLÍCITO: **espera al que esté en vuelo y vacía lo que quede.**
 *
 * ⚠️ Antes esto era `if (flushing) return 0`, y era un BUG del mismo género que
 * B1 — devolver «no había nada» cuando en realidad quedaban eventos sin escribir.
 * Lo destapó el gate de C5: seis decisiones de autorización y sólo tres filas en
 * la tabla, porque el temporizador de 250 ms había arrancado un vaciado entre
 * dos `await` y la llamada explícita se saltó el resto en silencio.
 *
 * Un método que se documenta como *«await esto donde el evento importe»* no puede
 * volver sin haberlo escrito. Los dos caminos tienen que existir por separado:
 * el de fondo SALTA (para que la cota muerda), el explícito DRENA.
 *
 * El bucle está acotado (10 vueltas) para que un productor que escriba más rápido
 * de lo que la base acepta no lo convierta en un vaciado infinito.
 */
export async function flushAccessEvents(): Promise<number> {
  let total = 0;
  for (let i = 0; i < 10; i++) {
    if (inFlight) {
      await inFlight.catch(() => {});   // un fallo del otro lote no es mío
      continue;
    }
    if (buffer.length === 0) break;
    total += await drainOnce();
  }
  return total;
}

async function drainOnce(): Promise<number> {
  // Un solo lote en vuelo: ver el comentario de `flushing`.
  if (flushing || buffer.length === 0) return 0;
  flushing = true;
  const batch = buffer.splice(0, buffer.length);

  const p = (async (): Promise<number> => {
    try {
      // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Comprobarlo es lo que separa
      // «se escribió» de «creí que se escribió» — el bug B1, otra vez.
      const { error } = await supabaseAdmin.from('access_events').insert(batch.map(toRow));
      if (error) {
        failed += batch.length;
        console.warn(`[access-events] no se pudo escribir un lote de ${batch.length}: ${error.message}`);
        return 0;
      }
      flushed += batch.length;
      return batch.length;
    } catch (e) {
      failed += batch.length;
      console.warn(`[access-events] excepción al escribir: ${(e as Error).message}`);
      return 0;
    } finally {
      // En `finally` y no al final del `try`: si se soltara sólo en el camino
      // feliz, un único fallo dejaría el emisor bloqueado para siempre.
      // `flushing` garantiza exclusión mutua: sólo puede haber un lote en vuelo,
      // así que no hace falta comprobar cuál se está soltando.
      flushing = false;
      inFlight = null;
    }
  })();

  inFlight = p;
  return p;
}

/**
 * Traduce al esquema de la tabla. **Función PURA** — la otra mitad probable.
 *
 * NO estampa `occurred_at`: lo pone el `DEFAULT now()` del servidor (R3). Un
 * reloj de cliente hace irreproducible cualquier agregado, y aquí el cliente
 * puede ser cualquiera de cinco procesos en tres máquinas.
 */
export function toRow(e: AccessEvent): Record<string, unknown> {
  return {
    workspace_id: e.workspaceId,
    actor_kind: e.actorKind,
    actor_id: e.actorId ?? null,
    securable_kind: e.securable.kind,
    securable_id: e.securable.id,
    operation: e.operation,
    surface: e.surface ?? null,
    engine: e.engine ?? null,
    port: e.port ?? null,
    outcome: e.outcome,
    denied_reason: e.deniedReason ?? null,
    duration_ms: e.durationMs ?? null,
    // `?? null` y no `?? 0`: preservar el «no se sabe» es el punto ④ de la migración.
    rows_returned: e.rowsReturned ?? null,
    bytes_scanned: e.bytesScanned ?? null,
    policy_id: e.policyId ?? null,
    txn_id: e.txnId ?? null,
    query_hash: e.queryHash ?? null,
    request_id: e.requestId ?? null,
  };
}
