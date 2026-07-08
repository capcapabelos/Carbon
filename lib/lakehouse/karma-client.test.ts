import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { karmaSqlEnabled, karmaSqlUrl, karmaExecuteSql } from './karma-client';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'status-text',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('karma-client', () => {
  beforeEach(() => {
    vi.stubEnv('KARMA_SQL_URL', 'http://karma.test/');
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('karmaSqlUrl trims trailing slashes; enabled reflects presence', () => {
    expect(karmaSqlUrl()).toBe('http://karma.test');
    expect(karmaSqlEnabled()).toBe(true);
  });

  it('POSTs to {url}/sql and returns the parsed {columns, rows}', async () => {
    const body = { columns: [{ name: 'id', type: 'Int64' }], rows: [{ id: 1 }] };
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(body));
    const req = {
      sql: 'SELECT id FROM t',
      tables: { t: { datasetId: 'd', namespace: 'datasets', table: 'ds_d' } },
      limit: 100,
      user: 'u',
    };
    const res = await karmaExecuteSql(req);
    expect(res).toEqual(body);
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('http://karma.test/sql');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(req);
  });

  it('non-2xx → throws with the status', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ error: 'boom' }, 500));
    await expect(karmaExecuteSql({ sql: 's', tables: {}, limit: 1, user: 'u' })).rejects.toThrow(/Karma SQL 500/);
  });

  it('malformed 2xx body → throws', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ nope: true }));
    await expect(karmaExecuteSql({ sql: 's', tables: {}, limit: 1, user: 'u' })).rejects.toThrow(/malformed/);
  });

  it('disabled (no URL) → enabled false + execute throws before any fetch', async () => {
    vi.stubEnv('KARMA_SQL_URL', '');
    expect(karmaSqlEnabled()).toBe(false);
    await expect(karmaExecuteSql({ sql: 's', tables: {}, limit: 1, user: 'u' })).rejects.toThrow(/not configured/);
    expect(fetch as unknown as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});
