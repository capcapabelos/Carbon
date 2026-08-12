// ⭐⭐⭐ P·3 · el destino PREGUNTADO AL MOTOR — y sobre todo su fallo CERRADO.
//
// Lo que se prueba aquí no es el camino feliz: es que las tres formas de «no puedo
// verlo» acaben en rechazo y no en «adelante». El auditor puede permitirse degradar
// —medir no debe romper nada—; esto no: si no se sabe dónde escribe, ejecutar es
// escribir a ciegas.

import { describe, it, expect, vi, afterEach } from 'vitest';

const hechos = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('./plan-auditor', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hechosDelPlan: hechos.fn,
}));

const { destinoDelPlan, planManda } = await import('./junction');

const motor = { engine: 'spark' } as never;
const session = {} as never;

afterEach(() => { hechos.fn.mockReset(); delete process.env.PLAN_MANDA; });

describe('P·3 · el interruptor', () => {
  it('está APAGADO por defecto — nadie cambia de régimen por omisión', () => {
    expect(planManda()).toBe(false);
  });

  it('sólo lo enciende el valor exacto `on`', () => {
    for (const v of ['', 'off', 'true', '1', 'ON ', 'yes']) {
      process.env.PLAN_MANDA = v;
      // ⚠️ `ON ` CON espacio SÍ debe encender: se hace `trim()`. Lo que no enciende es
      // un valor que no sea la palabra — un `true` o un `1` puestos de memoria.
      expect(planManda()).toBe(v.trim().toLowerCase() === 'on');
    }
  });
});

describe('P·3 · el destino sale del plan', () => {
  it('devuelve la coordenada ENTERA, unida por puntos', async () => {
    hechos.fn.mockResolvedValue({ ok: true, hechos: { verbo: 'UPDATE', destino: ['main', 'default', 'diets'] } });
    await expect(destinoDelPlan(motor, 'UPDATE main.default.diets SET a = 1', session)).resolves.toBe('main.default.diets');
  });

  it('y un nombre pelado sale pelado — no se inventa coordenada', async () => {
    hechos.fn.mockResolvedValue({ ok: true, hechos: { verbo: 'DELETE', destino: ['diets'] } });
    await expect(destinoDelPlan(motor, 'DELETE FROM diets WHERE id = 1', session)).resolves.toBe('diets');
  });

  it('⭐ funciona con un verbo que la lista vieja NO reconoce (INSERT OVERWRITE)', async () => {
    // `locateDmlCommand` busca `INSERT INTO`; un overwrite no lleva `INTO`, así que
    // `extractDmlTarget` devolvía `null` y la ruta culpaba al SQL del usuario.
    hechos.fn.mockResolvedValue({ ok: true, hechos: { verbo: 'INSERT', destino: ['destino'] } });
    await expect(destinoDelPlan(motor, 'INSERT OVERWRITE destino SELECT * FROM origen', session)).resolves.toBe('destino');
  });
});

describe('⛔ P·3 · falla CERRADO', () => {
  it('si el motor no contesta, NO se ejecuta', async () => {
    hechos.fn.mockResolvedValue({ ok: false, estado: 'no-medido', motivo: 'timeout' });
    await expect(destinoDelPlan(motor, 'UPDATE t SET a = 1', session)).rejects.toThrow(/NO se ejecuta/);
  });

  it('si el plan es ilegible, NO se ejecuta', async () => {
    hechos.fn.mockResolvedValue({ ok: false, estado: 'forma-desconocida', motivo: 'nodo raro' });
    await expect(destinoDelPlan(motor, 'UPDATE t SET a = 1', session)).rejects.toThrow(/NO se ejecuta/);
  });

  it('⭐ y si el plan SE LEE pero no declara destino, tampoco', async () => {
    // El más peligroso de los tres: hay hechos, parecen buenos, y no hay destino. Si
    // esto devolviera `null` en vez de lanzar, la escritura seguiría sin nada que
    // autorizar — que es el fail-OPEN que este diseño existe para no tener.
    hechos.fn.mockResolvedValue({ ok: true, hechos: { verbo: 'SELECT', destino: null } });
    await expect(destinoDelPlan(motor, 'SELECT 1', session)).rejects.toThrow(/no declara ningún destino/);
  });

  it('un destino vacío se trata como ausente, no como cadena vacía', async () => {
    hechos.fn.mockResolvedValue({ ok: true, hechos: { verbo: 'UPDATE', destino: [] } });
    await expect(destinoDelPlan(motor, 'UPDATE t SET a = 1', session)).rejects.toThrow(/no declara ningún destino/);
  });
});
