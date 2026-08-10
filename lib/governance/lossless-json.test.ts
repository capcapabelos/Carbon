import { describe, expect, it } from 'vitest';
import { parseLossless, soportaLossless } from './lossless-json';

// El caso REAL que rompió la escritura el 2026-08-09. No es un número inventado:
// es el `current-snapshot-id` que Lakekeeper devolvía para
// `main.test.ds_bc8cb76a57af453ea0123ef236d39ce6`.
const SNAPSHOT_REAL = '2624199754595337768';
const MUTILADO = 2624199754595337700;

describe('lossless-json', () => {
  it('el entorno soporta el round-trip sin pérdida', () => {
    // Si esto falla, `parseLossless` degradaría en silencio a `JSON.parse` y el
    // bloqueante volvería sin avisar. Por eso es un test y no un comentario.
    expect(soportaLossless()).toBe(true);
  });

  it('demuestra que `JSON.parse` DESTRUYE el id — el fallo que motiva el módulo', () => {
    const roto = JSON.parse(`{"current-snapshot-id":${SNAPSHOT_REAL}}`);
    expect(roto['current-snapshot-id']).toBe(MUTILADO);
    expect(String(roto['current-snapshot-id'])).not.toBe(SNAPSHOT_REAL);
  });

  it('conserva el snapshot-id de 64 bits en el round-trip', () => {
    const texto = `{"current-snapshot-id":${SNAPSHOT_REAL}}`;
    expect(JSON.stringify(parseLossless(texto))).toBe(texto);
  });

  it('conserva los ids AÑADIENDO campos, que es lo que hace la cara', () => {
    const original = `{"metadata-location":"s3://x/y","metadata":{"current-snapshot-id":${SNAPSHOT_REAL},"snapshots":[{"snapshot-id":${SNAPSHOT_REAL}}]}}`;
    const cuerpo = parseLossless(original);
    cuerpo.config = { 's3.access-key-id': 'AK', 's3.session-token': 'T' };
    const salida = JSON.stringify(cuerpo);
    // Los dos ids sobreviven íntegros…
    expect(salida.match(new RegExp(SNAPSHOT_REAL, 'g'))).toHaveLength(2);
    expect(salida).not.toContain(String(MUTILADO));
    // …y el campo añadido está.
    expect(JSON.parse(salida).config['s3.access-key-id']).toBe('AK');
  });

  it('no toca lo que sí cabe: enteros pequeños, decimales, negativos y cadenas', () => {
    const texto = '{"a":1,"b":-42,"c":1.5,"d":"2624199754595337768","e":null,"f":true}';
    const v = parseLossless(texto);
    expect(typeof v.a).toBe('number');
    expect(v.b).toBe(-42);
    expect(v.c).toBe(1.5);
    // Una CADENA que parece un id grande no debe convertirse en rawJSON.
    expect(v.d).toBe('2624199754595337768');
    expect(JSON.stringify(v)).toBe(texto);
  });

  it('conserva también los negativos de 64 bits', () => {
    const texto = `{"n":-${SNAPSHOT_REAL}}`;
    expect(JSON.stringify(parseLossless(texto))).toBe(texto);
  });
});
