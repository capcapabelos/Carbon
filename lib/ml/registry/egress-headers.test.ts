import { describe, it, expect } from 'vitest';
import { filterEgressHeaders, stripForbiddenHeaders } from './egress-headers';

describe('filterEgressHeaders', () => {
  it('passes allowlisted headers, drops everything else', () => {
    const { headers, dropped } = filterEgressHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Custom': 'nope',
    });
    expect(headers).toEqual({ 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(dropped).toContain('X-Custom');
  });

  it('drops Authorization / Cookie / Host (and lowercase variants)', () => {
    const { headers } = filterEgressHeaders({
      authorization: 'Bearer steal',
      Authorization: 'Bearer steal',
      cookie: 'session=x',
      Host: 'evil.example',
    });
    expect(headers).toEqual({});
  });

  it('drops forwarding + hop-by-hop headers', () => {
    const { headers } = filterEgressHeaders({
      'X-Forwarded-For': '10.0.0.1',
      Forwarded: 'for=1.2.3.4',
      'Transfer-Encoding': 'chunked',
      Connection: 'keep-alive',
      'X-Real-IP': '10.0.0.2',
    });
    expect(headers).toEqual({});
  });

  it('honors per-version extraAllowed but never re-enables the hard-drop floor', () => {
    const { headers } = filterEgressHeaders(
      { 'azureml-model-deployment': 'blue', authorization: 'Bearer steal' },
      ['azureml-model-deployment', 'authorization'], // try to smuggle auth via allowlist
    );
    expect(headers).toEqual({ 'azureml-model-deployment': 'blue' });
  });

  it('handles null/undefined input', () => {
    expect(filterEgressHeaders(null)).toEqual({ headers: {}, dropped: [] });
    expect(filterEgressHeaders(undefined)).toEqual({ headers: {}, dropped: [] });
  });
});


describe('stripForbiddenHeaders', () => {
  it('keeps custom registered headers but drops the hard-drop floor', () => {
    const out = stripForbiddenHeaders({
      'azureml-model-deployment': 'blue',
      Authorization: 'Bearer leak',
      authorization: 'Bearer leak2',
      Cookie: 'session=x',
      'X-Forwarded-Host': 'evil',
      Host: 'evil',
    });
    expect(out).toEqual({ 'azureml-model-deployment': 'blue' });
  });

  it('handles null/undefined', () => {
    expect(stripForbiddenHeaders(null)).toEqual({});
    expect(stripForbiddenHeaders(undefined)).toEqual({});
  });
});
