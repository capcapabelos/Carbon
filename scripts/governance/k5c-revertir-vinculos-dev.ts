#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⛔ K·5·c · REVERTIR los vínculos hechos con ids de la instancia EQUIVOCADA
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k5c-revertir-vinculos-dev.ts [--aplicar]
//
// ── EL ERROR QUE ESTO DESHACE ──────────────────────────────────────
// K·5 se corrió con la `CLERK_SECRET_KEY` de **.env.local**, que es de una instancia
// de DESARROLLO (`still-pika-81.clerk.accounts.dev`). El IdP `clerk` del realm corredura
// la instancia **LIVE** (`clerk.paladio.io`, la que sirve app.paladio.io).
//
// ⇒ Los `federated-identity` creados llevan `userId` = ids de DEV, y el `sub` que
// emitirá la instancia live para esas mismas personas es OTRO. Los vínculos no casarán
// nunca. Y lo mismo el atributo `clerk_user_id`.
//
// ⚠️ **No es inofensivo dejarlo.** El JWT Authorization Grant empareja por el `sub` de
// la aserción contra el vínculo: un vínculo con el id equivocado no da error de
// configuración —da un «usuario no encontrado» en el canje, que manda a buscar el fallo
// al sitio donde no está—. Y si algún día coincidieran dos ids, sería peor.
//
// ── LO QUE **NO** BORRA ────────────────────────────────────────────
// Los usuarios del realm y sus roles se quedan: los emails son de personas reales, la
// jerarquía de K·6 es correcta y no depende de la instancia. Lo único que sobra es el
// PUENTE mal atado. Borrar los usuarios obligaría a reasignar roles a mano después.
//
// 🪤 Y por eso el criterio de borrado es explícito —los ids conocidos de dev— y no
//    «todos los vínculos»: un barrido que se lleve por delante un vínculo correcto
//    creado más tarde sería este mismo error, en la dirección contraria.
//
// ⚠️ Sin `--aplicar` sólo dice qué haría.
// ═══════════════════════════════════════════════════════════════════

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const IDP = 'clerk';
const APLICAR = process.argv.includes('--aplicar');

/** Los ids que K·5 escribió, todos de `still-pika-81.clerk.accounts.dev`. */
const IDS_DE_DEV = new Set([
  'user_3AaI8oSNZdw66cAiJlCyyAximhe',
  'user_3BidLLe6qkqiFWLgxk9uirk01Ob',
  'user_3BvRog3jTqaGU9WzI7DBPwotSms',
  'user_3COANm7uXTYcN1dDdVkYgQ21Chs',
  'user_3DOJCcv3wXJU0cTrRyj3HHNyf19',
]);

interface UsuarioKC {
  id: string;
  username: string;
  email?: string;
  attributes?: Record<string, string[]>;
  [k: string]: unknown;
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

async function main(): Promise<void> {
  const t = await tokenAdmin();
  const api = async (ruta: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`${BASE}/admin/realms/${REALM}${ruta}`, {
      ...init,
      headers: {
        authorization: `Bearer ${t}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });

  console.log(`\n⛔ K·5·c · revertir vínculos de la instancia equivocada`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco (no escribe nada)'}\n`);

  const users = await (await api('/users?briefRepresentation=false&max=500')).json() as UsuarioKC[];

  interface Objetivo { u: UsuarioKC; quitarVinculo: boolean; quitarAtributo: boolean; idDev: string }
  const objetivos: Objetivo[] = [];

  for (const u of users) {
    const fi = await (await api(`/users/${u.id}/federated-identity`)).json()
      .catch(() => []) as Array<{ identityProvider: string; userId: string }>;
    const vinc = fi.find((f) => f.identityProvider === IDP && IDS_DE_DEV.has(f.userId));
    const attr = u.attributes?.clerk_user_id?.[0];
    const attrEsDev = Boolean(attr && IDS_DE_DEV.has(attr));
    if (vinc || attrEsDev) {
      objetivos.push({
        u,
        quitarVinculo: Boolean(vinc),
        quitarAtributo: attrEsDev,
        idDev: vinc?.userId ?? attr ?? '',
      });
    }
  }

  console.log('── PLAN');
  if (objetivos.length === 0) console.log('   (nada que revertir)');
  for (const o of objetivos) {
    const qs = [o.quitarVinculo && 'vínculo', o.quitarAtributo && 'clerk_user_id'].filter(Boolean);
    console.log(`   ➖ ${(o.u.email ?? o.u.username).padEnd(30)} quitar ${qs.join(' + ').padEnd(24)} (id dev ${o.idDev})`);
  }
  console.log(`\n   a revertir: ${objetivos.length}`);
  console.log('   se CONSERVAN: los usuarios del realm y sus roles (K·6 no depende de la instancia)');

  if (!APLICAR || objetivos.length === 0) {
    if (!APLICAR) console.log('\n   (en seco) con `--aplicar` se revertiría.\n');
    return;
  }

  console.log('\n── APLICANDO');
  for (const o of objetivos) {
    const etiqueta = o.u.email ?? o.u.username;
    if (o.quitarVinculo) {
      const r = await api(`/users/${o.u.id}/federated-identity/${IDP}`, { method: 'DELETE' });
      if (!r.ok && r.status !== 404) throw new Error(`quitar vínculo ${etiqueta}: ${r.status} ${await r.text()}`);
      console.log(`   ➖ ${etiqueta} · vínculo '${IDP}' retirado`);
    }
    if (o.quitarAtributo) {
      // 🪤 Releer entero y mezclar: un PUT con sólo `{attributes}` borra el perfil.
      const actual = await (await api(`/users/${o.u.id}`)).json() as UsuarioKC;
      const attrs = { ...(actual.attributes ?? {}) };
      delete attrs.clerk_user_id;
      const r = await api(`/users/${o.u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...actual, attributes: attrs }),
      });
      if (!r.ok) throw new Error(`quitar atributo ${etiqueta}: ${r.status} ${await r.text()}`);
      console.log(`   ➖ ${etiqueta} · clerk_user_id retirado`);
    }
  }

  // ── Verificación, releyendo ──────────────────────────────────────
  console.log('\n── VERIFICACIÓN');
  const despues = await (await api('/users?briefRepresentation=false&max=500')).json() as UsuarioKC[];
  let vinculos = 0, atributos = 0;
  for (const u of despues) {
    if (u.attributes?.clerk_user_id?.[0]) atributos++;
    const fi = await (await api(`/users/${u.id}/federated-identity`)).json()
      .catch(() => []) as Array<{ identityProvider: string }>;
    if (fi.some((f) => f.identityProvider === IDP)) vinculos++;
    const roles = await (await api(`/users/${u.id}/role-mappings/realm/composite`)).json()
      .catch(() => []) as Array<{ name: string }>;
    const ws = roles.map((r) => r.name).filter((n) => n.startsWith('ws-')).sort();
    console.log(`   ${(u.email ?? u.username).padEnd(30)} vínculo=${fi.length ? 'sí' : 'no '} · roles=[${ws.join(', ') || '—'}]`);
  }
  console.log(`\n   usuarios=${despues.length} · con clerk_user_id=${atributos} · vinculados=${vinculos}`);
  console.log('   ⇒ los roles siguen puestos: rehacer K·5 con la instancia live sólo tendrá que atar el puente.\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// 🪤 `export {}` NO es decorativo: un fichero sin `import` ni `export` es un SCRIPT
// GLOBAL para TypeScript, y sus constantes de nivel superior chocan con las de
// cualquier otro script del proyecto — el error aparece en un fichero ajeno, que es
// donde nadie lo busca. Esto lo convierte en módulo.
export {};
