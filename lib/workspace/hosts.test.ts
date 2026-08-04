// lib/workspace/hosts.test.ts
//
// Migración a `paladio.io`, **después del flip** (Tanda 4). Lo que se fija aquí
// es el invariante que sostiene la migración: la app se sirve SÓLO desde el
// origen cuyo emisor de Clerk existe, y el dominio viejo sigue vivo pero
// **reenviando** en vez de servir una app en la que nadie podría entrar.
//
// Contexto: `clerk.nodeworkspace.com` dejó de servir certificado al activarse
// el dominio nuevo en Clerk. Cualquier host que sirva la app sin un Frontend
// API vivo es una página donde clerk-js no carga.

import { describe, it, expect } from 'vitest';
import { classifyHost, isLandingHost, APP_ORIGIN } from './hosts';

describe('el origen canónico', () => {
  it('la app se sirve desde app.paladio.io', () => {
    expect(APP_ORIGIN).toBe('https://app.paladio.io');
  });

  it('⭐ y ese host es el ÚNICO con rol de app', () => {
    expect(classifyHost('app.paladio.io')).toBe('app');
  });
});

describe('el dominio viejo: vivo, pero reenviando', () => {
  it('⭐ nodeworkspace.com ya NO sirve la app', () => {
    // Servirla ahí daría una página sin clerk-js: sin sesión y sin sign-in.
    for (const h of ['nodeworkspace.com', 'www.nodeworkspace.com', 'acme.nodeworkspace.com']) {
      expect(classifyHost(h)).toBe('parked');
    }
  });

  it('pero no desaparece — sigue clasificado, no es un host desconocido', () => {
    expect(classifyHost('www.nodeworkspace.com')).not.toBe('dev');
  });
});

describe('la landing', () => {
  it('los cuatro hosts de marketing', () => {
    for (const h of ['node-web.com', 'www.node-web.com', 'paladio.io', 'www.paladio.io']) {
      expect(classifyHost(h)).toBe('landing');
    }
  });

  it('⭐ el apex de paladio.io NO es la app — la app vive en app.', () => {
    expect(classifyHost('paladio.io')).toBe('landing');
    expect(classifyHost('paladio.io')).not.toBe('app');
  });
});

describe('el rebote apunta a un origen que funciona', () => {
  it('ningún host aparcado rebota a sí mismo', () => {
    const target = new URL(APP_ORIGIN).hostname;
    expect(classifyHost(target)).toBe('app');
    expect(classifyHost(target)).not.toBe('parked');
  });
});

describe('lo que no es ninguno de los anteriores', () => {
  it('localhost y las previews son una sola superficie', () => {
    expect(classifyHost('localhost:3000')).toBe('dev');
    expect(classifyHost('node-git-main.vercel.app')).toBe('dev');
  });

  it('sin cabecera Host se asume la app — es el caso conservador', () => {
    expect(classifyHost(null)).toBe('app');
    expect(classifyHost('')).toBe('app');
  });

  it('⭐ un dominio ajeno que sólo TERMINA parecido no es nuestro', () => {
    expect(classifyHost('evil-nodeworkspace.com')).toBe('dev');
    expect(classifyHost('evil-app.paladio.io')).toBe('dev');
    expect(classifyHost('app.paladio.io.attacker.net')).toBe('dev');
  });

  it('la cabecera Host puede venir en mayúsculas', () => {
    expect(classifyHost('PALADIO.IO')).toBe('landing');
    expect(classifyHost('App.Paladio.IO')).toBe('app');
    expect(classifyHost('WWW.NODEWORKSPACE.COM')).toBe('parked');
  });
});

describe('isLandingHost — dónde NO se puede llamar a Clerk', () => {
  it('cubre los cuatro hosts de marketing', () => {
    for (const h of ['node-web.com', 'www.node-web.com', 'paladio.io', 'www.paladio.io']) {
      expect(isLandingHost(h)).toBe(true);
    }
  });

  it('⭐ y NO cubre el host donde Clerk sí resuelve', () => {
    // Devolver true aquí rompería el UX de sesión iniciada en la app.
    expect(isLandingHost('app.paladio.io')).toBe(false);
    expect(isLandingHost('localhost:3000')).toBe(false);
  });

  it('coincide con classifyHost — una sola lista, no dos', () => {
    for (const h of ['node-web.com', 'paladio.io', 'www.paladio.io', 'app.paladio.io']) {
      expect(isLandingHost(h)).toBe(classifyHost(h) === 'landing');
    }
  });
});
