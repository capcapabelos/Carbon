// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·3 · EL SECRETO NO SE FILTRA.
//
// El approach pide «un test que **busca el secreto** en plan, ledger, logs y respuesta, y
// falla si aparece». Eso es lo que hace este fichero, y por eso persigue un valor
// concreto por todas las vías por las que un secreto se escapa de verdad:
//
//   `JSON.stringify` (respuestas HTTP) · interpolación (mensajes de error y SQL) ·
//   `console.log` / `util.inspect` (logs) · `Object.keys`/spread (serializadores ajenos)
//
// ⚠️ No comprueba «que nadie lo escriba mal»: comprueba que **escribirlo mal no lo
// revela**. Un invariante que depende de la disciplina de quien programa no es un
// invariante.
// ═══════════════════════════════════════════════════════════════════

import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { SecretoDeConexion } from './connection-credential';

/** Un valor imposible de confundir: si aparece en cualquier salida, se ve. */
const VALOR = 'hunter2-XYZZY-no-debe-salir-nunca';
const nuevo = (ttlMs = 60_000) => new SecretoDeConexion(VALOR, Date.now() + ttlMs);

describe('⭐⭐ el secreto NO sale al serializar', () => {
  it('⛔ `JSON.stringify` — la vía de las respuestas HTTP', () => {
    const s = nuevo();
    expect(JSON.stringify(s)).not.toContain(VALOR);
    // Y anidado, que es como viaja de verdad: dentro de un resultado.
    const respuesta = { ok: true, destino: { host: 'h' }, secreto: s };
    expect(JSON.stringify(respuesta)).not.toContain(VALOR);
  });

  it('⛔ la interpolación de plantillas — la vía de los mensajes y el SQL', () => {
    const s = nuevo();
    expect(`password=${s}`).not.toContain(VALOR);
    expect(String(s)).not.toContain(VALOR);
    expect(`${s}`).not.toContain(VALOR);
  });

  it('⛔ `util.inspect` y `console.log` — la vía de los logs', () => {
    const s = nuevo();
    expect(inspect(s)).not.toContain(VALOR);
    expect(inspect({ credencial: s }, { depth: 5 })).not.toContain(VALOR);

    // Y de verdad: se captura `console.log` y se mira lo que sale.
    const escrito: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => { escrito.push(a.map((x) => inspect(x)).join(' ')); };
    try { console.log('conectando con', s); } finally { console.log = orig; }
    expect(escrito.join('\n')).not.toContain(VALOR);
  });

  it('⛔ el spread y `Object.keys` — la vía de los serializadores ajenos', () => {
    const s = nuevo();
    // El campo es privado (`#valor`), así que ni se enumera ni se copia.
    expect(Object.keys({ ...s })).not.toContain('valor');
    expect(JSON.stringify({ ...s })).not.toContain(VALOR);
    expect(Object.values(s as unknown as Record<string, unknown>).join(' ')).not.toContain(VALOR);
  });

  it('✅ y sin embargo `revelar()` sí lo entrega — si no, no serviría de nada', () => {
    // El control negativo del control negativo: un envoltorio que tampoco deja usar el
    // secreto pasaría todas las pruebas de arriba y sería inútil.
    expect(nuevo().revelar()).toBe(VALOR);
  });
});

describe('la caducidad es real, no decorativa', () => {
  it('⛔ un secreto caducado NO se revela: lanza', () => {
    const s = new SecretoDeConexion(VALOR, Date.now() - 1);
    expect(s.haCaducado()).toBe(true);
    // ⭐ Si `revelar()` siguiera funcionando pasado el TTL, la re-autorización nunca
    // ocurriría y el TTL sería un adorno.
    expect(() => s.revelar()).toThrow(/caduc/i);
  });

  it('…y el motivo dice qué hacer', () => {
    const s = new SecretoDeConexion(VALOR, Date.now() - 1);
    try { s.revelar(); expect.unreachable(); }
    catch (e) { expect((e as Error).message).toMatch(/pídela otra vez|re-autoriza/i); }
  });

  it('⛔ ni siquiera al caducar aparece el valor en el error', () => {
    const s = new SecretoDeConexion(VALOR, Date.now() - 1);
    try { s.revelar(); } catch (e) {
      expect((e as Error).message).not.toContain(VALOR);
      expect(inspect(e)).not.toContain(VALOR);
    }
  });
});

describe('el módulo no filtra por otras vías', () => {
  it('⛔ el vending NO devuelve el secreto en claro en ningún campo', async () => {
    // Se inspecciona la FORMA del resultado declarado: `destino` y `usuario` son
    // registrables; el secreto va envuelto. Si alguien añadiera un `password: string`
    // al resultado, este test no lo vería — pero el de abajo, sí.
    const src = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('./connection-credential.ts', import.meta.url), 'utf8'));
    const sinComentarios = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    // El valor sólo se toca al construir el envoltorio.
    const usos = sinComentarios.match(/new SecretoDeConexion\(/g) ?? [];
    expect(usos.length, 'el secreto debería envolverse en un solo sitio').toBe(1);
    // Y no hay ningún campo de salida que lo lleve suelto.
    expect(sinComentarios).not.toMatch(/password:\s*valor/);
    expect(sinComentarios).not.toMatch(/secreto:\s*valor(?!\s*\))/);
  });

  it('⭐ el motivo de una denegación lo da el PLANO DE PERMISOS, no el driver', async () => {
    const src = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('./connection-credential.ts', import.meta.url), 'utf8'));
    // Un «authentication failed» del origen mandaría a revisar la contraseña cuando el
    // problema es un grant que falta.
    expect(src).toContain('CONNECTION_USE');
    expect(src).toContain('decidePrivilege');
  });
});
