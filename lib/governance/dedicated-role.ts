// ═══════════════════════════════════════════════════════════════════
// lib/governance/dedicated-role.ts
//
// ⭐⭐⭐ G·5 · EL CATALOG ROLE DEDICADO — lo que hay que tener ANTES de la primera
// concesión real.
//
// ── EL PROBLEMA, MEDIDO ────────────────────────────────────────────
// `g3-acoplamiento-de-roles.ts` sobre producción: sólo **2 de 7** catalog_roles
// son exclusivos. Los demás los comparten varios principal_roles:
//
//     writer   ←  etl-engines, warehouse-writer, ws-admin
//     reader   ←  query-engines, sql-editor, ws-editor, ws-viewer
//
// ⇒ Un `GRANT MODIFY ON tabla TO ws-admin` escrito en el catalog_role `writer`
// **también se lo da a `etl-engines` y a `warehouse-writer`**, sin error, sin
// aviso y sin quedar registrado como lo que fue: una concesión a tres.
//
// ⚠️ **No es un defecto de Polaris.** La relación principal_role ↔ catalog_role es
// N:M POR DISEÑO, y es lo que permite definir un paquete de permisos una vez y
// prestarlo. El defecto sería usar el paquete COMPARTIDO como destino de un grant
// explícito: mezcla «lo que este equipo comparte» con «lo que se concedió a este
// equipo en concreto», y una vez mezclados no se pueden separar.
//
// ── LA REGLA ───────────────────────────────────────────────────────
// Un grant explícito NUNCA se escribe en un catalog_role compartido. Va a uno
// **dedicado**: un paquete cuyo único destinatario es ese principal_role.
//
// ── ⭐⭐ Y POR QUÉ SE VUELVE A COMPROBAR CADA VEZ ───────────────────
// El nombre `dedicated:ws-admin` es una **declaración**. Lo que lo hace cierto es
// que tenga exactamente UN binding, y eso puede dejar de ser verdad en cualquier
// momento: basta que alguien —una UI, un script de siembra, un `INSERT` a mano—
// ate un segundo principal_role a él. A partir de ese instante el nombre miente, y
// **miente en la dirección peligrosa**: quien lea `dedicated:` dará por hecho que
// no arrastra a nadie.
//
// ⇒ `assertDedicated` no se ejecuta al crear: se ejecuta **antes de cada
// escritura**. Confiar en el nombre sería exactamente el fallo del que este
// módulo protege, cometido un nivel más arriba.
//
// Módulo PURO: sin I/O. Lo que habla con Postgres es `dedicated-role-queries.ts`.
// ═══════════════════════════════════════════════════════════════════

/**
 * El prefijo que marca un catalog_role dedicado.
 *
 * Lleva `:` a propósito: ninguno de los paquetes escritos a mano lo usa
 * (`reader`, `writer`, `dml-writer`, `catalog-browser`, `maintenance`,
 * `reader-default-schema`), así que un nombre dedicado no puede confundirse de
 * un vistazo con uno compartido — ni al revés.
 */
export const DEDICATED_PREFIX = 'dedicated:';

/** El nombre canónico del catalog_role dedicado de un principal_role. */
export function dedicatedCatalogRoleName(principalRole: string): string {
  const limpio = principalRole.trim();
  if (!limpio) throw new Error('dedicated-role: el principal_role no puede ser vacío');
  if (limpio.startsWith(DEDICATED_PREFIX)) {
    // Anidar el prefijo produciría `dedicated:dedicated:x`, que es un nombre nuevo
    // apuntando a nada. Falla en vez de generar un rol fantasma.
    throw new Error(`dedicated-role: '${principalRole}' ya es un nombre dedicado`);
  }
  // El CHECK de la base acota el nombre a 128 caracteres. Truncar produciría dos
  // principal_roles largos compartiendo rol dedicado — justo el arrastre que esto
  // evita, reintroducido por el generador de nombres.
  const nombre = `${DEDICATED_PREFIX}${limpio}`;
  if (nombre.length > 128) {
    throw new Error(
      `dedicated-role: el nombre '${nombre}' pasa de 128 caracteres — ` +
        `truncarlo haría que dos roles compartieran el dedicado`,
    );
  }
  return nombre;
}

export function isDedicatedName(name: string): boolean {
  return name.startsWith(DEDICATED_PREFIX) && name.length > DEDICATED_PREFIX.length;
}

/** `dedicated:ws-admin` → `ws-admin`. `null` si no es un nombre dedicado. */
export function principalRoleOfDedicated(name: string): string | null {
  return isDedicatedName(name) ? name.slice(DEDICATED_PREFIX.length) : null;
}

/** Un binding tal y como sale de `catalog_role_bindings`, reducido a lo que importa. */
export interface Binding {
  principalRoleId: string;
  principalRoleName?: string;
}

export interface DedicationCheck {
  ok: boolean;
  /** Por qué no, en un motivo que se pueda enseñar. */
  reason?: string;
}

/**
 * ⭐⭐ ¿Es este catalog_role DE VERDAD dedicado a `principalRoleId`?
 *
 * Tres formas de que no lo sea, y las tres se han visto en el plano real:
 *  · **arrastra** — tiene más de un binding ⇒ el grant iría a varios;
 *  · **huérfano** — no tiene ninguno ⇒ el grant no llegaría a nadie, y quedaría
 *    con aspecto de concedido (el permiso inerte);
 *  · **ajeno** — su único binding es de OTRO principal_role ⇒ el grant iría al
 *    equipo equivocado, que es el peor de los tres porque parece que funcionó.
 */
export function checkDedication(
  bindings: readonly Binding[],
  principalRoleId: string,
): DedicationCheck {
  if (bindings.length === 0) {
    return {
      ok: false,
      reason:
        'el catalog_role dedicado no está atado a ningún principal_role: ' +
        'el grant entraría en la tabla y no se lo daría a nadie',
    };
  }
  if (bindings.length > 1) {
    const quienes = bindings.map((b) => b.principalRoleName ?? b.principalRoleId).join(', ');
    return {
      ok: false,
      reason:
        `el catalog_role se llama dedicado pero lo comparten ${bindings.length} principal_roles ` +
        `(${quienes}) — conceder aquí se lo daría a todos ellos`,
    };
  }
  if (bindings[0]!.principalRoleId !== principalRoleId) {
    return {
      ok: false,
      reason:
        `el catalog_role está atado a otro principal_role ` +
        `(${bindings[0]!.principalRoleName ?? bindings[0]!.principalRoleId}), no a ${principalRoleId}`,
    };
  }
  return { ok: true };
}

/** La versión que LANZA, para usar en la puerta de escritura. */
export function assertDedicated(
  bindings: readonly Binding[],
  principalRoleId: string,
): void {
  const r = checkDedication(bindings, principalRoleId);
  if (!r.ok) throw new Error(`grant a rol no dedicado: ${r.reason}`);
}
