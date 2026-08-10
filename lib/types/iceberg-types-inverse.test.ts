// lib/types/iceberg-types-inverse.test.ts
//
// ⭐ W4·2 — el mapeo INVERSO: Iceberg → BASE_TYPE.
//
// Hasta W4 el esquema siempre viajaba de Carbon hacia el lakehouse. Un `CREATE TABLE`
// desde el SQL Editor invierte el sentido: **el usuario declara el esquema en Iceberg**
// y es Index quien tiene que aprenderlo.
//
// ── POR QUÉ ESTO MERECE SUS PROPIOS TESTS ──────────────────────────────────
//
// Porque un tipo mal mapeado **no falla**: se guarda en `datasets.schema` y sale a
// pasear. Un `string` que volviera como `GeoPoint` haría que el lector JSON-parseara
// texto que nadie codificó (`JSON_ENCODED_BASE_TYPES`), y el fallo aparecería lejos,
// leyendo, sin nada que lo ate al `CREATE` que lo causó.

import { describe, it, expect } from 'vitest';
import {
  baseTypeForIcebergType,
  baseSchemaFromIcebergSchema,
  icebergTypeForBaseType,
} from './iceberg-types';

describe('W4·2 · Iceberg → BASE_TYPE', () => {
  it('los tipos primitivos van a su BASE_TYPE llano', () => {
    const casos: Array<[string, string]> = [
      ['string', 'String'],
      ['boolean', 'Boolean'],
      ['int', 'Integer'],
      ['long', 'Long'],
      ['float', 'Float'],
      ['double', 'Double'],
      ['date', 'Date'],
      ['time', 'Time'],
      ['binary', 'Binary'],
    ];
    for (const [ice, base] of casos) expect(baseTypeForIcebergType(ice), ice).toBe(base);
  });

  it('⭐ lo PARAMÉTRICO se recorta a su familia', () => {
    // El destino depende de la familia, no de la precisión. Sin recortar,
    // `decimal(38,9)` no casaría ninguna clave y caería a String — perdiendo un
    // numérico en silencio, que es la peor forma de perderlo.
    expect(baseTypeForIcebergType('decimal(38,9)')).toBe('Decimal');
    expect(baseTypeForIcebergType('decimal(10,2)')).toBe('Decimal');
    expect(baseTypeForIcebergType('fixed[16]')).toBe('Binary');
  });

  it('las variantes temporales colapsan en Timestamp', () => {
    for (const t of ['timestamp', 'timestamptz', 'timestamp_ns', 'timestamptz_ns']) {
      expect(baseTypeForIcebergType(t), t).toBe('Timestamp');
    }
  });

  it('mayúsculas y espacios no cambian el resultado', () => {
    expect(baseTypeForIcebergType('  LONG ')).toBe('Long');
  });

  it('⭐ lo desconocido cae a String — el mismo suelo que la dirección contraria', () => {
    expect(baseTypeForIcebergType('geography')).toBe('String');
    expect(baseTypeForIcebergType('')).toBe('String');
  });

  it('⛔ NUNCA devuelve un tipo SEMÁNTICO', () => {
    // Trece BASE_TYPES colapsan en `string` al ir hacia Iceberg (`Object`, `Map`,
    // `GeoPoint`, `Media`…). Al volver hay que elegir el llano: devolver uno
    // semántico haría que el lector JSON-parsee texto que nadie codificó.
    const semanticos = ['Object', 'Map', 'Array', 'Vector', 'TimeSeries', 'GeoPoint', 'Media'];
    expect(semanticos).not.toContain(baseTypeForIcebergType('string'));
  });

  it('ida y vuelta: los primitivos son estables', () => {
    // No se exige biyección —el mapa no lo es— pero sí que un primitivo sobreviva al
    // viaje de ida y vuelta. Si esto se rompe, el esquema deriva en cada round-trip.
    for (const base of ['String', 'Boolean', 'Long', 'Float', 'Double', 'Date', 'Time', 'Binary']) {
      expect(baseTypeForIcebergType(icebergTypeForBaseType(base)), base).toBe(base);
    }
  });
});

describe('W4·2 · el `schema` de un createTable → `datasets.schema`', () => {
  const schema = {
    type: 'struct',
    fields: [
      { id: 1, name: 'id', required: true, type: 'int' },
      { id: 2, name: 'nombre', required: false, type: 'string' },
      { id: 3, name: 'importe', required: false, type: 'decimal(38,9)' },
    ],
  };

  it('traduce nombre, tipo y nulabilidad', () => {
    expect(baseSchemaFromIcebergSchema(schema)).toEqual([
      { name: 'id', type: 'Integer', nullable: false },
      { name: 'nombre', type: 'String', nullable: true },
      { name: 'importe', type: 'Decimal', nullable: true },
    ]);
  });

  it('⭐ `required` e `nullable` son CONTRARIOS, y se invierten bien', () => {
    // Confundirlos haría que toda columna naciera obligatoria (o ninguna), y el error
    // sería invisible hasta el primer INSERT con un null.
    const [obligatoria, opcional] = baseSchemaFromIcebergSchema(schema);
    expect(obligatoria!.nullable).toBe(false);
    expect(opcional!.nullable).toBe(true);
  });

  it('un tipo ANIDADO se declara String, no se inventa una forma', () => {
    const anidado = { fields: [{ name: 'coords', type: { type: 'struct', fields: [] } }] };
    expect(baseSchemaFromIcebergSchema(anidado)).toEqual([{ name: 'coords', type: 'String', nullable: true }]);
  });

  it('⛔ sin `fields` devuelve vacío, y el llamante lo trata como un CREATE sin columnas', () => {
    expect(baseSchemaFromIcebergSchema(null)).toEqual([]);
    expect(baseSchemaFromIcebergSchema({})).toEqual([]);
    expect(baseSchemaFromIcebergSchema({ fields: 'no-es-lista' })).toEqual([]);
  });

  it('las columnas sin nombre se descartan — no se registra una columna anónima', () => {
    expect(baseSchemaFromIcebergSchema({ fields: [{ type: 'int' }, { name: 'ok', type: 'int' }] }))
      .toEqual([{ name: 'ok', type: 'Integer', nullable: true }]);
  });
});
