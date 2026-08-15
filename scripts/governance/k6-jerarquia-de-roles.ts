#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·6 · LA JERARQUÍA DE ROLES — composites en el realm
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k6-jerarquia-de-roles.ts [--aplicar]
//
// ── QUÉ RESUELVE, Y POR QUÉ AQUÍ Y NO EN CLERK ─────────────────────
// Los cinco `ws-*` existen en el realm desde K·1, pero **planos**: medido, 0 composites
// y 0 grupos. Plano significa que `ws-admin` no implica `ws-viewer`, así que a cada
// persona habría que ponerle la lista entera — y el día que alguien ponga una lista
// incompleta, la diferencia no da error: da **menos permisos**, en silencio.
//
// Clerk no sabe modelar esto: sus roles de organización son etiquetas sin relación entre
// sí. Es exactamente la razón por la que la membresía de rol se muda a Keycloak.
//
//   ws-owner  ⊃  ws-admin  ⊃  ws-editor  ⊃  ws-viewer  ⊃  ws-guest
//
// ── ⭐⭐ EL DIVIDENDO: LA CARA NO CAMBIA ────────────────────────────
// Keycloak **expande los composites en el token**: `realm_access.roles` llega con la
// cadena entera. Y `catalog-principal.ts` ya lee ese claim desde K·1. ⇒ modelar la
// jerarquía aquí no obliga a tocar ni una línea de la cara: el token empieza a traer más
// y quien ya lo leía se entera solo.
//
// ⚠️ Es la ÚNICA forma de que un usuario recién creado «nazca con el paradigma correcto»:
//    si se le asigna `ws-admin` antes de que existan los composites, nace plano, y
//    arreglarlo después es reasignar a mano a todo el que ya entró.
//
// ⚠️ Sin `--aplicar` sólo dice qué haría. Idempotente.
// ═══════════════════════════════════════════════════════════════════

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const APLICAR = process.argv.includes('--aplicar');

/**
 * De más poder a menos. Cada uno CONTIENE al siguiente, y sólo al siguiente: la
 * transitividad la resuelve Keycloak al expandir, así que declarar `ws-owner ⊃ ws-viewer`
 * además de `ws-owner ⊃ ws-admin` sería el mismo hecho escrito dos veces — y dos sitios
 * donde una cadena puede quedar a medias.
 */
const CADENA = ['ws-owner', 'ws-admin', 'ws-editor', 'ws-viewer', 'ws-guest'] as const;

interface RolKC { id: string; name: string; composite: boolean }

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

  console.log(`\n⭐⭐⭐ K·6 · jerarquía de roles del realm '${REALM}'`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco (no escribe nada)'}\n`);
  console.log(`   ${CADENA.join('  ⊃  ')}\n`);

  const roles = await (await api('/roles')).json() as RolKC[];
  const porNombre = new Map(roles.map((r) => [r.name, r]));

  // Los cinco tienen que existir. Crearlos aquí sería hacer el trabajo de K·1 a
  // escondidas; si falta uno es que el setup no corrió, y eso hay que verlo.
  const faltan = CADENA.filter((n) => !porNombre.has(n));
  if (faltan.length) {
    console.log(`   ⛔ faltan roles en el realm: ${faltan.join(', ')} — corre k1-setup-sujeto-humano.ts`);
    process.exit(4);
  }

  interface Paso { padre: string; hijo: string; yaEsta: boolean }
  const pasos: Paso[] = [];
  for (let i = 0; i < CADENA.length - 1; i++) {
    const padre = CADENA[i]!, hijo = CADENA[i + 1]!;
    const actuales = await (await api(`/roles/${encodeURIComponent(padre)}/composites`)).json()
      .catch(() => []) as RolKC[];
    pasos.push({ padre, hijo, yaEsta: actuales.some((c) => c.name === hijo) });
  }

  console.log('── PLAN');
  for (const p of pasos) {
    console.log(`   ${p.yaEsta ? '✅ ya está' : '➕ añadir '}  ${p.padre.padEnd(10)} ⊃ ${p.hijo}`);
  }
  const pendientes = pasos.filter((p) => !p.yaEsta);
  console.log(`\n   por hacer: ${pendientes.length} de ${pasos.length}`);

  if (!APLICAR) { console.log('\n   (en seco) con `--aplicar` se aplicaría.\n'); return; }
  if (pendientes.length === 0) { console.log('\n   nada que hacer.\n'); return; }

  console.log('\n── APLICANDO');
  for (const p of pendientes) {
    const hijo = porNombre.get(p.hijo)!;
    const r = await api(`/roles/${encodeURIComponent(p.padre)}/composites`, {
      method: 'POST',
      body: JSON.stringify([{ id: hijo.id, name: hijo.name }]),
    });
    if (!r.ok) throw new Error(`${p.padre} ⊃ ${p.hijo}: ${r.status} ${await r.text()}`);
    console.log(`   ➕ ${p.padre} ⊃ ${p.hijo}`);
  }

  // ── ⭐ VERIFICACIÓN: la EXPANSIÓN, no la declaración ──────────────
  // Que el POST devolviera 204 dice que se aceptó la relación. Lo que hace falta saber
  // es qué expande de verdad `ws-owner`, porque es lo que acabará en el token — y una
  // cadena rota en medio no se ve mirando un solo eslabón.
  console.log('\n── VERIFICACIÓN (expansión real, leída del realm)');
  for (const nombre of CADENA) {
    const comp = await (await api(`/roles/${encodeURIComponent(nombre)}/composites`)).json()
      .catch(() => []) as RolKC[];
    // El endpoint devuelve los hijos DIRECTOS; la cadena se recorre a mano para ver
    // hasta dónde llega de verdad.
    const alcanzados = new Set<string>();
    const pila = comp.map((c) => c.name);
    while (pila.length) {
      const cur = pila.pop()!;
      if (alcanzados.has(cur)) continue;
      alcanzados.add(cur);
      const hijos = await (await api(`/roles/${encodeURIComponent(cur)}/composites`)).json()
        .catch(() => []) as RolKC[];
      for (const h of hijos) pila.push(h.name);
    }
    const esperados = CADENA.slice(CADENA.indexOf(nombre as never) + 1);
    const ok = esperados.every((e) => alcanzados.has(e)) && alcanzados.size === esperados.length;
    console.log(`   ${ok ? '✅' : '⛔'} ${nombre.padEnd(10)} → [${[...alcanzados].join(', ') || '—'}]`);
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// 🪤 `export {}` NO es decorativo: un fichero sin `import` ni `export` es un SCRIPT
// GLOBAL para TypeScript, y sus constantes de nivel superior chocan con las de
// cualquier otro script del proyecto — el error aparece en un fichero ajeno, que es
// donde nadie lo busca. Esto lo convierte en módulo.
export {};
