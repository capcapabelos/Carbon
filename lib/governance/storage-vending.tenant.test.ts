// lib/governance/storage-vending.tenant.test.ts
//
// P3-bis · El cinturón: **una credencial no puede salir de su organización.**
//
// Lo que este cinturón protege NO es el acotado —eso ya lo hace `mintTableCredential`—
// sino el OBJETIVO: que el prefijo se calcule mal y se acuñe una llave
// perfectamente acotada… a la carpeta de otro inquilino. Ese fallo no da error
// en ninguna parte: la petición funciona y el motor lee lo que no es suyo.

import { describe, it, expect } from 'vitest';
import { locationWithinTenant, tableLocationFromMetadata } from './storage-vending';

const TENANT = 'test/w_cccc70a526ff412aba9299970b49c341';
const OTRO = 'test/w_7b500f4dcd7b44be8850f44eaae192d7';

const loc = (metadata: string) => tableLocationFromMetadata(metadata)!;

describe('locationWithinTenant', () => {
  it('deja pasar una tabla que vive DENTRO del prefijo de su organización', () => {
    const l = loc(`s3://lakehouse/${TENANT}/019fce5d-c283/metadata/00000-abc.json`);
    expect(locationWithinTenant(l, TENANT)).toBe(true);
  });

  it('⭐ NIEGA una tabla de otra organización', () => {
    const l = loc(`s3://lakehouse/${OTRO}/019fce5d-c283/metadata/00000-abc.json`);
    expect(locationWithinTenant(l, TENANT)).toBe(false);
  });

  it('⭐ NIEGA una tabla del espacio COMPARTIDO cuando la organización ya tiene el suyo', () => {
    // Es el caso realista: una tabla histórica de una organización que después
    // recibió su espacio. Se niega la llave a propósito — el dato viejo no se
    // migra (decisión del owner), así que pedirla es un error, no una lectura.
    const l = loc('s3://lakehouse/warehouse/019fce52-25a3/metadata/00000-abc.json');
    expect(locationWithinTenant(l, TENANT)).toBe(false);
  });

  it('sin espacio propio no hay nada que comprobar — y eso NO es un agujero', () => {
    // Esa organización vive en el compartido, que es el estado del que venimos.
    const l = loc('s3://lakehouse/warehouse/019fce52-25a3/metadata/00000-abc.json');
    expect(locationWithinTenant(l, null)).toBe(true);
  });

  it('un prefijo hermano NO cuenta como dentro', () => {
    // `test/w_abc` no puede colar como prefijo de `test/w_abcdef…`: la
    // comparación añade la barra, y sin ella este test sería verde en falso.
    const l = loc(`s3://lakehouse/${TENANT}0000/019fce5d/metadata/00000-abc.json`);
    expect(locationWithinTenant(l, TENANT)).toBe(false);
  });

  it('tolera que el prefijo del inquilino venga con barra final', () => {
    const l = loc(`s3://lakehouse/${TENANT}/019fce5d/metadata/00000-abc.json`);
    expect(locationWithinTenant(l, `${TENANT}/`)).toBe(true);
  });
});
