// lib/ml/jupyter/buildIframeUrl.test.ts

import { describe, expect, it } from 'vitest';
import {
  buildJupyterIframeUrl,
  canSpawnJupyterKernel,
  jupyterDefaultLandingPath,
  jupyterNotebookLandingPath,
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


describe('jupyterNotebookLandingPath', () => {
  it('builds /user-redirect/lab/tree/<encoded path>', () => {
    expect(jupyterNotebookLandingPath('notebooks/abc.ipynb'))
      .toBe('/user-redirect/lab/tree/notebooks/abc.ipynb');
  });

  it('encodes spaces and special chars per segment but preserves /', () => {
    expect(jupyterNotebookLandingPath('my notes/q1 analysis.ipynb'))
      .toBe('/user-redirect/lab/tree/my%20notes/q1%20analysis.ipynb');
  });

  it('strips leading and trailing slashes', () => {
    expect(jupyterNotebookLandingPath('/notebooks/x.ipynb/'))
      .toBe('/user-redirect/lab/tree/notebooks/x.ipynb');
  });

  it('falls back to default landing when path is empty', () => {
    expect(jupyterNotebookLandingPath('')).toBe('/hub/spawn');
    expect(jupyterNotebookLandingPath('///')).toBe('/hub/spawn');
  });
});


describe('buildJupyterIframeUrl with notebookPath', () => {
  const hubUrl = 'https://node-production-c2a0.up.railway.app';
  const clerkToken = 'fake.jwt.token';

  it('routes to the specific notebook via /user-redirect', () => {
    const url = buildJupyterIframeUrl({
      hubUrl, clerkToken,
      notebookPath: 'notebooks/abc.ipynb',
    });
    expect(url).toContain('next=%2Fuser-redirect%2Flab%2Ftree%2Fnotebooks%2Fabc.ipynb');
  });

  it('explicit `next` overrides notebookPath', () => {
    const url = buildJupyterIframeUrl({
      hubUrl, clerkToken,
      notebookPath: 'notebooks/abc.ipynb',
      next: '/hub/spawn',
    });
    expect(url).toContain('next=%2Fhub%2Fspawn');
    expect(url).not.toContain('user-redirect');
  });
});
