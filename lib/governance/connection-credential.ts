// ═══════════════════════════════════════════════════════════════════
// lib/governance/connection-credential.ts
//
// ⭐⭐⭐ C·3 · EL VENDING DE LA CREDENCIAL DE UNA CONEXIÓN.
//
// La cara resuelve el secreto **por petición**, autorizando con el mismo plano de
// permisos que todo lo demás, y lo entrega con una caducidad. Es el pilar ② del approach
// y la extensión natural de lo que ya se hace para el almacenamiento
// (`credential-vending.ts`, que acuña llaves de R2 por tabla y operación).
//
// ── ⚠️ LA DIFERENCIA CON EL VENDING DE STORAGE, DICHA SIN ADORNOS ───
// Aquél puede acuñar una credencial DERIVADA y de corta vida porque S3/R2 tienen STS.
// **PostgreSQL no.** No existe forma estándar de emitir una contraseña temporal para un
// Postgres cualquiera, así que aquí no se «acuña» nada: se **resuelve** el secreto que ya
// existe.
//
// ⇒ Fingir lo contrario sería el peor resultado: un TTL decorativo hace creer que hay una
// protección que no está. Lo que sí es real, y es donde está el valor:
//
//   · **la AUTORIZACIÓN se comprueba en cada petición**, no una vez al configurar;
//   · **caduca el material entregado**, así que un trabajo largo tiene que RE-AUTORIZAR —
//     y si le revocaron `CONNECTION_USE` a mitad, la renovación falla;
//   · **queda registrado quién la pidió y para qué**, igual que cualquier otro acceso.
//
// ── ⭐⭐ Y EL SECRETO NO SE PUEDE FILTRAR POR ACCIDENTE ──────────────
// El invariante del approach —«el secreto no aparece en el SQL, ni en el plan, ni en el
// ledger, ni en un log»— no se cumple pidiéndoselo a la gente: se cumple haciendo que el
// valor **no salga** al serializar. `SecretoDeConexion` devuelve `[secreto]` en
// `JSON.stringify`, en interpolación de plantillas y en `console.log`. Sólo `.revelar()`
// lo entrega, y eso se puede buscar en el código.
//
// Es la misma disciplina que el resto de la casa: *«una credencial que abre de más no da
// error en ninguna parte — funciona, y por eso es el fallo que hay que hacer imposible»*.
// ═══════════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { inspect } from 'node:util';
import supabaseAdmin from '@/lib/db/client';
import { decidePrivilege, type PrincipalRef } from './privilege';
import { loadGrantsForPrincipal } from './privilege-queries';
import { resolveSecurableChain } from './policy-queries';
import { recordAccessEvent, flushAccessEvents } from './access-event';
import type { SecurableRef } from './policy';

/** Cuánto vale el material entregado. Corto: obliga a re-autorizar, que es el control. */
const TTL_MS = Number(process.env.CONNECTION_CREDENTIAL_TTL_MS ?? 5 * 60_000);

// ── El envoltorio que impide la filtración accidental ────────────────

const OCULTO = '[secreto de conexión]';

/**
 * ⭐⭐ Un secreto que **no se serializa**.
 *
 * `JSON.stringify(x)` → `"[secreto de conexión]"` · `` `${x}` `` → `[secreto de conexión]`
 * · `console.log(x)` → `[secreto de conexión]`.
 *
 * El valor sólo sale por `.revelar()`, que es una llamada explícita y **rastreable con un
 * grep**. Un secreto que se puede filtrar escribiendo `${cred}` se filtra tarde o
 * temprano; éste no.
 */
export class SecretoDeConexion {
  readonly #valor: string;
  /** Epoch ms en el que el material deja de valer. */
  readonly expiraEn: number;

  constructor(valor: string, expiraEn: number) {
    this.#valor = valor;
    this.expiraEn = expiraEn;
  }

  /** El ÚNICO modo de obtener el valor. Explícito a propósito. */
  revelar(): string {
    if (this.haCaducado()) {
      // ⚠️ Caducar no es un aviso: si el material vale más de lo declarado, el TTL es
      // decorativo y la re-autorización nunca ocurre.
      throw new Error('la credencial de conexión caducó: pídela otra vez (se re-autoriza).');
    }
    return this.#valor;
  }

  haCaducado(): boolean {
    return Date.now() >= this.expiraEn;
  }

  toJSON(): string { return OCULTO; }
  toString(): string { return OCULTO; }
  get [Symbol.toStringTag](): string { return 'SecretoDeConexion'; }
  [inspect.custom](): string { return OCULTO; }
}

// ── El vending ───────────────────────────────────────────────────────

export interface VendConexionOk {
  ok: true;
  /** Los datos de conexión, sin el secreto. Esto SÍ se puede registrar. */
  destino: { host: string; port: number; database: string; type: string };
  secreto: SecretoDeConexion;
  /** El usuario del origen. No es secreto, y hace falta para construir el DSN. */
  usuario: string;
}
export interface VendConexionError { ok: false; motivo: string; status: number }
export type ResultadoVending = VendConexionOk | VendConexionError;

const deniega = (motivo: string, status = 403): VendConexionError => ({ ok: false, motivo, status });

/** Descifra el sobre `{iv, authTag, data}`. Mismo esquema que `lib/services/credentials.ts`. */
function descifrar(sobre: Record<string, unknown>): Record<string, unknown> {
  // ⚠️ Un sobre sin `iv` es una credencial guardada EN CLARO. Se acepta —existen en la
  // base, medido el 08-16— pero se distingue, porque no es lo mismo y el día que se
  // limpien hay que saber cuáles eran.
  if (!('iv' in sobre) || !('data' in sobre)) return sobre;
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY
    || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = Buffer.from(String(sobre.iv), 'hex');
  const authTag = Buffer.from(String(sobre.authTag), 'hex');
  const d = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
  d.setAuthTag(authTag);
  let out = d.update(String(sobre.data), 'hex', 'utf8');
  out += d.final('utf8');
  return JSON.parse(out) as Record<string, unknown>;
}

/**
 * ⭐ La puerta de la credencial: autoriza, resuelve y **anota**.
 *
 * @param nombre  el nombre de la conexión tal y como se escribe en SQL.
 */
export async function vendConnectionCredential(
  nombre: string,
  ctx: { principal: PrincipalRef; workspaceId: string; surface?: string },
): Promise<ResultadoVending> {
  const { principal, workspaceId } = ctx;

  const { data: cn, error } = await supabaseAdmin
    .from('connections')
    .select('id, name, type, host, port, database, credential_id')
    .eq('workspace_id', workspaceId).eq('name', nombre).is('deleted_at', null).maybeSingle();
  if (error) return deniega(error.message, 500);
  // ⚠️ 404, no 403: decir «no puedes» sobre algo que no existe manda a revisar permisos
  // donde no está el problema. Es la misma regla que la cara aplica a las tablas.
  if (!cn) return deniega(`no existe una conexión llamada «${nombre}» en este workspace.`, 404);

  const chain = await resolveSecurableChain('connection', cn.id as string) as SecurableRef[];
  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  const d = decidePrivilege(chain, grants, 'CONNECTION_USE');

  // ⭐ El evento se VACÍA aquí mismo, no se deja al llamante.
  //
  // `recordAccessEvent` sólo acumula en memoria; quien cierra la petición hace el flush.
  // Eso vale para una route, pero este vending también lo llama un worker sin petición
  // HTTP — y entonces el registro de QUIÉN pidió una credencial se perdía. Lo cazó el
  // gate `c3`: todo verde y **cero eventos en la base**.
  //
  // ⚠️ Es I/O extra, y se paga a propósito: una credencial se pide una vez por trabajo,
  // no por fila. Un registro de seguridad que depende de que el llamante se acuerde es
  // el mismo patrón que un job que reporta éxito sin haber escrito.
  const anotar = async (outcome: 'ok' | 'denied', motivo: string | null): Promise<void> => {
    recordAccessEvent({
      workspaceId,
      actorKind: principal.kind === 'user' ? 'user' : 'service',
      actorId: principal.id,
      securable: { kind: 'connection', id: cn.id as string },
      operation: 'resolve',
      surface: ctx.surface ?? 'connection-credential',
      outcome,
      deniedReason: motivo,
    });
    await flushAccessEvents().catch(() => {});
  };

  if (!d.allowed) {
    await anotar('denied', 'no-privilege:CONNECTION_USE');
    // ⭐ El motivo lo da el PLANO DE PERMISOS, no el driver. Un «authentication failed»
    // del origen mandaría a revisar la contraseña cuando el problema es un grant.
    return deniega(
      `no puedes usar la conexión «${nombre}» — falta CONNECTION_USE sobre ella.` +
      (d.missingTraversal ? ` (falta la travesía ${d.missingTraversal.privilege})` : ''),
    );
  }

  if (!cn.credential_id) {
    await anotar('denied', 'sin credencial asociada');
    return deniega(`la conexión «${nombre}» no tiene credencial asociada.`, 409);
  }

  const { data: cred, error: eCred } = await supabaseAdmin
    .from('user_credentials').select('id, workspace_id, encrypted_data')
    .eq('id', cn.credential_id).maybeSingle();
  if (eCred) return deniega(eCred.message, 500);
  if (!cred) return deniega('la credencial referenciada ya no existe.', 409);
  // Cinturón: la FK ya lo garantiza, pero una credencial de otro inquilino sería la peor
  // fuga posible y comprobarlo cuesta una comparación.
  if (cred.workspace_id && cred.workspace_id !== workspaceId) {
    await anotar('denied', 'cross-workspace');
    return deniega('la credencial no pertenece a este workspace.', 403);
  }

  let claro: Record<string, unknown>;
  try {
    claro = descifrar((cred.encrypted_data ?? {}) as Record<string, unknown>);
  } catch {
    // ⚠️ Sin detalle: por qué falla un descifrado es información para quien lo está
    // probando.
    return deniega('la credencial no se pudo descifrar.', 500);
  }

  const usuario = String(claro.user ?? claro.username ?? claro.usuario ?? '');
  const valor = String(claro.password ?? claro.pass ?? '');
  if (!usuario || !valor) {
    return deniega('la credencial no trae usuario y contraseña utilizables.', 409);
  }

  await anotar('ok', null);
  return {
    ok: true,
    destino: {
      host: cn.host as string,
      port: cn.port as number,
      database: cn.database as string,
      type: cn.type as string,
    },
    usuario,
    secreto: new SecretoDeConexion(valor, Date.now() + TTL_MS),
  };
}
