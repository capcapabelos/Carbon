// lib/warehouse/query/catalog.test.ts
//
// El resolutor de nombres del Warehouse, en frío.

import { describe, it, expect } from 'vitest';
import { resolveCatalogRef } from './catalog';


// ── ⭐⭐⭐ N·5 · EL RÉGIMEN DE LA COORDENADA ─────────────────────────────────
//
// Lo que estos tests fijan no es un arreglo: es una DECISIÓN con dos regímenes, y el
// valor de tenerlos escritos es poder cambiar de uno a otro sabiendo exactamente qué
// cambia. Medido en vivo antes de escribirlos: en `permisiva`,
// `noexiste.tampoco.<tabla>` RESUELVE.
describe('N·5 · resolveCatalogRef y la coordenada', () => {
  const cat = new Map<string, any>([
    ['ventas', { id: 'ds-1', name: 'ventas' }],
    ['test.test1.ventas', { id: 'ds-1', name: 'ventas' }],
  ]);

  it('el nombre PELADO resuelve en los dos regímenes', () => {
    expect(resolveCatalogRef(cat as any, 'ventas', 'permisiva')?.id).toBe('ds-1');
    expect(resolveCatalogRef(cat as any, 'ventas', 'estricta')?.id).toBe('ds-1');
  });

  it('la coordenada CORRECTA resuelve en los dos regímenes', () => {
    expect(resolveCatalogRef(cat as any, 'test.test1.ventas', 'permisiva')?.id).toBe('ds-1');
    expect(resolveCatalogRef(cat as any, 'test.test1.ventas', 'estricta')?.id).toBe('ds-1');
  });

  it('⛔ permisiva: una coordenada INVENTADA resuelve igual — el defecto medido', () => {
    expect(resolveCatalogRef(cat as any, 'noexiste.tampoco.ventas', 'permisiva')?.id).toBe('ds-1');
  });

  it('⭐ estricta: una coordenada INVENTADA no resuelve', () => {
    expect(resolveCatalogRef(cat as any, 'noexiste.tampoco.ventas', 'estricta')).toBeNull();
  });

  it('⭐ estricta: una coordenada AJENA pero existente tampoco', () => {
    expect(resolveCatalogRef(cat as any, 'main.default.ventas', 'estricta')).toBeNull();
  });

  it('la severidad es sobre lo que el usuario AFIRMA, no sobre lo que omite', () => {
    // Un nombre sin coordenada no afirma nada, así que estricta no lo castiga.
    expect(resolveCatalogRef(cat as any, 'VENTAS', 'estricta')?.id).toBe('ds-1');
  });
});
