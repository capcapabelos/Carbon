import { describe, it, expect } from 'vitest';
import { validateOperatorExternalConfig } from './operator-external-config';

// A public IP literal is validated synchronously by the SSRF guard (no
// DNS round-trip), so these tests are deterministic + offline.
const URL_OK = 'https://93.184.216.34/score';

describe('validateOperatorExternalConfig', () => {
  it('accepts a clean bearer config', async () => {
    const cfg = await validateOperatorExternalConfig({ url: URL_OK, method: 'POST', authType: 'bearer', authToken: 'tok' });
    expect(cfg).toEqual({ url: URL_OK, method: 'POST', authType: 'bearer', authToken: 'tok' });
  });

  it('rejects userinfo in the url', async () => {
    await expect(validateOperatorExternalConfig({ url: 'https://u:p@93.184.216.34/score' })).rejects.toMatchObject({ code: 'unsafe_external_url' });
  });

  it('rejects a private IP', async () => {
    await expect(validateOperatorExternalConfig({ url: 'http://10.0.0.1/score' })).rejects.toMatchObject({ code: 'unsafe_external_url' });
  });

  it('rejects a non-http scheme', async () => {
    await expect(validateOperatorExternalConfig({ url: 'ftp://93.184.216.34/x' })).rejects.toMatchObject({ code: 'unsafe_external_url' });
  });

  it('requires a url', async () => {
    await expect(validateOperatorExternalConfig({})).rejects.toMatchObject({ code: 'invalid_external_config' });
  });

  it('requires authToken when authType is set', async () => {
    await expect(validateOperatorExternalConfig({ url: URL_OK, authType: 'bearer' })).rejects.toMatchObject({ code: 'invalid_external_config' });
  });

  it('strips the hard-drop floor from operator headers', async () => {
    const cfg = await validateOperatorExternalConfig({ url: URL_OK, headers: { Authorization: 'Bearer leak', 'X-Custom': 'v' } });
    expect(cfg.headers).toEqual({ 'X-Custom': 'v' });
  });

  it('rejects too many headers', async () => {
    const headers: Record<string, string> = {};
    for (let i = 0; i < 21; i += 1) headers[`h${i}`] = 'v';
    await expect(validateOperatorExternalConfig({ url: URL_OK, headers })).rejects.toMatchObject({ code: 'invalid_external_config' });
  });

  it('rejects an oversized header value', async () => {
    await expect(validateOperatorExternalConfig({ url: URL_OK, headers: { 'X-Big': 'x'.repeat(9000) } })).rejects.toMatchObject({ code: 'invalid_external_config' });
  });
});
