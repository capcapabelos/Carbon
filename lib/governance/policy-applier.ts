// ═══════════════════════════════════════════════════════════════════
// lib/governance/policy-applier.ts
//
// ⭐⭐⭐ F·2 · EL APLICADOR DE POLÍTICA DE CELDA — de políticas efectivas a
// *(filtros de fila, máscaras de columna)*.
//
// ── POR QUÉ ESTA FIRMA, Y NO OTRA ──────────────────────────────────
// `plano-gobernado-approach.md` §7·bis lo dejó escrito antes de existir:
//
//   «El aplicador debe recibir *(principal, objetos resueltos, política)* y devolver
//    *(filtros, máscaras)* — sin saber quién lo llama. Así el día que el catálogo
//    planifique, se mueve la llamada y no se reescribe la lógica.»
//
// Eso no es una preferencia de estilo: es la única defensa contra el riesgo de la salida
// **A** (aplicar en el motor), que es *«impuesto por motor: cada motor nuevo obliga a
// reimplementarlo»*. Con el reparto ya decidido —Spark cómputo, StarRocks serving— dos
// motores serían dos implementaciones de la misma política, que es la definición de
// divergencia.
//
// ⇒ Este módulo es **PURO**: sin I/O, sin `async`, sin saber si lo llama la puerta, un
// motor o —el día que Gravitino sirva `POST …/plan`— el propio catálogo. Quien lee las
// políticas es `policy-queries.ts`; quien las resuelve por la cadena es `policy.ts`.
// Aquí sólo se decide **qué restringe a quién**.
//
// ⚠️ **Y el `/plan` no existe todavía**: medido el 2026-08-14 contra Gravitino 1.2.0 en
// producción, **8 variantes de ruta y cuerpo, las 8 “ruta no registrada”**, pese a que su
// `/v1/config` lo ANUNCIA. Ver `scan-planning-anunciado-no-servido`. Por eso la salida A
// es hoy la única, y por eso importa tanto que esta pieza sea mudable.
//
// ── LAS TRES DECISIONES DE SEGURIDAD ───────────────────────────────
//  ①  **Los filtros se ACUMULAN con `AND`** (`union`, no `override`): un nivel más
//     específico sólo puede restringir MÁS, nunca abrir. Ver `policy.ts`.
//  ②  **Se falla CERRADO**: una política que no se puede aplicar no se ignora — se
//     convierte en `1 = 0`. Una política rota tiene que cerrar, no abrir; si se ignorase,
//     el fallo sería *invisible y en la dirección peligrosa*.
//  ③  **Ante dos máscaras para la misma columna gana la MÁS RESTRICTIVA**, no la más
//     específica. Con «la más específica» un adjunto en el dataset podría destapar lo que
//     el workspace tapó, que es ① otra vez por la puerta de atrás.
// ═══════════════════════════════════════════════════════════════════

import { effectivePoliciesOfType, type EffectivePolicy, type SecurableRef } from './policy';

// ── Lo que entra ───────────────────────────────────────────────────

export interface PrincipalContexto {
  userId: string;
  /**
   * Los roles del principal **ya resueltos**. El aplicador no consulta la retícula:
   * la recibe. Es lo que lo mantiene puro y probable sin base de datos.
   *
   * ⚠️ Hoy la retícula no concede por objeto —medido el 08-14: `securable_kind` sólo
   * tiene `workspace` y `schema`, y ningún humano tiene `TABLE_WRITE_DATA`—, así que
   * estos roles vienen del workspace. Cuando se pueble el alcance de objeto, cambia
   * quién llena esta lista, no este módulo.
   */
  roles: readonly string[];
}

export interface ObjetoResuelto {
  datasetId: string;
  /** Cómo se nombra en la consulta: es lo que un reescritor tendría que envolver. */
  referencia: string;
  /** Las políticas efectivas de ESE dataset, ya resueltas por su cadena. */
  politicas: readonly EffectivePolicy[];
}

// ── Lo que sale ────────────────────────────────────────────────────

export interface Mascara {
  columna: string;
  /** La expresión que sustituye a la columna. */
  expresion: string;
}

/** De dónde salió cada restricción. Sin esto, «por qué no veo esta fila» no tiene
 *  respuesta — y esa pregunta es media trazabilidad. */
export interface Procedencia {
  tipo: 'row_filter' | 'column_mask';
  policyId: string;
  policyName: string;
  origen: SecurableRef;
  heredada: boolean;
  /** Presente sólo cuando la política se DESCARTÓ, con el motivo. */
  descartada?: string;
}

export interface RestriccionDeObjeto {
  datasetId: string;
  referencia: string;
  /** Predicados a unir con `AND`. Vacío = sin filtro. */
  filtros: string[];
  mascaras: Mascara[];
  procedencia: Procedencia[];
}

export interface Aplicacion {
  restricciones: RestriccionDeObjeto[];
  /** `true` si alguna política falló cerrado. El llamante debería registrarlo: es un
   *  dato de operación, no de usuario — significa que hay una política mal escrita. */
  huboFalloCerrado: boolean;
}

// ── El cerco del SQL ───────────────────────────────────────────────
//
// ⚠️ **Esto NO es un parser, y no pretende serlo.** El predicado de una política es SQL
// escrito por una persona con `POLICY_CREATE`; el cerco real es ese privilegio, no esta
// expresión regular. Lo que se corta aquí es lo que jamás tiene sentido dentro de un
// predicado —terminadores de sentencia y comentarios— porque son las formas con las que
// un descuido se convierte en otra sentencia. Un día esto lo hará el tokenizador propio
// (`carbon-sql-parser-decision`); hasta entonces, cortar por lo evidente y **fallar
// cerrado** es mejor que confiar.

const PROHIBIDO = /;|--|\/\*|\*\//;

/** El predicado si es aceptable; `null` si no — y `null` significa CERRAR, no ignorar. */
function predicadoAceptable(p: string): string | null {
  const t = p.trim();
  if (!t) return null;
  if (PROHIBIDO.test(t)) return null;
  return t;
}

/** Lo aplica `null` a todo: la forma de cerrar sin depender del dialecto. */
const CERRADO = '1 = 0';

// ── Las máscaras ───────────────────────────────────────────────────
//
// El orden es el de RESTRICCIÓN, de más a menos, y es lo que resuelve el empate de la
// decisión ③. `null` tapa el valor entero; `redact` deja ver que había algo; `hash`
// conserva la igualdad (se puede agrupar y unir, pero no leer); `expression` es lo que
// diga quien la escribió, así que es la menos restrictiva por definición.
const ORDEN_RESTRICCION = ['null', 'redact', 'hash', 'expression'] as const;
type Enmascarado = (typeof ORDEN_RESTRICCION)[number];

function expresionDeMascara(columna: string, masking: Enmascarado, expresion?: string): string | null {
  switch (masking) {
    case 'null': return 'NULL';
    case 'redact': return "'***'";
    // `sha2` es de Spark SQL, que ES el dialecto de Carbon (`carbon-sql-dialect-pillar`).
    // Si algún día hay un segundo motor, esta línea es exactamente el punto que hay que
    // dialectar — y está aquí sola, a propósito.
    case 'hash': return `sha2(CAST(${columna} AS STRING), 256)`;
    case 'expression': return expresion ? predicadoAceptable(expresion) : null;
  }
}

// ── El aplicador ───────────────────────────────────────────────────

interface ContenidoFiltro { predicate?: unknown; exceptRoles?: unknown }
interface ContenidoMascara { column?: unknown; masking?: unknown; expression?: unknown; exceptRoles?: unknown }

/** ¿Está el principal exento de esta política? */
function exento(principal: PrincipalContexto, exceptRoles: unknown): boolean {
  if (!Array.isArray(exceptRoles) || exceptRoles.length === 0) return false;
  const suyos = new Set(principal.roles.map((r) => r.toLowerCase()));
  return exceptRoles.some((r) => typeof r === 'string' && suyos.has(r.toLowerCase()));
}

/**
 * ⭐ Traduce las políticas efectivas de cada objeto a filtros y máscaras.
 *
 * Función **pura**: mismos argumentos, misma salida, sin tocar red ni base de datos.
 * Es lo que permite probar la política de celda entera sin levantar nada.
 */
export function aplicarPoliticaDeCelda(
  principal: PrincipalContexto,
  objetos: readonly ObjetoResuelto[],
): Aplicacion {
  let huboFalloCerrado = false;
  const restricciones: RestriccionDeObjeto[] = [];

  for (const obj of objetos) {
    const filtros: string[] = [];
    const procedencia: Procedencia[] = [];
    /** columna → la máscara vigente y cuánto restringe (índice menor = más restrictiva). */
    const porColumna = new Map<string, { mascara: Mascara; rango: number }>();

    // ── los filtros de fila ────────────────────────────────────────────────────
    for (const ef of effectivePoliciesOfType(obj.politicas, 'row_filter')) {
      const c = (ef.policy.content ?? {}) as ContenidoFiltro;
      const base: Procedencia = {
        tipo: 'row_filter',
        policyId: ef.policy.id,
        policyName: ef.policy.name,
        origen: ef.source,
        heredada: ef.inherited,
      };
      if (exento(principal, c.exceptRoles)) {
        procedencia.push({ ...base, descartada: 'el principal está exento por rol' });
        continue;
      }
      const pred = typeof c.predicate === 'string' ? predicadoAceptable(c.predicate) : null;
      if (!pred) {
        // Decisión ②: cerrar, no ignorar.
        filtros.push(CERRADO);
        huboFalloCerrado = true;
        procedencia.push({ ...base, descartada: 'predicado inválido o inseguro ⇒ se cierra' });
        continue;
      }
      // Paréntesis SIEMPRE: sin ellos, un predicado con `OR` se asocia mal al unir con
      // `AND` y el filtro se abre. Es el fallo silencioso clásico de esta técnica.
      filtros.push(`(${pred})`);
      procedencia.push(base);
    }

    // ── las máscaras de columna ────────────────────────────────────────────────
    for (const ef of effectivePoliciesOfType(obj.politicas, 'column_mask')) {
      const c = (ef.policy.content ?? {}) as ContenidoMascara;
      const base: Procedencia = {
        tipo: 'column_mask',
        policyId: ef.policy.id,
        policyName: ef.policy.name,
        origen: ef.source,
        heredada: ef.inherited,
      };
      const columna = typeof c.column === 'string' ? c.column.trim() : '';
      const masking = String(c.masking) as Enmascarado;
      const rango = ORDEN_RESTRICCION.indexOf(masking);

      if (!columna || rango < 0) {
        procedencia.push({ ...base, descartada: 'columna o tipo de máscara inválidos' });
        huboFalloCerrado = true;
        continue;
      }
      if (exento(principal, c.exceptRoles)) {
        procedencia.push({ ...base, descartada: 'el principal está exento por rol' });
        continue;
      }
      const expr = expresionDeMascara(columna, masking, typeof c.expression === 'string' ? c.expression : undefined);
      if (!expr) {
        // Cerrar también aquí: una máscara que no se puede construir tapa del todo.
        const previo = porColumna.get(columna.toLowerCase());
        if (!previo || previo.rango > 0) {
          porColumna.set(columna.toLowerCase(), { mascara: { columna, expresion: 'NULL' }, rango: 0 });
        }
        huboFalloCerrado = true;
        procedencia.push({ ...base, descartada: 'expresión inválida o insegura ⇒ se tapa entera' });
        continue;
      }

      // Decisión ③: gana la más restrictiva, no la más específica.
      const previo = porColumna.get(columna.toLowerCase());
      if (!previo || rango < previo.rango) {
        porColumna.set(columna.toLowerCase(), { mascara: { columna, expresion: expr }, rango });
      }
      procedencia.push(base);
    }

    restricciones.push({
      datasetId: obj.datasetId,
      referencia: obj.referencia,
      filtros,
      // Salida estable: por nombre de columna. Un aplicador no determinista no se puede probar.
      mascaras: [...porColumna.values()].map((v) => v.mascara).sort((a, b) => a.columna.localeCompare(b.columna)),
      procedencia,
    });
  }

  return { restricciones, huboFalloCerrado };
}

/**
 * El predicado único de un objeto: sus filtros unidos con `AND`, o `null` si no tiene.
 *
 * Se ofrece aparte —y no se devuelve ya unido— porque **quien aplica decide la forma**:
 * la puerta lo mete en un `WHERE`, y un catálogo que planificara lo usaría como
 * expresión de poda. Unirlo aquí presupondría el consumidor, que es justo lo que este
 * módulo evita.
 */
export function predicadoUnico(r: RestriccionDeObjeto): string | null {
  if (r.filtros.length === 0) return null;
  return r.filtros.join(' AND ');
}
