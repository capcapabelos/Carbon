#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/check-cedar.ts
//
// ⭐ **UN FICHERO DE POLÍTICA INVÁLIDO NO DEGRADA EL CATÁLOGO: LO APAGA.**
//
// Lakekeeper, con el authorizer Cedar activo, **falla al arrancar** si alguna
// política es ilegible o inválida — y es lo correcto por su parte: mejor no
// servir que servir sin autorizar. Pero significa que un paréntesis mal puesto
// en este repo tumba el warehouse entero en el siguiente despliegue.
//
// Esta sonda cierra ese hueco: valida la sintaxis **antes** de que la política
// llegue a la máquina.
//
// ── LO QUE ESTA SONDA NO PUEDE COMPROBAR, Y HAY QUE DECIRLO ────────
// Valida que el fichero PARSEA, no que los nombres de acción EXISTAN. Para eso
// haría falta el schema de Cedar de Lakekeeper, y hoy no se puede obtener:
//   · `/management/v1/permissions/cedar/schema` devuelve **404 mientras el
//     backend sea `allow-all`** — sin authorizer cargado no hay schema que
//     publicar (medido 2026-08-04);
//   · y ya nos costó dos nombres inventados (`NamespaceSelectActions`,
//     `GetTableCredentials`), uno de ellos en el `forbid` que más importaba.
//
// ⇒ **Un nombre de acción inexistente pasa esta sonda y no protege nada.** Por
// eso el gate de activación es NEGATIVO y va contra la instalación viva: que
// duck-server NO pueda commitear, que Trino NO pueda hablar directo. En cuanto
// Cedar esté activo, ese endpoint empieza a responder y aquí entra la
// validación de verdad — está anotado en el TODO de abajo.
//
//   npx tsx scripts/governance/check-cedar.ts
// ═══════════════════════════════════════════════════════════════════

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const POLICY_DIR = join(__dirname, '..', '..', 'infra', 'lakekeeper', 'policies');
const PAQUETE = '@cedar-policy/cedar-wasm@4';

/**
 * Carga el validador de Cedar sin tocar `package.json`.
 *
 * Se instala bajo demanda en un directorio de caché: es una herramienta de
 * OPERACIÓN —se usa antes de un despliegue de infraestructura, no en cada
 * build— y meter un wasm de 2 MB en las dependencias del sitio para eso sería
 * pagar en cada instalación de Vercel algo que se usa cuatro veces al año.
 */
function cargarCedar(): any {
  const req = createRequire(__filename);
  try {
    return req('@cedar-policy/cedar-wasm/nodejs');
  } catch {
    /* no está en el repo: se cachea aparte */
  }
  const cache = join(tmpdir(), 'carbon-cedar-wasm');
  if (!existsSync(join(cache, 'node_modules'))) {
    mkdirSync(cache, { recursive: true });
    console.log(`   (instalando ${PAQUETE} en ${cache} — sólo la primera vez)`);
    execFileSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', cache, PAQUETE], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
  }
  return createRequire(join(cache, 'index.js'))('@cedar-policy/cedar-wasm/nodejs');
}

function main() {
  console.log('═══ CEDAR · sintaxis de las políticas del warehouse ═══\n');
  const cedar = cargarCedar();
  console.log(`   cedar ${cedar.getCedarVersion?.() ?? '?'}\n`);

  const ficheros = readdirSync(POLICY_DIR).filter((f) => f.endsWith('.cedar'));
  if (ficheros.length === 0) {
    console.log('❌ no hay ningún .cedar en infra/lakekeeper/policies');
    process.exit(1);
  }

  let fallos = 0;
  for (const f of ficheros) {
    const src = readFileSync(join(POLICY_DIR, f), 'utf-8');
    let r: { type?: string; errors?: unknown };
    try {
      r = cedar.checkParsePolicySet({ staticPolicies: src, templates: {}, templateLinks: [] });
    } catch (e) {
      console.log(`   ❌ ${f} — ${(e as Error).message.slice(0, 160)}`);
      fallos++;
      continue;
    }
    if (r?.type === 'success') {
      // Un recuento crudo, pero suficiente para ver de un vistazo si el fichero
      // que se va a desplegar tiene las reglas que uno cree.
      const permits = (src.match(/^permit\s*\(/gm) ?? []).length;
      const forbids = (src.match(/^forbid\s*\(/gm) ?? []).length;
      console.log(`   ✅ ${f} — ${permits} permit · ${forbids} forbid`);
    } else {
      console.log(`   ❌ ${f} — ${JSON.stringify(r).slice(0, 400)}`);
      fallos++;
    }
  }

  console.log(
    fallos === 0
      ? '\n✅ sintaxis correcta. OJO: esto NO valida que las acciones existan — ver la cabecera.'
      : `\n❌ ${fallos} fichero(s) inválidos. NO despliegues: Lakekeeper no arrancaría.`,
  );
  // TODO(cedar-activo): cuando `authz-backend=cedar` esté en vigor,
  // `/management/v1/permissions/cedar/schema` empieza a responder ⇒ añadir aquí
  // `cedar.validate({ policies, schema })`, que es lo que caza un nombre de
  // acción inventado. Hoy devuelve 404 y no hay contra qué validar.
  process.exit(fallos === 0 ? 0 : 1);
}

main();
