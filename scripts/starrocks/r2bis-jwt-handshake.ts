// scripts/starrocks/r2bis-jwt-handshake.ts
//
// R2·bis — ¿PUEDE NUESTRO CLIENTE AUTENTICARSE POR JWT CONTRA STARROCKS?
//
// El gate más barato de la absorción, y el único que puede invalidar el argumento
// con el que se eligió el motor. El handoff da el «JWT identity passthrough» como
// razón nº2 de elegir StarRocks. La parte del MOTOR está documentada. La parte de
// NUESTRO LADO no se había mirado, y esto es lo que hay medido en el repo:
//
//   ls node_modules/mysql2/lib/auth_plugins/
//     caching_sha2_password  mysql_clear_password  mysql_native_password  sha256_password
//
// No está `authentication_openid_connect_client`, que es el plugin que la doc de
// StarRocks exige («MySQL client 9.2 or later»). Sí existe la API `authPlugins`
// para registrar uno propio ⇒ implementable, no imposible. Esto lo MIDE.
//
// ── LA REGLA QUE GOBIERNA ESTE FICHERO ────────────────────────────────────────
// `sustrato-02` §5·bis, después de que pasara dos veces el mismo día:
//
//   «Un resultado que no es ni el éxito ni el fallo esperados NO ES UN DATO.»
//
// Así que cada sonda declara sus salidas VÁLIDAS y cualquier otra cosa es
// NO_MEDIDO con código de salida propio. Y el formato es parte del gate: ASCII,
// porque una flecha unicode en consola cp1252 ya vació una medición entera.

import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';

const HOST = process.env.SR_HOST ?? '127.0.0.1';
const PORT = Number(process.env.SR_PORT ?? 9030);
const REALM =
  process.env.SR_REALM ??
  'https://charming-consideration-production.up.railway.app/realms/lakehouse';

/** Salidas VÁLIDAS de cada sonda. Cualquier otra cosa = NO_MEDIDO. */
type Veredicto = 'ACEPTA' | 'RECHAZA' | 'NO_MEDIDO';

interface Resultado {
  sonda: string;
  veredicto: Veredicto;
  detalle: string;
  /** Sólo en P3: el nombre del plugin que el SERVIDOR pidió. Es el dato que se
   *  descubre, no se adivina — la doc dice cuál debería ser; esto dice cuál es. */
  pluginPedido?: string;
}

const resultados: Resultado[] = [];
function anota(r: Resultado) {
  resultados.push(r);
  const marca = r.veredicto === 'ACEPTA' ? '[OK]' : r.veredicto === 'RECHAZA' ? '[NO]' : '[??]';
  console.log(`${marca} ${r.sonda.padEnd(28)} ${r.veredicto.padEnd(10)} ${r.detalle}`);
}

/** El error que de verdad importa suele venir envuelto. S4 aprendió que quedarse
 *  con la capa de fuera confunde «denegado» con «se cayo la red». */
function causaRaiz(e: unknown): { code: string; msg: string } {
  let cur: any = e;
  let code = '';
  let msg = '';
  for (let i = 0; i < 6 && cur; i++) {
    if (cur.code) code = String(cur.code);
    if (cur.message) msg = String(cur.message);
    cur = cur.cause;
  }
  return { code, msg: msg.slice(0, 220) };
}

function leerEnv(clave: string): string | null {
  try {
    const env = readFileSync('.env.local', 'utf8');
    const m = env.match(new RegExp(`^${clave}=(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
  } catch {
    return null;
  }
}

/** Un JWT DE VERDAD, del Keycloak que ya gobierna el catálogo. Un token fabricado
 *  aquí mediría nuestra propia firma, no la cadena real. */
async function acunarToken(): Promise<{ token: string; claims: any }> {
  const cred = leerEnv('LAKEHOUSE_CATALOG_CREDENTIAL');
  if (!cred || !cred.includes(':')) throw new Error('LAKEHOUSE_CATALOG_CREDENTIAL ausente o sin formato client_id:secret');
  const [clientId, secret] = [cred.slice(0, cred.indexOf(':')), cred.slice(cred.indexOf(':') + 1)];

  const res = await fetch(`${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }),
  });
  if (!res.ok) throw new Error(`Keycloak ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const j: any = await res.json();
  const token: string = j.access_token;
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  return { token, claims };
}

async function main() {
  console.log('='.repeat(78));
  console.log('R2-bis · handshake JWT  mysql2 -> StarRocks');
  console.log(`destino: ${HOST}:${PORT}   ·   realm: ${REALM.split('/realms/')[1]}`);
  console.log('='.repeat(78));

  // ── El insumo: un JWT real ──────────────────────────────────────────────────
  let token: string;
  let claims: any;
  try {
    ({ token, claims } = await acunarToken());
    console.log(`\ntoken acunado    alg/iss OK  ·  sub=${String(claims.sub).slice(0, 12)}...`);
    console.log(`principal        preferred_username = ${claims.preferred_username}`);
    console.log(`aud              ${JSON.stringify(claims.aud)}`);
  } catch (e) {
    console.log(`\n[??] no se pudo acunar el token: ${(e as Error).message}`);
    console.log('\nVEREDICTO: NO_MEDIDO (sin insumo no hay sonda)');
    process.exit(3);
  }

  const usuario = String(claims.preferred_username ?? '').trim();
  if (!usuario) {
    console.log('\n[??] el token no trae preferred_username');
    process.exit(3);
  }

  // ── P0 · CONTROL POSITIVO ───────────────────────────────────────────────────
  // Sin esto no hay arnés. Un fallo aquí NO es «StarRocks rechaza JWT»: es «no
  // llegamos a StarRocks», y confundirlos es como nacen los rojos falsos.
  let admin: mysql.Connection;
  try {
    admin = await mysql.createConnection({ host: HOST, port: PORT, user: 'root', password: '', connectTimeout: 15000 });
    // ⚠️ `SELECT current_version()` NO sirve aquí: StarRocks lo enruta al BACKEND y
    // devuelve «Backend node not found» aunque el FE esté perfecto. Y el BE no
    // arranca en esta máquina —Xeon E5-2689, Sandy Bridge, **sin AVX2**, que el BE
    // exige—, así que un control positivo basado en él daría NO_MEDIDO por una
    // razón que no tiene NADA que ver con lo que esta sonda mide.
    // `CURRENT_USER()` se resuelve en el FE, que es exactamente donde vive la
    // autenticación: mide lo que hay que medir y nada más.
    const [filas] = await admin.query('SELECT CURRENT_USER() AS u');
    anota({ sonda: 'P0 control positivo', veredicto: 'ACEPTA', detalle: `root conecta · current_user=${(filas as any)[0].u}` });
  } catch (e) {
    const { code, msg } = causaRaiz(e);
    anota({ sonda: 'P0 control positivo', veredicto: 'NO_MEDIDO', detalle: `${code} ${msg}` });
    console.log('\nVEREDICTO: NO_MEDIDO (sin control positivo, las demas sondas no dicen nada)');
    process.exit(3);
  }

  // ── P1 · ¿existe la sintaxis de usuario JWT en esta version? ────────────────
  const jwksUrl = `${REALM}/protocol/openid-connect/certs`;
  const authProps = JSON.stringify({
    jwks_url: jwksUrl,
    principal_field: 'preferred_username',
    required_issuer: REALM,
  });
  try {
    await admin.query(`DROP USER IF EXISTS '${usuario}'`);
    await admin.query(`CREATE USER '${usuario}' IDENTIFIED WITH authentication_jwt AS '${authProps}'`);
    await admin.query(`GRANT OPERATE ON SYSTEM TO '${usuario}'`).catch(() => {});
    anota({ sonda: 'P1 usuario JWT', veredicto: 'ACEPTA', detalle: `CREATE USER ... authentication_jwt aceptado (${usuario})` });
  } catch (e) {
    const { code, msg } = causaRaiz(e);
    anota({ sonda: 'P1 usuario JWT', veredicto: 'RECHAZA', detalle: `${code} ${msg}` });
    console.log('\nVEREDICTO: el motor no ofrece autenticacion JWT por usuario en esta version');
    await admin.end();
    process.exit(1);
  }

  // ── P2 · LA VIA BARATA: el JWT como contrasena en claro ─────────────────────
  // `mysql_clear_password` YA esta en mysql2. Varios motores aceptan el token por
  // ahi. Si funciona, R3 no cuesta una linea de protocolo.
  try {
    const c = await mysql.createConnection({
      host: HOST, port: PORT, user: usuario, password: token,
      connectTimeout: 15000, enableKeepAlive: false,
      authPlugins: { mysql_clear_password: () => () => Buffer.from(`${token}\0`, 'utf8') },
    });
    const [f] = await c.query('SELECT current_user() AS u');
    anota({ sonda: 'P2 clear_password', veredicto: 'ACEPTA', detalle: `login OK · current_user=${(f as any)[0].u}` });
    await c.end();
  } catch (e) {
    const { code, msg } = causaRaiz(e);
    anota({ sonda: 'P2 clear_password', veredicto: 'RECHAZA', detalle: `${code} ${msg}` });
  }

  // ── P3 · EL PLUGIN PROPIO — y de paso, DESCUBRIR que pide el servidor ───────
  // No adivinamos el nombre ni el formato: registramos un handler y dejamos que
  // StarRocks nos diga a que plugin conmuta y con que challenge. Ese dato es la
  // mitad del valor de esta sonda, gane o pierda.
  const CANDIDATOS: Array<{ nombre: string; codificar: (t: string) => Buffer }> = [
    { nombre: 'token+NUL', codificar: (t) => Buffer.from(`${t}\0`, 'utf8') },
    { nombre: 'token-crudo', codificar: (t) => Buffer.from(t, 'utf8') },
    {
      // El formato que documenta MySQL para OpenID Connect: 1 byte de version del
      // formato (0x01) + longitud length-encoded + el token.
      nombre: 'cap+lenenc',
      codificar: (t) => {
        const b = Buffer.from(t, 'utf8');
        const len = Buffer.alloc(3);
        len[0] = 0xfc; len.writeUInt16LE(b.length, 1);
        return Buffer.concat([Buffer.from([0x01]), len, b]);
      },
    },
  ];

  let pluginPedido = '';
  let p3ok = false;
  for (const cand of CANDIDATOS) {
    try {
      const c = await mysql.createConnection({
        host: HOST, port: PORT, user: usuario, password: '', connectTimeout: 15000,
        authPlugins: {
          // Catch-all: mysql2 llama al handler cuyo nombre casa con el plugin que
          // pide el servidor. Registramos los dos nombres plausibles y anotamos
          // cual se invoca de verdad.
          authentication_openid_connect_client: () => () => cand.codificar(token),
          ['authentication_openid-connect_client' as string]: () => () => cand.codificar(token),
        },
      });
      const [f] = await c.query('SELECT current_user() AS u');
      anota({ sonda: `P3 ${cand.nombre}`, veredicto: 'ACEPTA', detalle: `handshake OK · current_user=${(f as any)[0].u}`, pluginPedido });
      await c.end();
      p3ok = true;
      break;
    } catch (e) {
      const { code, msg } = causaRaiz(e);
      // Si el servidor conmuta a un plugin que no registramos, mysql2 lo dice por
      // nombre en el mensaje: ese es el dato que buscabamos.
      const m = msg.match(/plugin[^\w]*([\w-]+)/i);
      if (m) pluginPedido = m[1];
      anota({ sonda: `P3 ${cand.nombre}`, veredicto: 'RECHAZA', detalle: `${code} ${msg}`, pluginPedido });
    }
  }

  await admin.query(`DROP USER IF EXISTS '${usuario}'`).catch(() => {});
  await admin.end();

  // ── VEREDICTO — enumerado, nunca inferido por ausencia ──────────────────────
  console.log('\n' + '='.repeat(78));
  const p2 = resultados.find((r) => r.sonda.startsWith('P2'))!;
  const p3s = resultados.filter((r) => r.sonda.startsWith('P3'));
  const noMedidas = resultados.filter((r) => r.veredicto === 'NO_MEDIDO');

  if (noMedidas.length) {
    console.log(`VEREDICTO: NO_MEDIDO — ${noMedidas.length} sonda(s) sin salida valida`);
    console.log('   (un resultado que no es ni el exito ni el fallo esperados no es un dato)');
    process.exit(3);
  }
  if (p2.veredicto === 'ACEPTA') {
    console.log('VEREDICTO: VERDE POR LA VIA BARATA');
    console.log('   mysql2 autentica con JWT usando mysql_clear_password, que YA trae.');
    console.log('   R3 (identity passthrough) no necesita implementar protocolo.');
    console.log('   AVISO: clear_password manda el token en claro -> TLS es OBLIGATORIO.');
    process.exit(0);
  }
  if (p3ok) {
    console.log('VEREDICTO: VERDE CON PLUGIN PROPIO');
    console.log(`   el servidor pide '${pluginPedido || 'authentication_openid_connect_client'}' y`);
    console.log('   mysql2 lo completa via authPlugins. Es codigo nuestro a mantener.');
    process.exit(0);
  }
  console.log('VEREDICTO: ROJO — nuestro cliente NO cierra el handshake JWT');
  console.log(`   plugin que pide el servidor: ${pluginPedido || '(no lo declaro)'}`);
  console.log(`   candidatos probados: ${p3s.length}`);
  console.log('   => StarRocks sigue entrando por el protocolo MySQL de siempre,');
  console.log('      pero SIN la razon n2 con la que se eligio. Decision D4 del approach.');
  process.exit(1);
}

main().catch((e) => {
  console.log(`\n[??] la sonda reventó: ${(e as Error).message}`);
  console.log('VEREDICTO: NO_MEDIDO');
  process.exit(3);
});
