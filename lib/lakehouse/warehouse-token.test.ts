// lib/lakehouse/warehouse-token.test.ts
//
// I·1 · Lo que se fija aquí no es «devuelve una cadena»: es **que los dos destinos
// reciben tokens DISTINTOS y que el respaldo cae al lado seguro**.
//
// El modo de fallo que estas pruebas existen para cazar está medido (I·0,
// 2026-08-13): mandar el token equivocado a la cara NO tira la ingesta, la deja
// medio viva — todo lo existente sigue commiteando y sólo revienta la tabla que
// NACE (`createTable` es de ámbito namespace y contesta 403 sin inquilino). Un
// fallo así no lo caza el producto hasta que alguien conecta una fuente nueva.
//
// ⚠️ Incluye el CONTROL NEGATIVO que importa: cuando no se puede averiguar el
// destino, la respuesta tiene que ser la de HOY (Lakekeeper), no la nueva.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const DS = '5ab14ab0-c572-48bd-a19d-91ccd916d3d7';

const lakekeeperName = vi.fn(async () => 'carbon-test-w-7b500f4dcd7b44be8850f44eaae192d7');
const datasetRow = vi.fn(async () => ({ data: { workspace_id: WS }, error: null as null | { message: string } }));

vi.mock('@/lib/storage/tenant-warehouse', () => ({
  tenantWarehouseNameForDataset: (...a: unknown[]) => lakekeeperName(...(a as [])),
}));

vi.mock('@/lib/db/client', () => ({
  default: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => datasetRow() }) }),
    }),
  },
}));

vi.mock('./runner-fetch', () => ({
  warehouseWriterConfig: () => ({ url: 'https://writer.example', token: 't', dedicated: true }),
}));

import { warehouseTokenForDataset, escritorApuntaALaCara, olvidarDestinoDelEscritor } from './warehouse-token';

const CARA = 'app.paladio.io';
const LAKEKEEPER = 'heroic-victory-production-41dd.up.railway.app';

/**
 * El doble del mundo: el escritor dice a qué host apunta, y ESE host contesta —o
 * no— como la cara.
 *
 * ⭐ Que hagan falta dos respuestas distintas ES el contrato: la primera versión
 * comparaba el host contra `NEXT_PUBLIC_APP_URL` y por eso se podía falsear con un
 * solo `fetch`. Que ahora no se pueda es la señal de que la derivación dejó de
 * depender del entorno del proceso.
 */
function mundo({ apuntaA, caraViva = true }: { apuntaA: string | null; caraViva?: boolean }) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/lakehouse/config')) {
      return { ok: true, json: async () => ({ catalog_type: 'rest', rest_uri_host: apuntaA }) };
    }
    // El `/v1/config` de la cara: devuelve como `prefix` el inquilino que le pidan.
    // ⚠️ Y SÓLO en el host de la cara: si contestara desde cualquier host, este
    // doble aprobaría la derivación que estamos probando (Lakekeeper daría «sí»).
    if (String(url).includes('/api/iceberg/v1/config')) {
      const u = new URL(String(url));
      if (!caraViva || u.host !== CARA) return { ok: false, json: async () => ({}) };
      return { ok: true, json: async () => ({ overrides: { prefix: u.searchParams.get('warehouse') ?? '' } }) };
    }
    return { ok: false, json: async () => ({}) };
  }));
}

beforeEach(() => {
  olvidarDestinoDelEscritor();
  lakekeeperName.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('warehouseTokenForDataset — el token depende del destino', () => {
  it('escritor → Lakekeeper: manda el ESPACIO de almacenamiento, como hasta hoy', async () => {
    mundo({ apuntaA: LAKEKEEPER });
    expect(await warehouseTokenForDataset(DS)).toBe('carbon-test-w-7b500f4dcd7b44be8850f44eaae192d7');
    expect(lakekeeperName).toHaveBeenCalledOnce();
  });

  it('escritor → la cara: manda el INQUILINO, `w_<hex>`', async () => {
    mundo({ apuntaA: CARA });
    expect(await warehouseTokenForDataset(DS)).toBe('w_7b500f4dcd7b44be8850f44eaae192d7');
    // ⭐ Y NO consulta el warehouse de Lakekeeper: son dos cosas distintas, no una
    // traducción de la otra. Si lo llamara, el `null` del inquilino sin espacio
    // propio volvería a colarse — que es el fallo que I·0 midió.
    expect(lakekeeperName).not.toHaveBeenCalled();
  });

  it('⭐ el inquilino SIN espacio propio también recibe prefijo por la cara', async () => {
    // Es el caso real de hoy: `tenantWarehouseNameForDataset` devuelve `null` para
    // el inquilino que tiene los 123 datasets. Por Lakekeeper eso significa «el
    // compartido»; por la cara habría significado «sin inquilino» ⇒ 403 al crear.
    lakekeeperName.mockResolvedValueOnce(null as unknown as string);
    mundo({ apuntaA: CARA });
    expect(await warehouseTokenForDataset(DS)).toBe('w_7b500f4dcd7b44be8850f44eaae192d7');
  });

  it('CONTROL NEGATIVO · si no se puede preguntar al escritor, se queda como HOY', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('red caída'); }));
    expect(await escritorApuntaALaCara()).toBe(false);
    expect(await warehouseTokenForDataset(DS)).toBe('carbon-test-w-7b500f4dcd7b44be8850f44eaae192d7');
  });

  it('⭐ CONTROL NEGATIVO · el host correcto con la cara APAGADA no cuenta como cara', async () => {
    // `ENABLE_INDEX_REST_CATALOG` ausente ⇒ la cara devuelve 404. Un derivador que
    // se fiara sólo del host diría «sí» y mandaría a la ingesta contra una puerta
    // que no existe. La firma —que devuelva el prefijo pedido— es lo que decide.
    mundo({ apuntaA: CARA, caraViva: false });
    expect(await escritorApuntaALaCara()).toBe(false);
    expect(await warehouseTokenForDataset(DS)).toBe('carbon-test-w-7b500f4dcd7b44be8850f44eaae192d7');
  });

  it('⭐ CONTROL NEGATIVO · NO depende de NEXT_PUBLIC_APP_URL — el worker no la tiene', async () => {
    // Medido el 2026-08-13: el servicio `Carbon Jobs` de Railway, donde corre la
    // ingesta, no tiene ninguna de las dos. La primera versión de este derivador
    // habría contestado `false` SIEMPRE ahí, y apuntar el escritor no habría hecho
    // nada. Este test es el que fija que eso no puede volver.
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    vi.stubEnv('VERCEL_URL', '');
    mundo({ apuntaA: CARA });
    expect(await escritorApuntaALaCara()).toBe(true);
    expect(await warehouseTokenForDataset(DS)).toBe('w_7b500f4dcd7b44be8850f44eaae192d7');
  });

  it('por la cara, un dataset sin inquilino ROMPE en voz alta — no manda `null`', async () => {
    mundo({ apuntaA: CARA });
    datasetRow.mockResolvedValueOnce({ data: null as never, error: null });
    await expect(warehouseTokenForDataset(DS)).rejects.toThrow(/no tiene workspace/);
  });

  it('un fallo de lectura del inquilino NO se traga', async () => {
    mundo({ apuntaA: CARA });
    datasetRow.mockResolvedValueOnce({ data: null as never, error: { message: 'boom' } });
    await expect(warehouseTokenForDataset(DS)).rejects.toThrow(/boom/);
  });
});
