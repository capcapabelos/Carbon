// lib/warehouse/query/plan-reader.ts
// ============================================================================
// ⭐⭐ P·2 · EL LECTOR DE PLANES — texto del plan → `HechosDelPlan`.
// ============================================================================
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §5·2.
// Se prueba EN FRÍO contra `plan-fixtures.json` (P·1). Cero red, cero motor.
//
// ── ES EL ÚNICO SITIO QUE VE TEXTO DE PLAN ───────────────────────────────────
//
// Y sí, **sigue siendo extracción de texto**; no se disimula. Lo que cambia es de qué
// texto: el SQL del usuario es irregular y adversarial; el plan lo escribe **una
// máquina**, es regular, va versionado con el motor —lo guarda el bundle de C5— y sobre
// todo **no puede discrepar del motor sobre qué significa la query, porque ES el motor**.
//
// ── LA REGLA DE SEGURIDAD, Y POR QUÉ NO ES «RECONOCERLO TODO» ────────────────
//
// Un plan real trae decenas de nodos (`Project`, `Filter`, `Sort`, `Aggregate`,
// `Window`…). Exigir conocerlos todos rompería el editor en la primera query rara, y
// **no compra seguridad**: un `Sort` no mete datos.
//
// ⇒ La frontera se pone donde importa: **un nodo que puede INTRODUCIR DATOS tiene que
// estar reconocido**. Todo lo que huela a relación, tabla o identificador y no esté en
// la lista blanca **rechaza la query** (`forma-desconocida`). Lo que sólo transforma se
// atraviesa sin mirarlo.
//
// ── ⭐⭐ Y EL TERCER DESENLACE, QUE P·1 DESCUBRIÓ ────────────────────────────
//
// `EXPLAIN` puede **tener éxito y devolver un ERROR DE PLANIFICACIÓN como texto** — ni
// `ParseException` ni plan (medido con `WITH diets AS (…) DELETE FROM diets`). Si el
// lector devolviera ahí «sin hechos», la puerta autorizaría una query que aparenta **no
// tocar nada**: *fail-OPEN*, justo lo contrario de lo que este diseño promete.
// Se detecta explícitamente y se rechaza.

import type { HechosDelPlan, LecturaDelPlan, Ref, Verbo } from './plan-facts';

// ── El vocabulario del plan ──────────────────────────────────────────────────

/** Nodos raíz que son un COMANDO, con el verbo que declaran. Lista cerrada. */
const COMANDOS: Record<string, Verbo> = {
  UpdateTable: 'UPDATE',
  DeleteFromTable: 'DELETE',
  MergeIntoTable: 'MERGE',
  InsertIntoStatement: 'INSERT',
  InsertIntoStatements: 'INSERT',
  CreateTableAsSelect: 'CTAS',
  ReplaceTableAsSelect: 'CTAS',
  CreateTable: 'CREATE_TABLE',
  ReplaceTable: 'CREATE_TABLE',
  // ⭐ P·5 · el DDL de esquema. Los cuatro nodos, medidos en P·1 contra el motor real
  // (`p1-inventario-verbos.py`), plantean la misma pregunta a la puerta y exigen la
  // misma reconciliación en Index, así que comparten verbo.
  AddColumns: 'ALTER_SCHEMA',
  DropColumns: 'ALTER_SCHEMA',
  RenameColumn: 'ALTER_SCHEMA',
  AlterColumns: 'ALTER_SCHEMA',
};

/** Nodos raíz que son una CONSULTA. Todo esto significa `SELECT`. */
const CONSULTA = new Set([
  'Project', 'Filter', 'Sort', 'Aggregate', 'Union', 'Distinct', 'Join',
  'GlobalLimit', 'LocalLimit', 'Offset', 'Except', 'Intersect', 'SubqueryAlias',
  'Window', 'Generate', 'Repartition', 'RepartitionByExpression', 'WithCTE',
  'Sample', 'Tail', 'Deduplicate', 'Unpivot', 'LateralJoin',
]);

/**
 * ⭐ Nodos que pueden INTRODUCIR DATOS. **Ésta es la lista que protege.**
 *
 * Cualquier nodo cuyo nombre huela a datos (`…Relation`, `…Table…`, `…Identifier`) y no
 * esté aquí hace fallar la lectura. Crecerla es una decisión consciente, no un parche:
 * cada entrada dice qué aporta.
 */
const INTRODUCEN_DATOS: Record<string, 'referencia' | 'funcion' | 'destino' | 'inerte' | 'comando'> = {
  UnresolvedRelation: 'referencia',
  UnresolvedTableValuedFunction: 'funcion',
  UnresolvedIdentifier: 'destino',
  // Datos LITERALES del propio SQL: no son del Warehouse y no hay nada que autorizar.
  UnresolvedInlineTable: 'inerte',
  LocalRelation: 'inerte',
  OneRowRelation: 'inerte',
  // Los comandos llevan «Table» en el nombre y ya los cubre COMANDOS.
  // ⭐ P·5 · el DDL de esquema nombra su tabla con `UnresolvedTable`, NO con
  // `UnresolvedRelation` — medido en P·1. Es una referencia como cualquier otra: la
  // puerta tiene que autorizarla igual.
  UnresolvedTable: 'referencia',
  AddColumns: 'comando',
  DropColumns: 'comando',
  RenameColumn: 'comando',
  AlterColumns: 'comando',
  UpdateTable: 'comando',
  DeleteFromTable: 'comando',
  MergeIntoTable: 'comando',
  InsertIntoStatement: 'comando',
  InsertIntoStatements: 'comando',
  CreateTableAsSelect: 'comando',
  ReplaceTableAsSelect: 'comando',
  CreateTable: 'comando',
  ReplaceTable: 'comando',
};

/** ¿El nombre de este nodo pretende traer datos? Deliberadamente amplio: ante la duda,
 *  que caiga en la lista blanca y se decida a conciencia. */
const huelaADatos = (n: string) => /Relation|Table|Identifier/i.test(n);

// ── Lectura ──────────────────────────────────────────────────────────────────

/** Parte `main, default, mi tabla` en sus segmentos. */
const partes = (dentro: string): Ref =>
  dentro.split(',').map((s) => s.trim()).filter(Boolean);

/** El nombre del nodo de una línea, sin el prefijo del árbol ni la comilla del parser. */
function nombreDeNodo(linea: string): string | null {
  const m = linea.match(/^[\s:+|-]*'?([A-Za-z][A-Za-z0-9_]*)/);
  return m ? m[1]! : null;
}

/**
 * ⭐ La raíz EFECTIVA: si el plan empieza por un bloque `CTE [...]`, el comando de
 * verdad es el cuerpo — la línea de primer nivel que NO cuelga del bloque.
 *
 * Es exactamente el caso `WITH … UPDATE`, cuyo prólogo hacía que `qualifyWriteTarget`
 * —anclado a `^`— no encontrara el destino y devolviera el SQL intacto EN SILENCIO.
 * Aquí el prólogo no estorba: es un nodo más del árbol.
 */
function raizEfectiva(lineas: string[]): string | null {
  const primera = lineas[0] ?? '';
  if (!/^CTE \[/.test(primera)) return nombreDeNodo(primera);
  // El cuerpo cuelga a primer nivel y su prefijo no lleva `:` (eso son las definiciones).
  for (const l of lineas.slice(1)) {
    const pre = l.match(/^[\s:+|-]*/)?.[0] ?? '';
    if (pre.startsWith('+-') && !pre.includes(':')) return nombreDeNodo(l);
  }
  return null;
}

/**
 * Lee un plan `Parsed Logical Plan` y devuelve los hechos que la puerta necesita.
 *
 * `explicacion` es el texto TAL CUAL lo devuelve el motor para esa sentencia: o el
 * cuerpo de la sección parsed, o el error. El lector distingue los tres desenlaces.
 */
export function leerPlan(explicacion: string): LecturaDelPlan {
  const txt = explicacion.trim();

  // ── desenlace 1 · sintaxis inválida ───────────────────────────────────────
  if (/ParseException|PARSE_SYNTAX_ERROR/i.test(txt)) {
    return { ok: false, motivo: 'sintaxis', detalle: txt.slice(0, 200) };
  }

  // ── ⭐⭐ desenlace 2 · error de PLANIFICACIÓN devuelto como texto ─────────
  //
  // Ni sintaxis ni plan. Es el que P·1 destapó y el único que puede acabar en
  // fail-open si se confunde con «un plan sin relaciones».
  if (/Error occurred during query planning|INTERNAL_ERROR|AnalysisException/i.test(txt)) {
    return { ok: false, motivo: 'forma-desconocida', detalle: `el motor no pudo planificar: ${txt.slice(0, 180)}` };
  }
  if (!txt) {
    return { ok: false, motivo: 'forma-desconocida', detalle: 'plan vacío' };
  }

  const lineas = txt.split('\n').filter((l) => l.trim().length > 0);

  // ── la guardia: todo lo que huele a datos tiene que estar reconocido ──────
  for (const l of lineas) {
    const n = nombreDeNodo(l);
    if (n && huelaADatos(n) && !(n in INTRODUCEN_DATOS)) {
      return { ok: false, motivo: 'forma-desconocida', detalle: `nodo no reconocido que puede introducir datos: ${n}` };
    }
  }

  // ── el verbo ──────────────────────────────────────────────────────────────
  const raiz = raizEfectiva(lineas);
  if (!raiz) return { ok: false, motivo: 'forma-desconocida', detalle: 'no se pudo determinar la raíz del plan' };
  let verbo: Verbo;
  if (raiz in COMANDOS) verbo = COMANDOS[raiz]!;
  else if (CONSULTA.has(raiz)) verbo = 'SELECT';
  else return { ok: false, motivo: 'forma-desconocida', detalle: `raíz de plan no reconocida: ${raiz}` };

  // ── los nombres definidos por un WITH del usuario ─────────────────────────
  //
  // Una CTE es una relación LOCAL: no es una tabla del Warehouse y pedir permiso sobre
  // ella sería pedirlo sobre algo que no existe. El plan las declara él mismo, así que
  // aquí no hay heurística —es lo que `extractCteNames` intentaba con una regex que ni
  // siquiera reconocía los nombres citados.
  const nombresCte = new Set<string>();
  for (const m of txt.matchAll(/^CTE \[([^\]]*)\]/gm)) {
    for (const n of partes(m[1]!)) nombresCte.add(n.toLowerCase());
  }

  // ── referencias, destino y privilegio ─────────────────────────────────────
  const referencias: Ref[] = [];
  const vistas = new Set<string>();
  let destino: Ref | null = null;
  let privilegiosRequeridos: string[] | null = null;

  for (const m of txt.matchAll(/'?UnresolvedRelation \[([^\]]*)\], \[([^\]]*)\]/g)) {
    const ref = partes(m[1]!);
    if (ref.length === 0) continue;
    const anot = m[2]!;

    // ⭐ El destino de escritura lo marca el PROPIO Spark. No se deduce de la posición
    // en el texto —que es lo que hacía `extractDmlTarget`— sino de lo que el motor
    // declara que va a necesitar.
    // ⚠️⚠️ P·3 · la clase de carácter llevaba `[A-Z_]+`, **sin la coma**, y eso CORTABA
    // el privilegio compuesto. Medido en P·1 contra el motor real:
    //
    //   INSERT OVERWRITE → `INSERT,DELETE`   se leía `INSERT`   ⇒ el borrado, invisible
    //   MERGE            → `UPDATE,INSERT`   se leía `UPDATE`   ⇒ la inserción, invisible
    //
    // No importaba mientras el lector sólo AUDITABA. En cuanto mande, autorizar por un
    // privilegio incompleto **concede lo que nadie miró**, que es peor que denegar.
    const priv = anot.match(/__required_write_privileges__=([A-Z_,]+)/)?.[1];
    if (priv && destino === null) {
      destino = ref;
      privilegiosRequeridos = priv.split(',').map((s) => s.trim()).filter(Boolean);
    }

    // La CTE se excluye por su nombre simple; una tabla del Warehouse cualificada
    // (`main.default.x`) nunca puede ser una CTE, porque una CTE no lleva coordenada.
    if (ref.length === 1 && nombresCte.has(ref[0]!.toLowerCase())) continue;

    const clave = ref.join(' ');
    if (!vistas.has(clave)) { vistas.add(clave); referencias.push(ref); }
  }

  // ── ⭐ P·5 · las tablas que nombra un DDL ──────────────────────────────────
  //
  // El bucle de arriba exige `UnresolvedRelation` **y** su anotación `[...]`. El DDL
  // no usa ninguna de las dos: dice `'UnresolvedTable [main, default, diets], ALTER
  // TABLE ... ADD COLUMN, false`. Sin esta pasada, `referencias` saldría VACÍA para un
  // `ALTER` — y una lista vacía no es «no toca nada»: es la puerta autorizando a ciegas.
  for (const m of txt.matchAll(/'?UnresolvedTable \[([^\]]*)\]/g)) {
    const ref = partes(m[1]!);
    if (ref.length === 0) continue;
    if (ref.length === 1 && nombresCte.has(ref[0]!.toLowerCase())) continue;
    const clave = ref.join(' ');
    if (!vistas.has(clave)) { vistas.add(clave); referencias.push(ref); }
  }

  // ── el destino de un CTAS / CREATE TABLE ──────────────────────────────────
  //
  // No hay `UnresolvedRelation` que anotar: el destino todavía no existe. Va como
  // `UnresolvedIdentifier`, que es justo la distinción que W4 tuvo que descubrir
  // midiendo («CREATE TABLE sale sin writeTarget y sin plan de tablas»).
  if (destino === null && (verbo === 'CTAS' || verbo === 'CREATE_TABLE')) {
    const id = txt.match(/'?UnresolvedIdentifier \[([^\]]*)\]/);
    if (id) destino = partes(id[1]!);
  }

  // ── ⭐ P·5 · el destino de un DDL de esquema ───────────────────────────────
  //
  // Va como `UnresolvedTable` y **SIN anotación de privilegio**: medido en P·1, el
  // motor sólo declara `__required_write_privileges__` en las escrituras de DATOS y
  // no dice nada del DDL. ⇒ que no haya anotación **no significa que sea una lectura**
  // —confundir «no dice» con «dice lectura» fue el primer error de la sonda de P·1—:
  // significa que el privilegio lo ponemos nosotros.
  if (destino === null && verbo === 'ALTER_SCHEMA') {
    const t = txt.match(/'?UnresolvedTable \[([^\]]*)\]/);
    if (t) destino = partes(t[1]!);
  }

  // ── funciones de tabla · el vector H5, separado por el motor ──────────────
  const funcionesDeTabla: string[] = [];
  for (const m of txt.matchAll(/'?UnresolvedTableValuedFunction \[([^\]]*)\]/g)) {
    const n = partes(m[1]!)[0];
    if (n && !funcionesDeTabla.includes(n)) funcionesDeTabla.push(n);
  }

  // ── P·6 · el argumentos del comando, tal y como lo normaliza el motor ──────
  //
  // Es lo que sigue al nombre del nodo raíz. No se interpreta aquí: el lector extrae
  // hechos, y decidir qué significa un argumentos es política de la puerta.
  let argumentos: string | null = null;
  if (verbo !== 'SELECT') {
    const lineaRaiz = lineas.find((l) => nombreDeNodo(l) === raiz) ?? '';
    const resto = lineaRaiz.replace(/^[\s:+|-]*'?[A-Za-z][A-Za-z0-9_]*\s*/, '').trim();
    if (resto) argumentos = resto;
  }

  const hechos: HechosDelPlan = {
    verbo, destino, privilegiosRequeridos, referencias, funcionesDeTabla, argumentos,
  };
  return { ok: true, hechos };
}
