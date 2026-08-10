import { afterEach, describe, expect, it } from 'vitest';
import { elegirMotorDeLectura } from './junction';
import { sparkEngine } from './engines/spark';
import { EngineCapabilityError, EngineUnavailableError } from './engine-adapter';

// B6 · LA COSTURA. Esta es la línea que decidió el destino de Trino: llegó a F7 y
// `junction.ts` siguió diciendo `duckdb` todo el tiempo. Que la política tenga
// tests propios es lo que impide que vuelva a pasar en silencio.

const limpio = () => {
  delete process.env.SPARK_BRIDGE_URL;
  delete process.env.SPARK_BRIDGE_JWT_SECRET;
  process.env.DUCK_SERVER_URL = 'https://duck.example';
};

const conSpark = () => {
  process.env.SPARK_BRIDGE_URL = 'https://puente.example';
  process.env.SPARK_BRIDGE_JWT_SECRET = 'secreto';
  process.env.DUCK_SERVER_URL = 'https://duck.example';
};

afterEach(() => {
  delete process.env.SPARK_BRIDGE_URL;
  delete process.env.SPARK_BRIDGE_JWT_SECRET;
  delete process.env.DUCK_SERVER_URL;
});

describe('B6 · elegirMotorDeLectura', () => {
  // ⭐⭐ 2026-08-10 · ESTE BLOQUE CAMBIÓ DE SIGNO, y el porqué importa más que el
  // cómo: hasta hoy afirmaba «sin puente, la lectura SIGUE en DuckDB» y lo daba
  // por bueno. Esa degradación es la que hizo que el editor respondiera
  // perfectamente durante días con el motor equivocado — sin un solo error que
  // mirar. Ahora la ausencia del puente es un FALLO, y estos tests lo exigen.
  it('⛔ sin el puente cableado, la lectura NO se sirve — lanza, no degrada', () => {
    limpio();
    expect(() => elegirMotorDeLectura(false)).toThrow(EngineUnavailableError);
  });

  it('⭐ y el error DICE qué variable falta (si no, no es diagnóstico)', () => {
    limpio();
    // El mensaje es la mitad útil del fallo: «no disponible» obliga a adivinar
    // entre dos variables, y adivinar fue exactamente el coste de esta sesión.
    expect(() => elegirMotorDeLectura(false)).toThrow(/SPARK_BRIDGE_URL/);
  });

  it('⭐ con el puente cableado, la lectura va a Spark', () => {
    conSpark();
    expect(elegirMotorDeLectura(false).engine).toBe('spark');
  });

  it('⛔ un WRITE se queda en DuckDB aunque Spark esté cableado', () => {
    conSpark();
    // No es precaución: el adaptador de Spark declara `write:false` porque el
    // brazo de escritura del puente es B4. Si esto cambiara sin construir B4, un
    // DML del editor saldría por un camino que no existe.
    //
    // ⚠️ Ésta es la ÚNICA supervivencia de DuckDB en la puerta, y es deliberada:
    // suprimirla también dejaría el DML del editor sin motor.
    expect(elegirMotorDeLectura(true).engine).toBe('duckdb');
  });

  it('⛔ con URL pero SIN secreto tampoco se sirve — el puente daría 401', () => {
    limpio();
    process.env.SPARK_BRIDGE_URL = 'https://puente.example';
    // El fallo más caro sería enrutar aquí: TODA query moriría con un 401 que no
    // menciona el secreto que falta. Se corta antes, y nombrando el secreto.
    expect(() => elegirMotorDeLectura(false)).toThrow(/SPARK_BRIDGE_JWT_SECRET/);
  });

  it('la decisión es por `available`, NO por excepción capturada', () => {
    // Un `try { spark } catch { duckdb }` convertiría «el puente está caído» en
    // «la query salió con OTRO DIALECTO», en silencio. Y eso no es teórico:
    // `timestamp-arithmetic` da resultado distinto sin lanzar (hallazgo de F7).
    //
    // Se comprueba que la elección es DETERMINISTA y repetible con el mismo
    // entorno: si dependiera de un fallo en ejecución, no lo sería.
    conSpark();
    const a = elegirMotorDeLectura(false).engine;
    const b = elegirMotorDeLectura(false).engine;
    expect([a, b]).toEqual(['spark', 'spark']);
    limpio();
    expect(() => elegirMotorDeLectura(false)).toThrow(EngineUnavailableError);
  });
});

// ⭐⭐ B5 · EL ARREGLO DE LAS DOS SILENCIOSAS.
//
// No se traducen: se RECHAZAN antes de ejecutar. Estos tests son la prueba de que
// la divergencia silenciosa se volvió ruidosa — que es todo lo que se pedía.
//
// ⚠️ El adaptador debe cortar ANTES del round-trip HTTP: si llegara al puente,
// devolvería "P1D" (o los NULL al revés) sin error, y ya no habría defensa.
describe('B5 · el adaptador de Spark corta las divergencias silenciosas', () => {
  const peticion = (sql: string) =>
    ({
      sql,
      catalog: { entries: [], substrate: 'iceberg' as const },
      session: { principal: { workspaceId: 'w', userId: 'u' }, credential: { kind: 'proxied' as const } },
      op: 'read' as const,
    }) as never;

  const conSpark = () => {
    process.env.SPARK_BRIDGE_URL = 'https://puente.example';
    process.env.SPARK_BRIDGE_JWT_SECRET = 'secreto';
  };

  afterEach(() => {
    delete process.env.SPARK_BRIDGE_URL;
    delete process.env.SPARK_BRIDGE_JWT_SECRET;
  });

  it('⛔ la resta de fechas se rechaza, y el mensaje trae el equivalente', async () => {
    conSpark();
    // Spark devuelve "P1D" donde DuckDB da 1. Corre, no lanza, y miente.
    await expect(
      sparkEngine.runQuery(peticion("SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d")),
    ).rejects.toThrow(EngineCapabilityError);
    // El mensaje tiene que ser ACCIONABLE: sin el equivalente, un rechazo es un
    // muro. `datediff` es la salida y el usuario debe leerla en el error.
    await expect(
      sparkEngine.runQuery(peticion("SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d")),
    ).rejects.toThrow(/datediff/);
  });

  it('⛔ un ORDER BY sin NULLS se rechaza — la divergencia más transversal', async () => {
    conSpark();
    await expect(sparkEngine.runQuery(peticion('SELECT x FROM t ORDER BY x'))).rejects.toThrow(/NULLS LAST/);
  });

  it('✅ y con NULLS LAST explícito NO se rechaza por dialecto', async () => {
    conSpark();
    // Ya no puede fallar por dialecto; fallará por la red (el puente no existe en
    // el test). Lo que se comprueba es justamente que **el guardia deja pasar**.
    await expect(
      sparkEngine.runQuery(peticion('SELECT x FROM t ORDER BY x NULLS LAST')),
    ).rejects.not.toThrow(EngineCapabilityError);
  });
});
