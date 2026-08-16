// ═══════════════════════════════════════════════════════════════════
// lib/governance/grant-sql-resaltado.test.ts
//
// ⭐⭐⭐ EL SÉPTIMO SITIO DE LA LISTA DE VERBOS — y por qué esto es un test y no un
// recordatorio.
//
// El 08-15 se contaron SEIS sitios que conocen los verbos y se concluyó que la
// propagación era el síntoma de tratar el SQL como TEXTO. Faltaba uno, y es **el único
// que el usuario ve**: el resaltado del editor. Un verbo que la puerta ejecuta pero el
// editor no colorea *parece* no existir.
//
// Lo trivial era añadir los verbos. Lo que no lo era: **ese fichero no aparecía en
// ningún censo**, así que el siguiente verbo volvería a olvidarlo. Este test es el
// censo. No comprueba que el resaltado sea bonito — comprueba que **no tiene lista
// propia**, que es la única forma de que no pueda envejecer.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { esGobernanza, SENTENCIAS_DE_GOBERNANZA } from './grant-sql';
// ⭐ C·2 · el trinquete pasa a vigilar TODAS las gramáticas de la puerta, no sólo la de
// gobernanza: al llegar la segunda, un test atado a una sola habría dejado entrar una
// lista propia por la puerta de al lado.
import {
  FORMAS_DE_LA_PUERTA as FORMAS_DE_GOBERNANZA,
  LEXICO_DE_LA_PUERTA as LEXICO_DE_GOBERNANZA,
  GRAMATICAS_DE_LA_PUERTA,
} from './sql-lexico';

const EDITOR = 'components/workspace/tabs/editor-carbon/CarbonSqlEditor.tsx';
const fuenteDelEditor = () => readFileSync(resolve(process.cwd(), EDITOR), 'utf8');

/**
 * El código, sin comentarios. Necesario: la prosa de ese fichero cita `SHOW ROLES` y
 * `CREATE ROLE` a propósito para explicarse, y un escáner ingenuo la confundiría con
 * una lista copiada — que es justo lo contrario de lo que se quiere detectar.
 */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

describe('el léxico se DERIVA de la gramática', () => {
  it('cubre cada sentencia que el parser intercepta', () => {
    for (const sentencia of SENTENCIAS_DE_GOBERNANZA) {
      for (const palabra of sentencia.split(' ')) {
        expect(LEXICO_DE_GOBERNANZA, `«${palabra}» (de «${sentencia}») no llega al resaltado`)
          .toContain(palabra);
      }
    }
  });

  it('cubre cada forma que se le ofrece al usuario', () => {
    for (const forma of FORMAS_DE_GOBERNANZA) {
      for (const palabra of forma.split(' ')) {
        expect(LEXICO_DE_GOBERNANZA, `«${palabra}» (de «${forma}») no llega al resaltado`)
          .toContain(palabra);
      }
    }
  });

  it('trae las palabras que Monaco NO conoce — el motivo de existir de todo esto', () => {
    // Medido sobre `monaco-editor/esm/vs/basic-languages/sql/sql.js`: su lista trae
    // GRANT/REVOKE/USAGE/CATALOG, pero ninguna de éstas. De ahí el síntoma: en
    // `CREATE ROLE` sólo se coloreaba `CREATE`.
    for (const palabra of ['ROLE', 'ROLES', 'GRANTS', 'SHOW', 'MODIFY', 'CURRENT']) {
      expect(LEXICO_DE_GOBERNANZA).toContain(palabra);
    }
  });

  it('el regex construido intercepta todo lo que la lista declara', () => {
    // ⚠️ El regex de `esGobernanza` se CONSTRUYE desde `SENTENCIAS_DE_GOBERNANZA`. Este
    // test es lo que impide que vuelvan a ser dos verdades: si alguien lo reescribe a
    // mano y se deja una forma, aquí se ve.
    for (const sentencia of SENTENCIAS_DE_GOBERNANZA) {
      expect(esGobernanza(`${sentencia} algo`), `«${sentencia}» dejó de interceptarse`).toBe(true);
      // Espaciado y caja: la gramática normaliza, el reconocedor también debe.
      expect(esGobernanza(`  ${sentencia.toLowerCase().replace(/ /g, '\n  ')} algo`)).toBe(true);
    }
    expect(esGobernanza('SELECT * FROM t')).toBe(false);
    expect(esGobernanza('CREATE TABLE t (a INT)')).toBe(false);
  });
});

describe('el PINTADO cambia — medido con el tokenizador real de Monaco', () => {
  // ⭐⭐ Todo lo de arriba comprueba LISTAS. Esto comprueba el hecho: que la palabra deja
  // de pintarse como identificador y pasa a pintarse como verbo. Es la diferencia entre
  // «la lista tiene ROLE» y «el usuario lo ve en color», que es lo único que se pedía.
  //
  // ⚠️ Usa API interna de `monaco-editor` (el compilador Monarch y su lexer). Si una
  // actualización la cambia, este test ROMPE — a propósito. Un control que no puede
  // medir tiene que decirlo, no aprobar: es la trampa del 08-15 («un gate que aprueba
  // sin significar nada») y la del control negativo que moría antes de distinguir.
  const cargar = async () => {
    const { language } = await import('monaco-editor/esm/vs/basic-languages/sql/sql.js');
    const { compile } = await import('monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js');
    const { MonarchTokenizer } = await import('monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js');
    return { language: language as any, compile, MonarchTokenizer };
  };

  /** El tipo de token de cada palabra de la línea: `keyword.sql` · `identifier.sql`. */
  const tipos = async (keywords: string[], linea: string): Promise<Record<string, string>> => {
    const { language, compile, MonarchTokenizer } = await cargar();
    const lexer = (compile as any)('sql', { ...language, keywords });
    const svcLenguaje: any = { languageIdCodec: { encodeLanguageId: () => 1, decodeLanguageId: () => 'sql' } };
    const svcConfig: any = { getValue: () => 10_000, onDidChangeConfiguration: () => ({ dispose() {} }) };
    const t = new (MonarchTokenizer as any)(svcLenguaje, {}, 'sql', lexer, svcConfig);
    const r = t.tokenize(linea, true, t.getInitialState());
    const out: Record<string, string> = {};
    for (const tk of r.tokens) {
      const palabra = linea.slice(tk.offset).split(/\s/)[0];
      if (palabra) out[palabra] = tk.type;
    }
    return out;
  };

  const extendidas = (base: string[]) => [...base, ...LEXICO_DE_GOBERNANZA.filter((k) => !base.includes(k))];

  it('`SHOW ROLES` pasa de dos identificadores a dos verbos', async () => {
    const { language } = await cargar();
    const antes = await tipos(language.keywords, 'SHOW ROLES');
    expect(antes.SHOW).toBe('identifier.sql');
    expect(antes.ROLES).toBe('identifier.sql');

    const despues = await tipos(extendidas(language.keywords), 'SHOW ROLES');
    expect(despues.SHOW).toBe('keyword.sql');
    expect(despues.ROLES).toBe('keyword.sql');
  });

  it('en `CREATE ROLE` deja de colorearse sólo `CREATE`', async () => {
    const { language } = await cargar();
    const linea = 'CREATE ROLE data_analyst_role';
    const antes = await tipos(language.keywords, linea);
    expect(antes.CREATE, 'Monaco ya conocía CREATE — el síntoma era que ROLE no').toBe('keyword.sql');
    expect(antes.ROLE).toBe('identifier.sql');

    const despues = await tipos(extendidas(language.keywords), linea);
    expect(despues.ROLE).toBe('keyword.sql');
    // El nombre del rol NO es un verbo: si esto cayera, se estaría pintando de más.
    expect(despues.data_analyst_role).toBe('identifier.sql');
  });

  it('`GRANT … TO ROLE r` colorea la sentencia entera y deja el rol en paz', async () => {
    const { language } = await cargar();
    const linea = 'GRANT SELECT ON TABLE t TO ROLE r';
    const despues = await tipos(extendidas(language.keywords), linea);
    for (const v of ['GRANT', 'SELECT', 'ON', 'TABLE', 'TO', 'ROLE']) {
      expect(despues[v], `«${v}» no se pinta como verbo`).toBe('keyword.sql');
    }
    expect(despues.r).toBe('identifier.sql');
  });
});

describe('el editor no tiene lista PROPIA', () => {
  it('importa el léxico de la gramática', () => {
    const src = sinComentarios(fuenteDelEditor());
    expect(src).toMatch(/from\s+'@\/lib\/governance\/sql-lexico'/);
    expect(src).toContain('LEXICO_DE_LA_PUERTA');
    expect(src).toContain('FORMAS_DE_LA_PUERTA');
  });

  it('no copia ni una sola forma EXCLUSIVA de gobernanza', () => {
    // ⭐ Éste es EL test. Añadir los verbos a mano funcionaría hoy y volvería a
    // desincronizarse al siguiente. Copiar una forma rompe aquí.
    //
    // ⚠️ Se escanean sólo las formas que **sólo existen por esta gramática** —las
    // sentencias y todo lo que menciona `ROLE`—, y no los privilegios. Lo destapó este
    // mismo test: `SELECT` es a la vez privilegio de gobernanza y verbo de datos, y el
    // editor lo tiene escrito como verbo de datos, que es donde le toca. Un nombre
    // compartido con el idioma no es una copia; una sentencia sí.
    const src = sinComentarios(fuenteDelEditor());
    const exclusivas = FORMAS_DE_GOBERNANZA.filter(
      (f) => /\bROLES?\b/i.test(f) || (SENTENCIAS_DE_GOBERNANZA as readonly string[]).includes(f),
    );
    const copiadas = exclusivas.filter((f) =>
      new RegExp(`['"\`]${f.replace(/ /g, '\\s+')}['"\`]`, 'i').test(src),
    );
    expect(
      copiadas,
      `el editor volvió a escribir a mano: ${copiadas.join(', ')}. Importa las formas de ` +
      '`lib/governance/grant-sql` en vez de copiarlas — es lo que evita que el próximo ' +
      'verbo llegue a la puerta y no al resaltado.',
    ).toEqual([]);
  });

  it('⛔ no extiende el `sql` de serie — se midió que no funciona', () => {
    // ⛔⛔ LA TRAMPA DE ESTA SESIÓN, clavada aquí para que nadie la repita.
    //
    // Extender el lenguaje de serie es lo obvio, pasa todos los tests de arriba **y no
    // funciona en pantalla**: los lenguajes básicos se cargan perezosamente y su
    // cargador registra su propio tokenizer al resolver, así que pisa lo que se le
    // pusiera antes — daba igual `beforeMount` u `onMount`. Medido en el navegador con
    // `monaco.editor.tokenize`: `ROLE` seguía saliendo `identifier.sql`.
    //
    // Lo que funciona es un lenguaje PROPIO, que nadie más pisa porque nadie lo conoce.
    const src = sinComentarios(fuenteDelEditor());
    expect(src).toMatch(/setMonarchTokensProvider\(\s*CARBON_SQL_DIALECTO/);
    expect(
      src,
      'volvió a extenderse el `sql` de serie: eso pasa los tests y no se ve en pantalla',
    ).not.toMatch(/setMonarchTokensProvider\(\s*CARBON_SQL_MONACO_LANGUAGE/);
  });

  it('el modelo nace en `sql` y se PROMUEVE en el montaje', () => {
    // ⭐ El orden es la degradación: si el dialecto no llega a montarse —`loader` no es
    // API pública—, el peor caso es exactamente el editor de hoy, no uno sin colorear.
    const src = sinComentarios(fuenteDelEditor());
    expect(src).toMatch(/defaultLanguage=\{CARBON_SQL_MONACO_LANGUAGE\}/);
    const mount = src.indexOf('const handleEditorMount');
    const llamada = src.indexOf('promoverADialectoDeCarbon(monaco, editor)');
    expect(mount, 'no se encontró `handleEditorMount`').toBeGreaterThan(-1);
    expect(llamada, 'nadie promueve el modelo al dialecto de Carbon').toBeGreaterThan(mount);
    // El autocompletado tiene que colgar de los DOS: el modelo pasa de uno a otro.
    expect(src).toMatch(/\[CARBON_SQL_MONACO_LANGUAGE,\s*CARBON_SQL_DIALECTO\]/);
  });
});
