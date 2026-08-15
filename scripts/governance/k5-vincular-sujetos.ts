#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·5 · EL VÍNCULO — que las personas de Clerk existan en el realm, ligadas
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx dotenv -e .env.local -- \
//     npx tsx scripts/governance/k5-vincular-sujetos.ts            # dice qué haría
//   … k5-vincular-sujetos.ts --aplicar
//
// ── POR QUÉ ESTO ES EL PRERREQUISITO DE TODO ───────────────────────
// Medido el 08-15 contra Keycloak 26.6.4: los tres caminos para que el servidor
// consiga un token de Keycloak **de una persona** chocan con el mismo hecho.
//
//   · brokering por navegador          → crea el vínculo, pero nadie pasa por ahí:
//                                        la app loguea contra Clerk, no contra el realm
//   · external→internal token exchange → EXIGE el vínculo si el usuario ya existe
//                                        (y además: preview+deprecado / experimental)
//   · JWT Authorization Grant (RFC 7523)→ EXIGE el vínculo, no hace JIT
//                                        (`TOKEN_EXCHANGE_STANDARD_V2` y
//                                         `JWT_AUTHORIZATION_GRANT` sí están enabled)
//
// ⇒ **El alta no puede ser JIT.** Tiene que ser explícita, y por Admin API — que es
// soporte de primera y no depende de ningún feature en preview.
//
// El realm hoy: 2 usuarios, **0 con `federatedIdentities`**, **0 con `clerk_user_id`**.
// El IdP `clerk` y el mapper `clerk-user-id` existen desde F·1: lo que no ha pasado
// nunca es una persona por ellos.
//
// ── 🪤 LAS DOS TRAMPAS QUE ESTE SCRIPT EVITA ───────────────────────
//  ⛔⛔ **El `PUT` de usuario de Keycloak REEMPLAZA, no parchea.** Mandar sólo
//     `{attributes}` borra email y nombre, y el síntoma es
//     `invalid_grant: Account is not fully set up` — que no se parece en nada a «le
//     has borrado el perfil». Es lo que muy probablemente se llevó por delante el
//     `clerk_user_id` que F·2 dejó puesto. ⇒ aquí se RELEE la representación entera
//     y se manda mezclada.
//  ⛔ **Emparejar por email es una HEURÍSTICA, no una identidad.** Vincular al
//     usuario equivocado le daría a una persona la identidad de otra — el peor fallo
//     posible de este plano, y silencioso. ⇒ si el emparejamiento es ambiguo o
//     dudoso, **no se toca y se informa**; adivinar no es una opción aquí.
//
// ⚠️ Sin `--aplicar` no escribe nada. Es idempotente.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { getUsersByIds, type ClerkUser } from '@/lib/clerk/backend-api';

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
/**
 * ⭐ El IdP al que se ata a la persona.
 *
 * Por defecto **`clerk-grant`**, el proveedor DEDICADO del canje (K·7), no `clerk`, que es
 * el de brokering por navegador. El JWT Authorization Grant resuelve el proveedor por el
 * `iss` de la aserción y busca al sujeto por el vínculo de ESE proveedor: un vínculo en
 * `clerk` no lo encuentra, y el fallo sería «usuario no vinculado» sobre alguien que sí
 * lo está — mirando el sitio equivocado.
 */
const IDP = process.env.KC_IDP ?? 'clerk-grant';
const APLICAR = process.argv.includes('--aplicar');
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

interface UsuarioKC {
  id: string;
  username: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  attributes?: Record<string, string[]>;
  [k: string]: unknown;
}

interface Miembro {
  clerkId: string;
  email: string;
  nombre: string;
  apellido: string;
  /** El rol de `workspace_members`, ya reducido al MÁS ALTO si hay varios. */
  rol: string;
  /** El rol de realm que le corresponde (`ws-<rol>`). */
  rolRealm: string;
}

// ── ⭐⭐ EL PARADIGMA CON EL QUE NACE UN SUJETO ─────────────────────
//
// Un usuario recién creado tiene que quedar en el estado final, no en uno «que luego
// se completa»: sin credenciales (la identidad viene FEDERADA, no hay contraseña que
// robar), con el email dado por bueno (la autoridad del email es el IdP, no nosotros),
// sin acciones pendientes —una `requiredAction` colgando produce
// `Account is not fully set up`, que no se parece a su causa— y **con su rol de realm
// puesto**, dentro de la jerarquía que K·6 acaba de modelar.
//
// ⚠️ El orden importa: asignar el rol ANTES de que existan los composites deja al
//    usuario plano, y arreglarlo después es reasignar a mano a todo el que ya entró.
//    Por eso K·6 va primero.

/** De más poder a menos — el mismo orden que la cadena de composites de K·6. */
const JERARQUIA = ['owner', 'admin', 'editor', 'viewer', 'guest'] as const;

/**
 * ⚠️⚠️ **Los roles de realm son GLOBALES; los nuestros son POR WORKSPACE.**
 *
 * Si una persona es `admin` en un workspace y `viewer` en otro, el realm no tiene dónde
 * guardar esa diferencia: `ws-admin` a secas significa «admin», sin decir de qué. Aquí se
 * le pone el MÁS ALTO, que es lo único que no le quita nada — pero es una simplificación
 * con fecha de caducidad, y conviene saberla:
 *
 * 🎯 Hoy **no autoriza nada**: la cara ignora `realm_access.roles` y resuelve por
 *    `workspace_members` (`rolesDelPrincipal`). Esto es PREPARACIÓN del plano, no el
 *    plano en vivo. El día que la autorización pase a leer el token, esta línea deja de
 *    ser inocua y hay que modelar el workspace en el nombre del rol o en un grupo.
 */
function rolMasAlto(roles: readonly string[]): string {
  for (const r of JERARQUIA) if (roles.includes(r)) return r;
  return roles[0] ?? 'guest';
}

/** Qué hay que hacerle a un miembro, y por qué. */
interface Accion {
  m: Miembro;
  kc: UsuarioKC | null;
  crear: boolean;
  estamparAtributo: boolean;
  vincular: boolean;
  /** `true` si le falta su rol de realm. */
  asignarRol: boolean;
  /**
   * ⭐⭐ Roles `ws-*` asignados DIRECTAMENTE que ya no le corresponden.
   *
   * Sin esto el script sólo sumaría, y quien baja de `admin` a `viewer` se quedaría con
   * los dos — o sea, seguiría siendo admin. **Un aplicador que sólo concede no es un
   * aplicador: es un acumulador**, y la deriva que produce no da ningún error.
   *
   * ⚠️ Sólo los DIRECTOS: `/role-mappings/realm` devuelve las asignaciones explícitas, no
   * las que vienen por composite. Retirar una derivada sería imposible y querer hacerlo
   * significaría que la jerarquía está mal, no la asignación.
   */
  quitarRoles: string[];
  /** Presente si NO se puede actuar sin riesgo. Bloquea, no se adivina. */
  bloqueo?: string;
}

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password', client_id: 'admin-cli', username: u, password: p,
    }),
  });
  if (!r.ok) throw new Error(`token admin: ${r.status} ${await r.text()}`);
  return (await r.json() as { access_token: string }).access_token;
}

function crearApi(t: string) {
  return async (ruta: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`${BASE}/admin/realms/${REALM}${ruta}`, {
      ...init,
      headers: {
        authorization: `Bearer ${t}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
}

const emailPrincipal = (u: ClerkUser): string =>
  (u.email_addresses.find((e) => e.id === u.primary_email_address_id) ?? u.email_addresses[0])
    ?.email_address?.trim().toLowerCase() ?? '';

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');

  console.log(`\n⭐⭐⭐ K·5 · vincular sujetos Clerk ↔ Keycloak (realm '${REALM}')`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco (no escribe nada)'}\n`);

  // ── ① Los miembros REALES, de la tabla que Clerk mantiene ───────
  const pg = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await pg.connect();
  const { rows } = await pg.query<{ user_id: string; role: string }>(
    `select distinct user_id, role from workspace_members where user_id like 'user_%' order by user_id`);
  await pg.end();

  if (rows.length === 0) {
    console.log('   ⚠️ ningún miembro con id de Clerk en `workspace_members`.\n');
    return;
  }

  // Los datos de la persona los tiene Clerk, no nuestra tabla.
  const clerkUsers = await getUsersByIds(rows.map((r) => r.user_id));
  const porId = new Map(clerkUsers.map((u) => [u.id, u]));

  // Una persona puede tener fila en varios workspaces, con roles distintos. Se agrupa
  // ANTES de construir el plan: sin esto saldrían dos acciones para el mismo sujeto y la
  // segunda pisaría el rol de la primera — el más bajo ganaría por llegar el último.
  const rolesPorUsuario = new Map<string, string[]>();
  for (const r of rows) {
    const rol = (r.role ?? '').trim().toLowerCase().replace(/^org:/, '');
    rolesPorUsuario.set(r.user_id, [...(rolesPorUsuario.get(r.user_id) ?? []), rol]);
  }

  const miembros: Miembro[] = [];
  const sinClerk: string[] = [];
  for (const [userId, roles] of rolesPorUsuario) {
    const u = porId.get(userId);
    if (!u) { sinClerk.push(userId); continue; }
    const rol = rolMasAlto(roles);
    miembros.push({
      clerkId: u.id,
      email: emailPrincipal(u),
      nombre: (u.first_name ?? '').trim(),
      apellido: (u.last_name ?? '').trim(),
      rol: roles.length > 1 ? `${rol} (de ${roles.join('/')})` : rol,
      rolRealm: `ws-${rol}`,
    });
  }
  console.log(`── ① miembros de Clerk: ${miembros.length}` +
    (sinClerk.length ? `  ⚠️ ${sinClerk.length} en la tabla que Clerk ya no conoce: ${sinClerk.join(', ')}` : ''));

  // ── ② El estado del realm ───────────────────────────────────────
  const t = await tokenAdmin();
  const api = crearApi(t);
  const kcUsers = await (await api('/users?briefRepresentation=false&max=500')).json() as UsuarioKC[];

  const porClerkId = new Map<string, UsuarioKC>();
  const porEmail = new Map<string, UsuarioKC[]>();
  for (const u of kcUsers) {
    const cid = u.attributes?.clerk_user_id?.[0];
    if (cid) porClerkId.set(cid, u);
    const e = (u.email ?? '').trim().toLowerCase();
    if (e) porEmail.set(e, [...(porEmail.get(e) ?? []), u]);
  }
  console.log(`── ② usuarios en el realm: ${kcUsers.length}` +
    ` (con clerk_user_id: ${porClerkId.size})`);

  // Los vínculos que ya existen, uno a uno: no hay endpoint de listado global.
  const vinculado = new Set<string>();
  for (const u of kcUsers) {
    const fi = await (await api(`/users/${u.id}/federated-identity`)).json()
      .catch(() => []) as Array<{ identityProvider: string }>;
    if (fi.some((f) => f.identityProvider === IDP)) vinculado.add(u.id);
  }
  console.log(`── ③ usuarios YA vinculados a '${IDP}': ${vinculado.size}\n`);

  // ── ④ Los roles de realm que ya tiene cada uno ──────────────────
  const rolesActuales = new Map<string, string[]>();
  for (const u of kcUsers) {
    const rm = await (await api(`/users/${u.id}/role-mappings/realm`)).json()
      .catch(() => []) as Array<{ name: string }>;
    rolesActuales.set(u.id, rm.map((r) => r.name));
  }
  const rolesDelRealm = await (await api('/roles')).json() as Array<{ id: string; name: string }>;
  const rolPorNombre = new Map(rolesDelRealm.map((r) => [r.name, r]));

  const leRalta = (kc: UsuarioKC | null, rolRealm: string): boolean =>
    !kc || !(rolesActuales.get(kc.id) ?? []).includes(rolRealm);

  /** Los `ws-*` directos que sobran: los que no son el que le toca. */
  const sobrantes = (kc: UsuarioKC | null, rolRealm: string): string[] =>
    !kc ? [] : (rolesActuales.get(kc.id) ?? []).filter((r) => r.startsWith('ws-') && r !== rolRealm);

  // ── ⑤ El plan ───────────────────────────────────────────────────
  const acciones: Accion[] = miembros.map((m) => {
    // El emparejamiento FUERTE: el atributo. Es identidad, no parecido.
    const porAtributo = porClerkId.get(m.clerkId);
    if (porAtributo) {
      return {
        m, kc: porAtributo,
        crear: false,
        estamparAtributo: false,
        vincular: !vinculado.has(porAtributo.id),
        asignarRol: leRalta(porAtributo, m.rolRealm),
        quitarRoles: sobrantes(porAtributo, m.rolRealm),
      };
    }

    // El DÉBIL: el email. Sólo se acepta si es inequívoco.
    const candidatos = m.email ? (porEmail.get(m.email) ?? []) : [];
    if (candidatos.length > 1) {
      return {
        m, kc: null, crear: false, estamparAtributo: false, vincular: false, asignarRol: false, quitarRoles: [],
        bloqueo: `${candidatos.length} usuarios del realm comparten el email ${m.email} ` +
                 `(${candidatos.map((c) => c.username).join(', ')}) — vincular al que no era ` +
                 `le daría a una persona la identidad de otra`,
      };
    }
    if (candidatos.length === 1) {
      const kc = candidatos[0]!;
      const otroClerk = kc.attributes?.clerk_user_id?.[0];
      if (otroClerk && otroClerk !== m.clerkId) {
        return {
          m, kc, crear: false, estamparAtributo: false, vincular: false, asignarRol: false, quitarRoles: [],
          bloqueo: `'${kc.username}' ya lleva el clerk_user_id de OTRA persona (${otroClerk})`,
        };
      }
      return {
        m, kc, crear: false, estamparAtributo: true,
        vincular: !vinculado.has(kc.id),
        asignarRol: leRalta(kc, m.rolRealm),
        quitarRoles: sobrantes(kc, m.rolRealm),
      };
    }

    if (!m.email) {
      return {
        m, kc: null, crear: false, estamparAtributo: false, vincular: false, asignarRol: false, quitarRoles: [],
        bloqueo: 'sin email principal en Clerk: no hay con qué crear el usuario del realm',
      };
    }
    if (!rolPorNombre.has(m.rolRealm)) {
      return {
        m, kc: null, crear: false, estamparAtributo: false, vincular: false, asignarRol: false, quitarRoles: [],
        bloqueo: `el rol de realm '${m.rolRealm}' no existe — nacería sin rol, que es peor ` +
                 `que no nacer: parecería aprovisionado`,
      };
    }
    return { m, kc: null, crear: true, estamparAtributo: true, vincular: true, asignarRol: true, quitarRoles: [] };
  });

  const et = (a: Accion) => {
    if (a.bloqueo) return '⛔ BLOQUEADO';
    const partes = [
      a.crear && 'crear',
      a.estamparAtributo && 'estampar',
      a.vincular && 'vincular',
      a.asignarRol && 'rol',
      a.quitarRoles.length && `-${a.quitarRoles.join('/')}`,
    ].filter(Boolean);
    return partes.length ? `${a.crear ? '➕' : '🔗'} ${partes.join('+')}` : '✅ ya está';
  };

  console.log('── ⑤ PLAN');
  for (const a of acciones) {
    console.log(`   ${et(a).padEnd(30)} ${(a.m.email || '(sin email)').padEnd(30)}` +
                ` ${a.m.rolRealm.padEnd(10)} [${a.m.rol}]`);
    if (a.bloqueo) console.log(`        ↳ ${a.bloqueo}`);
  }
  const resumen = {
    crear: acciones.filter((a) => a.crear).length,
    estampar: acciones.filter((a) => !a.crear && a.estamparAtributo && !a.bloqueo).length,
    vincular: acciones.filter((a) => !a.crear && a.vincular && !a.bloqueo).length,
    rol: acciones.filter((a) => !a.crear && a.asignarRol && !a.bloqueo).length,
    quitar: acciones.filter((a) => a.quitarRoles.length && !a.bloqueo).length,
    yaEsta: acciones.filter((a) => !a.crear && !a.vincular && !a.estamparAtributo && !a.asignarRol && !a.quitarRoles.length && !a.bloqueo).length,
    bloqueados: acciones.filter((a) => a.bloqueo).length,
  };
  console.log(`\n   crear=${resumen.crear} · estampar=${resumen.estampar} · vincular=${resumen.vincular}` +
              ` · rol=${resumen.rol} · retirar-rol=${resumen.quitar} · ya-ok=${resumen.yaEsta} · ⛔ bloqueados=${resumen.bloqueados}`);

  if (!APLICAR) {
    console.log('\n   (en seco) con `--aplicar` se ejecutaría el plan de arriba.\n');
    return;
  }

  // ── ⑥ Aplicar ───────────────────────────────────────────────────
  console.log('\n── ⑥ APLICANDO');
  let ok = 0, fallos = 0;
  for (const a of acciones) {
    if (a.bloqueo) continue;
    const etiqueta = a.m.email || a.m.clerkId;
    try {
      let kcId = a.kc?.id;

      if (a.crear) {
        const r = await api('/users', {
          method: 'POST',
          body: JSON.stringify({
            username: a.m.email,
            email: a.m.email,
            emailVerified: true,          // el IdP es la autoridad del email, no nosotros
            enabled: true,
            firstName: a.m.nombre || undefined,
            lastName: a.m.apellido || undefined,
            attributes: { clerk_user_id: [a.m.clerkId] },
            // 🪤 Sin credenciales y SIN acciones pendientes: la identidad viene federada,
            // no hay contraseña que robar, y una `requiredAction` colgando produce
            // `Account is not fully set up` — un error que no se parece a su causa.
            credentials: [],
            requiredActions: [],
          }),
        });
        if (!r.ok && r.status !== 409) throw new Error(`crear: ${r.status} ${await r.text()}`);
        const loc = r.headers.get('location');
        kcId = loc?.split('/').pop();
        if (!kcId) {
          // 409 o sin `Location`: se relee por username en vez de darlo por hecho.
          const [u] = await (await api(`/users?username=${encodeURIComponent(a.m.email)}&exact=true`)).json() as UsuarioKC[];
          kcId = u?.id;
        }
        if (!kcId) throw new Error('creado pero no se pudo releer su id');
        console.log(`   ➕ ${etiqueta}`);
      } else if (a.estamparAtributo && kcId) {
        // 🪤 RELEER ENTERO Y MEZCLAR. Un PUT con sólo `{attributes}` borra el perfil.
        const actual = await (await api(`/users/${kcId}`)).json() as UsuarioKC;
        const r = await api(`/users/${kcId}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...actual,
            attributes: { ...(actual.attributes ?? {}), clerk_user_id: [a.m.clerkId] },
          }),
        });
        if (!r.ok) throw new Error(`estampar: ${r.status} ${await r.text()}`);
        console.log(`   🏷️  ${etiqueta} ← clerk_user_id`);
      }

      if (a.vincular && kcId) {
        const r = await api(`/users/${kcId}/federated-identity/${IDP}`, {
          method: 'POST',
          body: JSON.stringify({
            identityProvider: IDP,
            userId: a.m.clerkId,        // el `sub` que emitirá Clerk
            userName: a.m.email,
          }),
        });
        // 409 = ya estaba. Es el resultado deseado, no un fallo.
        if (!r.ok && r.status !== 409) throw new Error(`vincular: ${r.status} ${await r.text()}`);
        console.log(`   🔗 ${etiqueta} ← federated-identity '${IDP}'`);
      }

      // ⚠️ Se RETIRA antes de asignar: si fallara a mitad, es preferible quedarse corto
      // de permisos que pasado. El orden inverso deja una ventana con los dos roles.
      for (const sobra of a.quitarRoles) {
        if (!kcId) break;
        const rol = rolPorNombre.get(sobra);
        if (!rol) continue;
        const r = await api(`/users/${kcId}/role-mappings/realm`, {
          method: 'DELETE',
          body: JSON.stringify([{ id: rol.id, name: rol.name }]),
        });
        if (!r.ok) throw new Error(`retirar rol ${sobra}: ${r.status} ${await r.text()}`);
        console.log(`   ➖ ${etiqueta} · ${sobra} retirado`);
      }

      if (a.asignarRol && kcId) {
        const rol = rolPorNombre.get(a.m.rolRealm);
        if (!rol) throw new Error(`el rol '${a.m.rolRealm}' no existe en el realm`);
        const r = await api(`/users/${kcId}/role-mappings/realm`, {
          method: 'POST',
          body: JSON.stringify([{ id: rol.id, name: rol.name }]),
        });
        if (!r.ok) throw new Error(`asignar rol: ${r.status} ${await r.text()}`);
        console.log(`   🎖️  ${etiqueta} ← ${a.m.rolRealm}`);
      }
      ok++;
    } catch (e) {
      fallos++;
      console.log(`   ⛔ ${etiqueta}: ${(e as Error).message.slice(0, 160)}`);
    }
  }

  // ── ⑦ Verificar LEYENDO, no dando por hecho lo que se mandó ─────
  //
  // ⭐ Se comprueba el rol EFECTIVO (`composite`), no el asignado: es el que acabará en
  // `realm_access.roles` del token, y es lo único que dice si K·6 sirvió de algo. Mirar
  // el asignado confirmaría que el POST se aceptó, que no es la pregunta.
  console.log('\n── ⑦ VERIFICACIÓN (releyendo el realm)');
  const despues = await (await api('/users?briefRepresentation=false&max=500')).json() as UsuarioKC[];
  let conAtributo = 0, conVinculo = 0;
  for (const u of despues) {
    const cid = u.attributes?.clerk_user_id?.[0];
    if (cid) conAtributo++;
    const fi = await (await api(`/users/${u.id}/federated-identity`)).json()
      .catch(() => []) as Array<{ identityProvider: string }>;
    const vinc = fi.some((f) => f.identityProvider === IDP);
    if (vinc) conVinculo++;
    const efectivos = await (await api(`/users/${u.id}/role-mappings/realm/composite`)).json()
      .catch(() => []) as Array<{ name: string }>;
    const ws = efectivos.map((r) => r.name).filter((n) => n.startsWith('ws-')).sort();
    console.log(`   ${vinc ? '🔗' : '  '}${cid ? '🏷️ ' : '  '} ${(u.email ?? u.username).padEnd(30)}` +
                ` → [${ws.join(', ') || '⛔ sin rol'}]`);
  }
  console.log(`\n   usuarios=${despues.length} · con clerk_user_id=${conAtributo} · vinculados=${conVinculo}`);
  console.log(`   aplicados=${ok} · fallos=${fallos} · bloqueados=${resumen.bloqueados}\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
