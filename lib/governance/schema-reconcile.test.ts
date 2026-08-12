// ⭐⭐⭐ P·5 · la fusión de esquemas.
//
// Aquí vive la regla que evita el daño: **fusionar, no sobrescribir**. Index sabe cosas
// que el motor no (`isPrimaryKey`) y sus tipos vienen en un vocabulario distinto según
// cómo nació la tabla (`CHARACTER VARYING` de la ingesta por PG frente a `String`
// nativa). Machacar convertiría un `ALTER` inocente en una reescritura silenciosa del
// esquema entero.

import { describe, it, expect } from 'vitest';
import { fusionarEsquema } from './schema-reconcile';

const pg = [
  { name: 'id', type: 'UUID', isPrimaryKey: true },
  { name: 'nombre', type: 'CHARACTER VARYING', nullable: true },
];

describe('P·5 · fusionarEsquema', () => {
  it('⭐ añade la columna nueva y CONSERVA las viejas tal cual', () => {
    const r = fusionarEsquema(pg, [
      { name: 'id', type: 'string' },
      { name: 'nombre', type: 'string' },
      { name: 'test', type: 'string' },
    ]);
    expect(r.anadidas).toEqual(['test']);
    expect(r.quitadas).toEqual([]);
    // ⛔ Lo que NO puede pasar: que `id` pierda su `isPrimaryKey` ni cambie de `UUID`
    // a `string`. El motor no sabe de claves primarias, y su vocabulario no es «más
    // correcto»: es otro.
    expect(r.schema[0]).toEqual({ name: 'id', type: 'UUID', isPrimaryKey: true });
    expect(r.schema[1]).toEqual({ name: 'nombre', type: 'CHARACTER VARYING', nullable: true });
    expect(r.schema[2]).toEqual({ name: 'test', type: 'string', nullable: true });
  });

  it('quita la columna que el motor ya no reporta', () => {
    const r = fusionarEsquema(pg, [{ name: 'id', type: 'string' }]);
    expect(r.quitadas).toEqual(['nombre']);
    expect(r.schema.map((c) => c.name)).toEqual(['id']);
  });

  it('el ORDEN lo manda el motor, que es quien tiene la verdad', () => {
    const r = fusionarEsquema(pg, [{ name: 'nombre', type: 'string' }, { name: 'id', type: 'string' }]);
    expect(r.schema.map((c) => c.name)).toEqual(['nombre', 'id']);
  });

  it('casa por nombre SIN distinguir mayúsculas — un `DESCRIBE` puede cambiarlas', () => {
    const r = fusionarEsquema([{ name: 'ID', type: 'UUID', isPrimaryKey: true }], [{ name: 'id', type: 'string' }]);
    expect(r.anadidas).toEqual([]);
    expect(r.schema[0]).toEqual({ name: 'ID', type: 'UUID', isPrimaryKey: true });
  });

  it('sin cambios, no reporta cambios (y el llamante no escribe en Index)', () => {
    const r = fusionarEsquema(pg, [{ name: 'id', type: 'string' }, { name: 'nombre', type: 'string' }]);
    expect(r.anadidas).toEqual([]);
    expect(r.quitadas).toEqual([]);
    expect(r.schema).toEqual(pg);
  });

  it('un renombrado se ve como una quitada y una añadida — y es correcto', () => {
    // No hay forma de saber que `b` «es» `a` renombrada: el `DESCRIBE` no lo dice. Ver
    // las dos operaciones es honesto; adivinar el parentesco sería inventar linaje.
    const r = fusionarEsquema([{ name: 'a', type: 'INTEGER' }], [{ name: 'b', type: 'int' }]);
    expect(r.anadidas).toEqual(['b']);
    expect(r.quitadas).toEqual(['a']);
  });
});
