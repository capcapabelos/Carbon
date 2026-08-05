// lib/warehouse/query/tenant-warehouse-routing.test.ts
//
// P2 · El warehouse del inquilino, del workspace al cuerpo de la petición.
//
// Tres cosas, y la tercera es la que de verdad importa: que el campo LLEGUE. La
// mitad de servidor ya rechaza con 409 un warehouse que no sirve
// (`services/duck-server/tests/test_warehouse_tenancy.py`), pero ese contrato no
// vale de nada si el cliente nunca construye el campo — que es exactamente el
// estado del que parte P2.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { duckQuery } from './duck-client';
import { enrutadoPorInquilinoActivo } from '../../compute/engines/duckdb';

const respuesta = () =>
  new Response(JSON.stringify({ columns: [], rows: [], row_count: 0, total_rows: 0 }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

function cuerpoDe(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  return JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
}

describe('el warehouse del inquilino viaja en el cuerpo', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.DUCK_SERVER_URL = 'http://duck.test';
    fetchMock = vi.fn().mockResolvedValue(respuesta());
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lo manda cuando el caller lo resuelve', async () => {
    await duckQuery({ sql: 'SELECT 1', workspaceId: 'w1', warehouse: 'carbon-prod-w-abc' });
    expect(cuerpoDe(fetchMock).warehouse).toBe('carbon-prod-w-abc');
  });

  it('NO lo manda cuando no hay inquilino con espacio propio', async () => {
    // `null`/ausente significa «el compartido». Mandar la cadena vacía o `null`
    // sería otra cosa: el servidor compara contra el que sirve y un valor vacío
    // no casaría con nada.
    await duckQuery({ sql: 'SELECT 1', workspaceId: 'w1' });
    expect(cuerpoDe(fetchMock)).not.toHaveProperty('warehouse');
  });

  it('el campo es INDEPENDIENTE del resto del contrato', async () => {
    // Un write con destino autorizado sigue llevando lo suyo, y además el
    // inquilino: P2 no puede haber desplazado nada de F4.
    await duckQuery({
      sql: 'DELETE FROM lake."main.default".ds_x WHERE i=1',
      workspaceId: 'w1',
      warehouse: 'carbon-prod-w-abc',
      allowWrites: true,
      writeTarget: 'lake."main.default".ds_x',
    });
    const b = cuerpoDe(fetchMock);
    expect(b.warehouse).toBe('carbon-prod-w-abc');
    expect(b.allow_writes).toBe(true);
    expect(b.write_target).toBe('lake."main.default".ds_x');
  });
});

describe('la palanca del enrutado', () => {
  const env = (v?: string) =>
    ({ ...(v === undefined ? {} : { DUCK_TENANT_WAREHOUSE_ROUTING: v }) } as unknown as NodeJS.ProcessEnv);

  it('está APAGADA por defecto — y no es prudencia, es que los warehouses de inquilino están vacíos', () => {
    expect(enrutadoPorInquilinoActivo(env())).toBe(false);
  });

  it('reconoce las tres formas de encenderla y nada más', () => {
    const f = (v: string) => enrutadoPorInquilinoActivo(env(v));
    expect(['1', 'true', 'TRUE', 'on', ' On '].map(f)).toEqual([true, true, true, true, true]);
    expect(['0', 'false', 'no', '', 'si'].map(f)).toEqual([false, false, false, false, false]);
  });
});
