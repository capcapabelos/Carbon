// ═══════════════════════════════════════════════════════════════════
// G · El parser de `GRANT` / `REVOKE`.
//
// Lo que se vigila aquí es que **no adivine**. En un camino de permisos, «me suena a lo que
// quería decir» es cómo se concede de más — así que casi todos los casos de abajo comprueban
// que se RECHAZA con un motivo, no que se interprete con buena voluntad.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { parseConcesion, esConcesion, esError, type SentenciaDeConcesion } from './grant-sql';

const ok = (sql: string): SentenciaDeConcesion => {
  const r = parseConcesion(sql);
  if (esError(r)) throw new Error(`esperaba que parseara: ${r.motivo}`);
  return r;
};
const motivo = (sql: string): string => {
  const r = parseConcesion(sql);
  if (!esError(r)) throw new Error('esperaba un rechazo');
  return r.motivo;
};

describe('reconocer una concesión', () => {
  it('distingue GRANT/REVOKE de lo demás', () => {
    expect(esConcesion('GRANT SELECT ON TABLE x TO `r`')).toBe(true);
    expect(esConcesion('  revoke select on table x from `r`')).toBe(true);
    expect(esConcesion('SELECT * FROM x')).toBe(false);
    // ⚠️ `SHOW GRANTS` no es una concesión: no cambia nada. Es otra sentencia.
    expect(esConcesion('SHOW GRANTS ON TABLE x')).toBe(false);
  });
});

describe('⭐ lo que se entiende', () => {
  it('la forma canónica', () => {
    const s = ok('GRANT SELECT ON TABLE default.department TO `data-consumers`');
    expect(s.accion).toBe('grant');
    expect(s.securable).toEqual({ kind: 'dataset', nombre: 'default.department' });
    expect(s.rol).toBe('data-consumers');
  });

  it('⭐⭐ SELECT concede DOS privilegios — leer datos y poder cargar la tabla', () => {
    // Medido: el primer 403 de una persona fue «falta TABLE_READ_PROPERTIES». Un
    // `GRANT SELECT` que sólo diera READ_DATA sería un permiso que no deja leer nada.
    const s = ok('GRANT SELECT ON TABLE t TO `r`');
    expect(s.privilegios).toContain('TABLE_READ_DATA');
    expect(s.privilegios).toContain('TABLE_READ_PROPERTIES');
  });

  it('MODIFY arrastra la lectura — un MERGE lee para decidir qué escribe', () => {
    const s = ok('GRANT MODIFY ON TABLE t TO `r`');
    expect(s.privilegios).toContain('TABLE_WRITE_DATA');
    expect(s.privilegios).toContain('TABLE_READ_DATA');
  });

  it('varios privilegios, sin duplicar lo que comparten', () => {
    const s = ok('GRANT SELECT, MODIFY ON TABLE t TO `r`');
    expect(s.privilegios.filter((p) => p === 'TABLE_READ_DATA')).toHaveLength(1);
  });

  it('REVOKE usa FROM', () => {
    expect(ok('REVOKE SELECT ON TABLE t FROM `r`').accion).toBe('revoke');
  });

  it('sobre SCHEMA, `USAGE` no da acceso a las filas', () => {
    const s = ok('GRANT USAGE ON SCHEMA ventas TO `r`');
    expect(s.securable.kind).toBe('schema');
    expect(s.privilegios).not.toContain('TABLE_READ_DATA');
  });

  it('las comillas del rol son opcionales y se limpian', () => {
    expect(ok('GRANT SELECT ON TABLE t TO `r`').rol).toBe('r');
    expect(ok("GRANT SELECT ON TABLE t TO 'r'").rol).toBe('r');
    expect(ok('GRANT SELECT ON TABLE t TO r').rol).toBe('r');
  });

  it('tolera el punto y coma y los espacios de más', () => {
    expect(ok('  GRANT   SELECT  ON   TABLE  t   TO  `r` ;  ').rol).toBe('r');
  });
});

describe('⚠️ lo que se RECHAZA, y por qué', () => {
  it('⭐⭐⭐ conceder a una PERSONA — la regla es a roles', () => {
    const m = motivo('GRANT SELECT ON TABLE t TO `ana@empresa.com`');
    expect(m).toContain('ROLES');
    // El motivo tiene que decir qué hacer, no sólo que no.
    expect(m).toContain('añade a esa persona al rol');
  });

  it('⭐ un id de usuario de Clerk tampoco', () => {
    expect(motivo('GRANT SELECT ON TABLE t TO `user_3AaI8o`')).toContain('ROLES');
  });

  it('un privilegio que no está en el mapeo', () => {
    const m = motivo('GRANT DROP ON TABLE t TO `r`');
    expect(m).toContain('no se admite el privilegio');
    expect(m).toContain('SELECT'); // dice cuáles hay
  });

  it('⭐ un privilegio sobre el securable equivocado', () => {
    expect(motivo('GRANT SELECT ON SCHEMA s TO `r`')).toContain('no se concede sobre SCHEMA');
  });

  it('⭐⭐ `GRANT … FROM` y `REVOKE … TO` — la preposición dice la DIRECCIÓN', () => {
    // Tolerarlo invitaría a escribir una revocación creyendo que se concede.
    expect(motivo('GRANT SELECT ON TABLE t FROM `r`')).toContain('usa `TO`');
    expect(motivo('REVOKE SELECT ON TABLE t TO `r`')).toContain('usa `FROM`');
  });

  it('una forma que no es una concesión', () => {
    expect(motivo('GRANT SELECT TO `r`')).toContain('no se entendió');
  });

  it('sin destinatario', () => {
    expect(motivo('GRANT SELECT ON TABLE t TO ``')).toContain('rol');
  });

  it('⚠️ `ALL PRIVILEGES` no se admite todavía — y lo dice', () => {
    // Conceder todo de una vez es la clase de atajo que después nadie sabe deshacer.
    expect(motivo('GRANT ALL PRIVILEGES ON TABLE t TO `r`')).toContain('no se admite el privilegio');
  });
});
