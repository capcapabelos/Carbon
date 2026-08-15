#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ K·8 · LA PLANTILLA JWT DE CLERK — la aserción que Keycloak aceptará
//
//   CLERK_SECRET_KEY=sk_live_… npx tsx scripts/governance/k8-plantilla-jwt-clerk.ts [--aplicar]
//
// El canje (K·7) quedó configurado y verde hasta la firma. Lo único que falta del lado de
// Clerk es que el token que emite lleve el `aud` correcto: por defecto un token de sesión
// de Clerk **no tiene a Keycloak por audiencia**, y sin eso la aserción se rechaza aunque
// la firma sea buena.
//
// ── POR QUÉ UNA PLANTILLA Y NO EL TOKEN DE SESIÓN ──────────────────
// El `aud` es lo que impide que un token emitido para otra cosa valga aquí. Reutilizar el
// token de sesión tal cual —si Keycloak lo aceptara— convertiría cualquier token de Clerk
// en una llave del catálogo. La plantilla hace explícito **para quién** es ese token.
//
// ⚠️ La clave NO se guarda en ningún fichero: se lee del entorno. Y es de la instancia
//    **live** (`clerk.paladio.io`), que es la que federa el realm — la de `.env.local` es
//    de desarrollo y sus tokens llevan otro `iss`.
//
// ⚠️ Sin `--aplicar` sólo dice qué haría. Idempotente: si la plantilla existe, la ajusta.
// ═══════════════════════════════════════════════════════════════════

const KEY = process.env.CLERK_SECRET_KEY;
const APLICAR = process.argv.includes('--aplicar');

const NOMBRE = 'keycloak';
const AUD = process.env.KC_AUDIENCE
  ?? 'https://charming-consideration-production.up.railway.app/realms/lakehouse';

interface Plantilla {
  id: string; name: string; claims: Record<string, unknown>;
  lifetime: number; allowed_clock_skew: number;
}

async function clerk<T>(ruta: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const r = await fetch(`https://api.clerk.com/v1${ruta}`, {
    ...init,
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  return { status: r.status, body: await r.json().catch(() => null) as T };
}

async function main(): Promise<void> {
  if (!KEY) throw new Error('falta CLERK_SECRET_KEY');
  if (!KEY.startsWith('sk_live_')) {
    // 🪤 La instancia importa: el realm federa `clerk.paladio.io`, y una plantilla creada
    // en la instancia de desarrollo emitiría tokens con otro `iss` que Keycloak no
    // reconoce. Fallar aquí evita crear la plantilla correcta en el sitio equivocado.
    throw new Error(`la clave es '${KEY.slice(0, 8)}…': esta plantilla va en la instancia LIVE`);
  }

  console.log(`\n⭐⭐ K·8 · plantilla JWT '${NOMBRE}'`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco'}`);
  console.log(`   aud : ${AUD}\n`);

  const { status, body: existentes } = await clerk<Plantilla[]>('/jwt_templates');
  if (status !== 200 || !Array.isArray(existentes)) {
    throw new Error(`no se pudieron listar las plantillas: ${status} ${JSON.stringify(existentes).slice(0, 200)}`);
  }
  console.log(`── plantillas actuales: ${existentes.length}`);
  for (const p of existentes) console.log(`   · ${p.name}  (aud=${JSON.stringify(p.claims?.aud) ?? '—'})`);

  const ya = existentes.find((p) => p.name === NOMBRE) ?? null;
  const cuerpo = {
    name: NOMBRE,
    claims: { aud: AUD },
    // Corta: la aserción es un vale de un solo canje, no una credencial de sesión. Cuanto
    // menos viva, menos vale robarla.
    lifetime: 60,
    // La tolerancia de reloj real la pone Keycloak (`allowedClockSkew=60` en el IdP);
    // aquí se deja el mínimo para no ensanchar la ventana dos veces.
    allowed_clock_skew: 5,
  };

  console.log(`\n── PLAN: ${ya ? `actualizar '${NOMBRE}' (id ${ya.id})` : `crear '${NOMBRE}'`}`);
  if (!APLICAR) { console.log('\n   (en seco) con `--aplicar` se aplicaría.\n'); return; }

  const r = ya
    ? await clerk<Plantilla>(`/jwt_templates/${ya.id}`, { method: 'PATCH', body: JSON.stringify(cuerpo) })
    : await clerk<Plantilla>('/jwt_templates', { method: 'POST', body: JSON.stringify(cuerpo) });

  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  console.log(`   ✅ ${ya ? 'actualizada' : 'creada'}: id=${r.body.id}`);

  // Verificación releyendo: que el PATCH devolviera 200 no dice qué quedó guardado.
  const { body: despues } = await clerk<Plantilla[]>('/jwt_templates');
  const v = (despues ?? []).find((p) => p.name === NOMBRE);
  console.log(`\n── VERIFICACIÓN (releída de Clerk)`);
  console.log(`   ${v ? '✅' : '⛔'} ${NOMBRE}  aud=${JSON.stringify(v?.claims?.aud)}  lifetime=${v?.lifetime}s`);
  console.log(`\n   uso en el servidor:  const { getToken } = await auth();`);
  console.log(`                        await getToken({ template: '${NOMBRE}' })\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// 🪤 `export {}` NO es decorativo: un fichero sin `import` ni `export` es un SCRIPT
// GLOBAL para TypeScript, y sus constantes de nivel superior chocan con las de
// cualquier otro script del proyecto — el error aparece en un fichero ajeno, que es
// donde nadie lo busca. Esto lo convierte en módulo.
export {};
