// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·2 · LA GRAMÁTICA DE CONEXIONES.
//
// El approach pide «tests del parser con las formas admitidas **y las rechazadas con su
// motivo**». Lo segundo es lo que importa: un parser se juzga por lo que NO acepta, y un
// rechazo sin motivo útil obliga al usuario a adivinar la sintaxis.
//
// Y una propiedad que no es de sintaxis sino de diseño: **el secreto no cabe en la
// sentencia**. Se comprueba aquí porque es donde se puede comprobar de verdad.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  esGramaticaDeConexion,
  esErrorDeConexion,
  parseConexion,
  SENTENCIAS_DE_CONEXION,
  LEXICO_DE_CONEXION,
  OPCIONES_DE_CONEXION,
  type CrearConexion,
  type BorrarConexion,
} from './connection-sql';
import { GRAMATICAS_DE_LA_PUERTA, laContestaLaPuerta } from './sql-lexico';

const OK = `CREATE CONNECTION pg_ventas TYPE POSTGRESQL OPTIONS (host 'db.example', port '5432', database 'ventas', credential 'ventas-ro')`;

describe('lo que se ADMITE', () => {
  it('crea una conexión con sus cuatro opciones', () => {
    const r = parseConexion(OK);
    expect(esErrorDeConexion(r)).toBe(false);
    const c = r as CrearConexion;
    expect(c).toMatchObject({
      tipo: 'create-connection', nombre: 'pg_ventas', tipoDeConexion: 'POSTGRESQL',
      host: 'db.example', port: 5432, database: 'ventas', credential: 'ventas-ro',
    });
  });

  it('tolera saltos de línea, minúsculas y punto y coma final', () => {
    const r = parseConexion(`create connection pg_ventas\n  type postgresql\n  options (host 'db.example', port '5432', database 'ventas', credential 'ventas-ro');`);
    expect(esErrorDeConexion(r)).toBe(false);
    expect((r as CrearConexion).port).toBe(5432);
  });

  it('`DROP CONNECTION`, con y sin `IF EXISTS`', () => {
    expect(parseConexion('DROP CONNECTION pg_ventas')).toMatchObject({ tipo: 'drop-connection', nombre: 'pg_ventas', siExiste: false });
    expect(parseConexion('DROP CONNECTION IF EXISTS pg_ventas')).toMatchObject({ siExiste: true } as Partial<BorrarConexion>);
  });

  it('`SHOW CONNECTIONS`', () => {
    expect(parseConexion('SHOW CONNECTIONS')).toEqual({ tipo: 'show-connections' });
  });
});

describe('⛔ lo que se RECHAZA — y con qué motivo', () => {
  const motivoDe = (sql: string): string => {
    const r = parseConexion(sql);
    expect(esErrorDeConexion(r), `«${sql}» se aceptó y no debía`).toBe(true);
    return (r as { motivo: string }).motivo;
  };

  it('⭐⭐ una CONTRASEÑA en la sentencia — y el motivo dice qué hacer', () => {
    const m = motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h', port '5432', database 'd', password 'hunter2')`);
    expect(m).toMatch(/no se admite/i);
    // No basta con negarse: hay que decir por qué y por dónde salir.
    expect(m).toMatch(/historial|ledger|logs/i);
    expect(m).toMatch(/credential/i);
  });

  it('⭐ cualquier sinónimo de secreto, no sólo `password`', () => {
    for (const clave of ['secret', 'token', 'pwd', 'api_key']) {
      const m = motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h', port '5432', database 'd', ${clave} 'x')`);
      expect(m, `«${clave}» debería rechazarse como secreto`).toMatch(/credential/i);
    }
  });

  it('un tipo que no existe, diciendo cuáles hay', () => {
    const m = motivoDe(`CREATE CONNECTION c TYPE MYSQL OPTIONS (host 'h', port '5432', database 'd', credential 'x')`);
    expect(m).toContain('POSTGRESQL');
  });

  it('una opción desconocida, diciendo cuáles hay', () => {
    const m = motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h', port '5432', database 'd', credential 'x', region 'eu')`);
    expect(m).toContain('region');
    expect(m).toContain('host');
  });

  it('faltan opciones obligatorias, y dice cuáles', () => {
    const m = motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h')`);
    expect(m).toMatch(/faltan/i);
    for (const o of ['port', 'database', 'credential']) expect(m).toContain(o);
  });

  it('un puerto que no es un puerto', () => {
    expect(motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h', port '99999', database 'd', credential 'x')`)).toMatch(/puerto/i);
    expect(motivoDe(`CREATE CONNECTION c TYPE POSTGRESQL OPTIONS (host 'h', port 'abc', database 'd', credential 'x')`)).toMatch(/puerto/i);
  });

  it('una forma incompleta, mostrando la buena', () => {
    const m = motivoDe('CREATE CONNECTION pg_ventas');
    expect(m).toContain('TYPE');
    expect(m).toContain('OPTIONS');
  });

  it('`SHOW CONNECTIONS` con argumentos', () => {
    expect(motivoDe('SHOW CONNECTIONS IN algo')).toMatch(/no admite argumentos/i);
  });
});

describe('el reconocedor y su integración con la puerta', () => {
  it('intercepta todo lo que la lista declara', () => {
    for (const s of SENTENCIAS_DE_CONEXION) {
      expect(esGramaticaDeConexion(`${s} algo`), `«${s}» dejó de interceptarse`).toBe(true);
      expect(esGramaticaDeConexion(`  ${s.toLowerCase().replace(/ /g, '\n  ')} algo`)).toBe(true);
    }
  });

  it('⛔ y NO intercepta lo que va al motor', () => {
    // Si esto cayera, la puerta se estaría quedando con SQL de datos.
    for (const sql of ['SELECT * FROM t', 'CREATE TABLE t (a INT)', 'SHOW TABLES', 'CREATE ROLE r']) {
      expect(esGramaticaDeConexion(sql), `«${sql}» no es de esta gramática`).toBe(false);
    }
  });

  it('⭐ la puerta la reconoce a través del léxico unificado', () => {
    expect(laContestaLaPuerta(OK)).toBe(true);
    expect(laContestaLaPuerta('SHOW ROLES')).toBe(true);   // la otra gramática, por el mismo sitio
    expect(laContestaLaPuerta('SELECT 1')).toBe(false);
  });

  it('⭐⭐ toda gramática registrada TIENE quien la conteste', () => {
    // El riesgo que este test cierra: que alguien aporte palabras al resaltado sin
    // registrar el reconocedor. El editor colorearía verbos que la puerta no entiende.
    for (const g of GRAMATICAS_DE_LA_PUERTA) {
      for (const s of g.sentencias) {
        expect(laContestaLaPuerta(`${s} algo`), `«${s}» (${g.nombre}) se colorea pero nadie la intercepta`).toBe(true);
      }
    }
  });
});

describe('el léxico se DERIVA, no se escribe', () => {
  it('cubre las palabras de cada sentencia y cada opción', () => {
    for (const s of SENTENCIAS_DE_CONEXION) {
      for (const p of s.split(' ')) expect(LEXICO_DE_CONEXION).toContain(p);
    }
    for (const o of OPCIONES_DE_CONEXION) expect(LEXICO_DE_CONEXION).toContain(o);
  });

  it('⛔ y NO contiene ningún nombre de secreto', () => {
    // El autocompletado no puede sugerir `password`: sugerirlo sería enseñar la forma
    // que el parser rechaza.
    for (const clave of ['password', 'secret', 'token', 'pwd']) {
      expect(LEXICO_DE_CONEXION.map((x) => x.toLowerCase())).not.toContain(clave);
    }
  });
});

describe('⭐⭐ EL ORDEN DEL CARRIL EN LA RUTA — un requisito, no estilo', () => {
  // Lección de G·6·5: la gramática de catálogo reclama TODAS las formas de `SHOW`. Si
  // mirase antes que ésta, `SHOW CONNECTIONS` caería en su reconocedor de objetos y el
  // usuario vería un error sobre una tabla que nunca escribió.
  const RUTA = 'app/api/sql-editor/execute/route.ts';
  const src = () => readFileSync(resolve(process.cwd(), RUTA), 'utf8');

  it('el carril de conexiones va ANTES de la gramática de catálogo', () => {
    const s = src();
    const conexiones = s.indexOf('esGramaticaDeConexion(internalQuery)');
    const catalogo = s.indexOf('LA GRAMÁTICA DE CATÁLOGO — UN solo reconocedor');
    expect(conexiones, 'el carril de conexiones no está en la ruta').toBeGreaterThan(-1);
    expect(catalogo, 'no se encontró la gramática de catálogo').toBeGreaterThan(-1);
    expect(conexiones, 'reordenado: `SHOW CONNECTIONS` caería en la gramática de catálogo').toBeLessThan(catalogo);
  });

  it('y la autorización es la de siempre — no una propia', () => {
    // Si el ejecutor trajera su propio criterio, sería un segundo plano de permisos.
    const ex = readFileSync(resolve(process.cwd(), 'lib/governance/connection-sql-executor.ts'), 'utf8');
    expect(ex).toContain('decidePrivilege');
    expect(ex).toContain('loadGrantsForPrincipal');
  });

  it('⛔ el ejecutor NO lee el secreto', () => {
    // C·3 emite la credencial desde la cara, con TTL y ámbito. Aquí sólo se referencia.
    const ex = readFileSync(resolve(process.cwd(), 'lib/governance/connection-sql-executor.ts'), 'utf8');
    const sinComentarios = ex.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    expect(sinComentarios).not.toContain('encrypted_data');
  });
});
