// lib/ml/jupyter/buildIframeUrl.test.ts

import { describe, expect, it } from 'vitest';
import {
  buildJupyterIframeUrl,
  canSpawnJupyterKernel,
  jupyterDefaultLandingPath,
  jupyterNamedServerLandingPath,
} from './buildIframeUrl';


describe('canSpawnJupyterKernel', () => {
  it('accepts owner / admin / editor', () => {
    expect(canSpawnJupyterKernel('owner')).toBe(true);
    expect(canSpawnJupyterKernel('admin')).toBe(true);
    expect(canSpawnJupyterKernel('editor')).toBe(true);
  });

  it('rejects viewer / guest', () => {
    expect(canSpawnJupyterKernel('viewer')).toBe(false);
    expect(canSpawnJupyterKernel('guest')).toBe(false);
  });

  it('rejects unknown roles defensively', () => {
    expect(canSpawnJupyterKernel('')).toBe(false);
    expect(canSpawnJupyterKernel('superuser')).toBe(false);
  });
});


describe('buildJupyterIframeUrl', () => {
  const hubUrl = 'https://node-production-c2a0.up.railway.app';
  const clerkToken = 'fake.jwt.token';

  it('composes /hub/login with token + default next=/hub/spawn', () => {
    const url = buildJupyterIframeUrl({ hubUrl, clerkToken });
    expect(url).toBe(
      'https://node-production-c2a0.up.railway.app/hub/login' +
      '?token=fake.jwt.token&next=%2Fhub%2Fspawn',
    );
  });

  it('honors a custom next path', () => {
    const url = buildJupyterIframeUrl({
      hubUrl, clerkToken,
      next: '/lab/tree/ws-123',
    });
    expect(url).toContain('next=%2Flab%2Ftree%2Fws-123');
  });

  it('strips trailing slashes from hubUrl', () => {
    const url = buildJupyterIframeUrl({
      hubUrl: 'https://node-production-c2a0.up.railway.app/',
      clerkToken,
    });
    expect(url.startsWith('https://node-production-c2a0.up.railway.app/hub/login'))
      .toBe(true);
    expect(url).not.toContain('//hub/login');
  });

  it('URL-encodes special characters in the token', () => {
    const url = buildJupyterIframeUrl({
      hubUrl, clerkToken: 'tok+with/specials=ABC',
    });
    // URLSearchParams encodes + as %2B, / as %2F, = as %3D
    expect(url).toContain('token=tok%2Bwith%2Fspecials%3DABC');
  });

  it('throws when hubUrl is empty', () => {
    expect(() => buildJupyterIframeUrl({ hubUrl: '', clerkToken }))
      .toThrowError(/hubUrl is required/);
  });

  it('throws when hubUrl lacks protocol', () => {
    expect(() => buildJupyterIframeUrl({
      hubUrl: 'node-production-c2a0.up.railway.app',
      clerkToken,
    })).toThrowError(/protocol/);
  });

  it('throws when clerkToken is empty', () => {
    expect(() => buildJupyterIframeUrl({ hubUrl, clerkToken: '' }))
      .toThrowError(/clerkToken is required/);
  });

  it('trims whitespace in inputs', () => {
    const url = buildJupyterIframeUrl({
      hubUrl: '  https://node-production-c2a0.up.railway.app  ',
      clerkToken: '  fake.jwt.token  ',
    });
    expect(url).toContain('https://node-production-c2a0.up.railway.app/hub/login');
    expect(url).toContain('token=fake.jwt.token');
  });
});


describe('jupyterDefaultLandingPath', () => {
  it('returns /hub/spawn (triggers spawn → user lab)', () => {
    expect(jupyterDefaultLandingPath()).toBe('/hub/spawn');
  });
});


describe('jupyterNamedServerLandingPath', () => {
  it('builds /user-redirect/<serverName>/lab/', () => {
    expect(jupyterNamedServerLandingPath('a3b9c4d2-e5f1-4a7b-8c6d-0123456789ab'))
      .toBe('/user-redirect/a3b9c4d2-e5f1-4a7b-8c6d-0123456789ab/lab/');
  });

  it('strips leading and trailing slashes', () => {
    expect(jupyterNamedServerLandingPath('/abc-123/'))
      .toBe('/user-redirect/abc-123/lab/');
  });

  it('encodes unexpected characters defensively', () => {
    // UUIDs never carry these, but caller misuse must not produce
    // a malformed URL.
    expect(jupyterNamedServerLandingPath('weird name?x'))
      .toBe('/user-redirect/weird%20name%3Fx/lab/');
  });

  it('falls back to default landing when name is empty', () => {
    expect(jupyterNamedServerLandingPath('')).toBe('/hub/spawn');
    expect(jupyterNamedServerLandingPath('///')).toBe('/hub/spawn');
  });
});


describe('buildJupyterIframeUrl with serverName', () => {
  const hubUrl = 'https://node-production-c2a0.up.railway.app';
  const clerkToken = 'fake.jwt.token';
  const serverName = 'a3b9c4d2-e5f1-4a7b-8c6d-0123456789ab';

  it('routes to the named server via /user-redirect', () => {
    const url = buildJupyterIframeUrl({ hubUrl, clerkToken, serverName });
    expect(url).toContain(
      `next=%2Fuser-redirect%2F${encodeURIComponent(serverName)}%2Flab%2F`,
    );
  });

  it('explicit `next` overrides serverName', () => {
    const url = buildJupyterIframeUrl({
      hubUrl, clerkToken, serverName,
      next: '/hub/spawn',
    });
    expect(url).toContain('next=%2Fhub%2Fspawn');
    expect(url).not.toContain('user-redirect');
  });
});
