// ═══════════════════════════════════════════════════════════════════
// lib/governance/r2-local-sign.ts
//
// P4-bis · F1 · ⭐ **ACUÑAR UNA CREDENCIAL SIN LLAMAR A NADIE.**
// Approach: docs/architecture/storage-vending-p4bis-approach.md §4
//
// R2 documenta dos formas de emitir credenciales temporales: su API, y **firmar
// un JWT localmente**. Las dos producen exactamente lo mismo por el cable; la
// diferencia está en el coste y en lo que se puede expresar:
//
//   |                        | API            | firmado LOCAL          |
//   |------------------------|----------------|------------------------|
//   | latencia               | 100-300 ms     | **≈ 1 ms** (en proceso)|
//   | presupuesto de cuota   | consume        | **no consume**         |
//   | acota por prefijo      | sí             | sí                     |
//   | acota por acciones     | no             | 🔴 **tampoco** (medido)|
//
// El presupuesto importa: la REST API de Cloudflare admite **1.200 peticiones
// cada 5 minutos POR CUENTA**, compartidas por todo. Poner eso en el camino de
// cada escritura es atar el rendimiento de la plataforma a una cuota ajena.
//
// 🔴 **Y la promesa que NO se cumplió.** Este módulo se escribió porque la
// documentación anuncia `actions` —la lista explícita de operaciones S3— como
// exclusiva del firmado local, y eso es lo que lo acercaba a la *session policy*
// de AWS. **Medido: R2 la rechaza en las cinco variantes probadas.** Ver el
// campo `actions`. Lo que sí aplica es el preset `scope`, y basta para lo que
// hay que hacer: distinguir un motor que lee de un escritor que commitea.
//
// ⇒ El firmado local se queda **igual de expresivo que la API, y mucho más
// barato**. Que es, de todas formas, la razón por la que hacía falta.
//
// ── CÓMO SE DERIVA, Y POR QUÉ PARECE RARO ──────────────────────────
//   accessKeyId     = el del PADRE, tal cual
//   secretAccessKey = SHA-256 hex del JWT firmado
//   sessionToken    = base64("jwt/" + JWT firmado)
//
// ⚠️ Que el `accessKeyId` sea el del padre **no es una fuga** —el secreto es
// otro y sin `sessionToken` da `SignatureDoesNotMatch`— pero tiene una
// consecuencia medida que conviene no olvidar: **en los logs de R2 todos los
// accesos se ven iguales**. La atribución por inquilino vive en `access_events`
// y en ningún otro sitio.
//
// SÓLO SERVIDOR: usa el secreto del token padre, que jamás sale de la puerta.
// ═══════════════════════════════════════════════════════════════════

import { createHash, createHmac } from 'node:crypto';

export class LocalSignError extends Error {
  readonly code = 'R2_LOCAL_SIGN';
  constructor(message: string) {
    super(message);
    this.name = 'LocalSignError';
  }
}

/** Los presets de alcance que R2 entiende. */
export type R2Scope = 'object-read-only' | 'object-read-write' | 'admin-read-only' | 'admin-read-write';

export interface LocalSignInput {
  bucket: string;
  /** Prefijos permitidos. Con barra final: es una carpeta, no un objeto. */
  prefixes?: string[];
  /** Objetos concretos, si se quiere afinar más que el prefijo. */
  objects?: string[];
  scope?: R2Scope;
  /**
   * 🔴 **NO USAR — R2 lo rechaza hoy, y no es un error de forma.**
   *
   * La documentación anuncia `actions` como la ventaja del firmado local
   * (*«currently supported via local signing only»*). **Medido el 2026-08-04
   * contra nuestro R2: cualquier credencial que lleve `actions` recibe
   * `InvalidArgument: X-Amz-Security-Token`** — con los nombres del propio
   * ejemplo (`GetObject`, `HeadObject`), con prefijo `s3:`, sola o junto a
   * `scope`. Cinco variantes, cinco rechazos.
   *
   * Se conserva el campo **para que el hallazgo no se pierda**: quien lea la
   * documentación va a intentarlo otra vez. Si algún día responde, se quita el
   * throw de abajo y el gate lo dirá.
   *
   * Mientras tanto, `scope` da lo que de verdad necesitamos —`object-read-only`
   * frente a `object-read-write`— y **eso sí aplica**: medido, una credencial
   * `object-read-only` no puede escribir ni en su propio prefijo.
   */
  actions?: string[];
  ttlSeconds?: number;
}

export interface SignedCredential {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** Epoch ms. Viaja al motor para que no reintente a ciegas. */
  expiresAt: number;
}

const b64url = (buf: Buffer | string): string =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** El host del endpoint de R2 — es el `aud` del JWT. */
export function r2Host(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    throw new LocalSignError(`endpoint de R2 inválido: ${JSON.stringify(endpoint)}`);
  }
}

/**
 * ⭐ Acuña una credencial temporal **en proceso**. Función pura salvo por el
 * reloj: mismos argumentos y mismo instante ⇒ mismo resultado.
 *
 * Falla ruidoso si falta cualquier pieza. Una credencial acuñada con un alcance
 * incompleto no da error: **abre de más**, y eso es el fallo que este módulo
 * existe para hacer imposible.
 */
export function signR2Credential(
  input: LocalSignInput,
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
): SignedCredential {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const parentKey = env.R2_PARENT_ACCESS_KEY_ID;
  const parentSecret = env.R2_PARENT_SECRET_ACCESS_KEY;
  const endpoint = env.R2_S3_ENDPOINT ?? env.LAKEHOUSE_S3_ENDPOINT;

  if (!accountId || !parentKey || !parentSecret || !endpoint) {
    throw new LocalSignError(
      'no se puede firmar: faltan CLOUDFLARE_ACCOUNT_ID / R2_PARENT_ACCESS_KEY_ID / ' +
        'R2_PARENT_SECRET_ACCESS_KEY / R2_S3_ENDPOINT. ⚠️ Ojo: el firmado local necesita ' +
        'el SECRETO del token padre, que la vía por API no necesitaba.',
    );
  }
  if (!input.bucket) throw new LocalSignError('falta el bucket');
  if (!input.prefixes?.length && !input.objects?.length) {
    // Sin acotar, la credencial abre el bucket entero. Se prohíbe: quien
    // necesite eso que lo diga con un prefijo `''` explícito en otro sitio, no
    // por omisión — las omisiones no se revisan en un diff.
    throw new LocalSignError('una credencial sin prefijos ni objetos abriría el bucket entero');
  }

  const ttl = Math.max(60, input.ttlSeconds ?? 3600);
  const iat = Math.floor(now / 1000);
  const exp = iat + ttl;

  const payload: Record<string, unknown> = {
    sub: accountId,
    iss: parentKey,
    aud: r2Host(endpoint),
    iat,
    exp,
    bucket: input.bucket,
    scope: input.scope ?? 'object-read-only',
  };
  if (input.actions?.length) {
    // Fallar aquí y no en R2: su `InvalidArgument: X-Amz-Security-Token` no
    // menciona el campo, y perseguir ese error cuesta media hora. Ver el tipo.
    throw new LocalSignError(
      'R2 rechaza `actions` en el firmado local (medido 2026-08-04, 5 variantes). ' +
        'Usa `scope`: object-read-only / object-read-write.',
    );
  }
  // ⚠️ **Las DOS listas van siempre, aunque una esté vacía.** Omitir la vacía
  // parece equivalente y no lo es: R2 rechaza el token con
  // `InvalidArgument: X-Amz-Security-Token`, un error que no dice nada del
  // campo que falta. Medido el 2026-08-04 — el ejemplo oficial las emite las dos
  // (`prefixPaths: opts.paths.prefixPaths ?? []`) y ésa es la razón.
  payload.paths = {
    prefixPaths: input.prefixes ?? [],
    objectPaths: input.objects ?? [],
  };

  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const firma = b64url(createHmac('sha256', parentSecret).update(`${header}.${body}`).digest());
  const jwt = `${header}.${body}.${firma}`;

  return {
    // El id del padre viaja; la autoridad no. Ver la cabecera.
    accessKeyId: parentKey,
    secretAccessKey: createHash('sha256').update(jwt).digest('hex'),
    sessionToken: Buffer.from(`jwt/${jwt}`).toString('base64'),
    expiresAt: exp * 1000,
  };
}

// ── Los alcances que SÍ aplican ────────────────────────────────────
//
// Sustituyen a lo que iban a ser `READ_ACTIONS` / `WRITE_ACTIONS`: como R2
// rechaza `actions`, la granularidad disponible es la del preset. Es menos de lo
// que prometía la documentación y **suficiente para lo que hay que hacer**: la
// diferencia entre un motor que lee y un escritor que commitea.

/** Leer metadata y datos de una tabla. Medido: no puede escribir. */
export const SCOPE_READ: R2Scope = 'object-read-only';

/** Escribir ficheros de una tabla. Lo pedirá el writer al commitear (F3). */
export const SCOPE_WRITE: R2Scope = 'object-read-write';
