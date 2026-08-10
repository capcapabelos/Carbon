// lib/governance/commit-signature.test.ts
//
// ⭐⭐ W2 · La firma del commit. Lo que se fija aquí no es «añade una clave»: es que
// la firma **sobreviva al round-trip sin destruir los `snapshot-id` de 64 bits**, que
// es la razón por la que este módulo no parsea ni serializa nada.

import { describe, it, expect } from 'vitest';
import { firmarCommit, añadeSnapshot, CLAVE_FIRMA, CLAVE_PRINCIPAL } from './commit-signature';
import { parseLossless, soportaLossless } from './lossless-json';

const OP = 'op-2026-08-10-abc';
const PRIN = 'lakekeeper-spark-editor';

/** Un `updateTable` como el que manda un motor: requirements + updates. */
const cuerpo = (extra = '') => `{
  "requirements": [{"type":"assert-ref-snapshot-id","ref":"main","snapshot-id":2624199754595337768}],
  "updates": [
    {"action":"add-snapshot","snapshot":{"snapshot-id":8681300085673104216,"summary":{"operation":"append"${extra}}}},
    {"action":"set-snapshot-ref","ref-name":"main","type":"branch","snapshot-id":8681300085673104216}
  ]
}`;

describe('la firma del commit', () => {
  it('⭐ firma el summary de cada `add-snapshot`', () => {
    const c = parseLossless(cuerpo());
    expect(firmarCommit(c, OP, PRIN).firmados).toBe(1);
    expect(c.updates[0].snapshot.summary[CLAVE_FIRMA]).toBe(OP);
    expect(c.updates[0].snapshot.summary[CLAVE_PRINCIPAL]).toBe(PRIN);
  });

  it('⭐⭐ y los `snapshot-id` de 64 bits SOBREVIVEN al round-trip', () => {
    // Éste es EL test. Firmar es trivial; hacerlo sin mutilar los enteros es lo que
    // costó un bloqueante de escritura entero (…768 → …700, en silencio).
    expect(soportaLossless()).toBe(true);
    const c = parseLossless(cuerpo());
    firmarCommit(c, OP);
    const salida = JSON.stringify(c);
    expect(salida).toContain('2624199754595337768'); // el requirement
    expect(salida).toContain('8681300085673104216'); // el snapshot nuevo
    expect(salida).not.toContain('2624199754595337700');
  });

  it('⛔ NO sobrescribe una firma que ya venía del motor', () => {
    // `warehouse-writer` y el camino de S5·1 firman ellos, y su id es más específico
    // que el que la cara puede deducir. Pisarlo degradaría la atribución.
    const c = parseLossless(cuerpo(`,"${CLAVE_FIRMA}":"la-del-motor"`));
    expect(firmarCommit(c, OP).firmados).toBe(0);
    expect(c.updates[0].snapshot.summary[CLAVE_FIRMA]).toBe('la-del-motor');
  });

  it('un `summary` ausente se CREA — un snapshot sin firmar es lo que se evita', () => {
    const c = { updates: [{ action: 'add-snapshot', snapshot: {} as Record<string, unknown> }] };
    expect(firmarCommit(c, OP).firmados).toBe(1);
    expect((c.updates[0].snapshot as { summary: Record<string, string> }).summary[CLAVE_FIRMA]).toBe(OP);
  });

  it('un commit SIN snapshot no se firma, y eso NO es un fallo', () => {
    const c = parseLossless('{"updates":[{"action":"set-properties","updates":{"a":"b"}}]}');
    expect(firmarCommit(c, OP).firmados).toBe(0);
    expect(añadeSnapshot(c)).toBe(false);
  });

  it('⭐ `añadeSnapshot` distingue «no había nada» de «no se firmó»', () => {
    // Sin esta diferencia, un fallo de firma pasaría por un commit de metadata.
    expect(añadeSnapshot(parseLossless(cuerpo()))).toBe(true);
    expect(añadeSnapshot(parseLossless('{"updates":[]}'))).toBe(false);
    expect(añadeSnapshot(null)).toBe(false);
  });

  it('no revienta con cuerpos que no tienen la forma esperada', () => {
    // La cara recibe lo que el motor mande. Un cuerpo raro debe dejar el commit
    // pasar sin firmar, nunca tumbar la escritura.
    for (const malo of [null, undefined, 42, 'texto', {}, { updates: 'no-es-array' }]) {
      expect(() => firmarCommit(malo, OP)).not.toThrow();
      expect(firmarCommit(malo, OP).firmados).toBe(0);
    }
  });

  it('firma TODOS los snapshots si el commit trae varios', () => {
    const c = { updates: [
      { action: 'add-snapshot', snapshot: { summary: {} } },
      { action: 'set-snapshot-ref' },
      { action: 'add-snapshot', snapshot: { summary: {} } },
    ] };
    expect(firmarCommit(c, OP).firmados).toBe(2);
  });
});
